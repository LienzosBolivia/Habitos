package com.lienzosbolivia.bitacoratimer;

import android.content.Context;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 33)
public class NotificationStoreTest {
    private Context ctx;

    @Before
    public void setUp() {
        ctx = RuntimeEnvironment.getApplication();
        ctx.deleteFile(NotificationStore.FILE_QUEUE);
        ctx.deleteFile(NotificationStore.FILE_ACKED);
        ctx.deleteFile(NotificationStore.FILE_SEEN_APPS);
    }

    @Test
    public void appendsDeduplicatesBatchesAndAcknowledgesOnlyConfirmedIds() throws Exception {
        assertTrue(NotificationStore.appendIfNew(ctx, "n_1", "bo.com.bnb.movil", "BNB", "Débito", "Bs 50 cuenta ****4821", 1000L));
        assertFalse(NotificationStore.appendIfNew(ctx, "n_1", "bo.com.bnb.movil", "BNB", "Débito", "Bs 50 cuenta ****4821", 1000L));
        assertTrue(NotificationStore.appendIfNew(ctx, "n_2", "com.bg.ganamovil", "GanaMóvil", "Abono", "Bs 200 cuenta ****1092", 2000L));
        assertEquals(2, NotificationStore.getPendingCount(ctx));

        NotificationStore.SyncBatch batch = NotificationStore.buildSyncPayload(ctx, 1);
        assertEquals(1, batch.sentCount);
        assertEquals(1, batch.remaining);
        assertEquals(2, batch.totalPending);

        String decoded = new String(Base64.getUrlDecoder().decode(batch.encodedBase64Url), StandardCharsets.UTF_8);
        JSONObject env = new JSONObject(decoded);
        assertEquals("n_1", env.getJSONArray("items").getJSONObject(0).getString("id"));

        // Acknowledge only n_1: n_2 must stay pending, and re-posting n_1 must be ignored.
        assertEquals(1, NotificationStore.acknowledgeIds(ctx, "n_1"));
        assertEquals(1, NotificationStore.getPendingCount(ctx));
        assertFalse(NotificationStore.appendIfNew(ctx, "n_1", "bo.com.bnb.movil", "BNB", "Débito", "Bs 50 cuenta ****4821", 1000L));

        NotificationStore.SyncBatch next = NotificationStore.buildSyncPayload(ctx, 10);
        assertEquals(1, next.sentCount);
        assertEquals(0, next.remaining);
        assertEquals("n_2", new JSONObject(next.payloadJson).getJSONArray("items").getJSONObject(0).getString("id"));
    }

    @Test
    public void recordsSeenAppsMetadataAndAllowlist() {
        NotificationStore.recordSeenApp(ctx, "bo.com.bnb.movil", "BNB Móvil", 1000L);
        NotificationStore.recordSeenApp(ctx, "bo.com.bnb.movil", "BNB Móvil", 2000L);
        assertEquals(1, NotificationStore.getSeenApps(ctx).length());
        assertEquals(2, NotificationStore.getSeenApps(ctx).optJSONObject(0).optInt("count"));

        NotificationStore.setPackageAllowed(ctx, "bo.com.bnb.movil", true);
        assertTrue(NotificationStore.getAllowedPackages(ctx).contains("bo.com.bnb.movil"));
        NotificationStore.setPackageAllowed(ctx, "bo.com.bnb.movil", false);
        assertFalse(NotificationStore.getAllowedPackages(ctx).contains("bo.com.bnb.movil"));
    }
}
