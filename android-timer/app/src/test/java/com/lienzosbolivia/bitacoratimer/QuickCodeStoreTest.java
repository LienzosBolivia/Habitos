package com.lienzosbolivia.bitacoratimer;

import android.app.*;
import android.content.*;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 28)
public class QuickCodeStoreTest {
    Context context;

    @Before public void setup() {
        context = RuntimeEnvironment.getApplication();
        QuickCodeStore.prefs(context).edit().clear().commit();
    }

    @Test public void normalizeCodeAcceptsOnlyTwoOrThreeLetters() {
        assertEquals("AL", QuickCodeStore.normalizeCode("al"));
        assertEquals("ASU", QuickCodeStore.normalizeCode("  ásü  "));
        assertEquals("TR", QuickCodeStore.normalizeCode("Tr"));
        assertEquals("", QuickCodeStore.normalizeCode("a"));
        assertEquals("", QuickCodeStore.normalizeCode("abcd"));
        assertEquals("", QuickCodeStore.normalizeCode("12"));
        assertEquals("", QuickCodeStore.normalizeCode("AL 35"));
        assertEquals("", QuickCodeStore.normalizeCode("hola mundo"));
        assertEquals("", QuickCodeStore.normalizeCode(""));
        assertEquals("", QuickCodeStore.normalizeCode(null));
    }

    @Test public void recordsSyncPayloadAndAcknowledgesOnlyConfirmedIds() throws Exception {
        JSONObject a = QuickCodeStore.record(context, "al", 1700000000000L);
        JSONObject b = QuickCodeStore.record(context, "ásü", 1700000060000L);
        assertNotNull(a);
        assertNotNull(b);
        assertNull(QuickCodeStore.record(context, "AL 50", 1700000120000L));
        assertEquals(2, QuickCodeStore.pendingCount(context));

        String encoded = QuickCodeStore.buildSyncPayload(context, 10);
        byte[] raw = Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        JSONObject payload = new JSONObject(new String(raw, StandardCharsets.UTF_8));
        assertEquals(1, payload.getInt("v"));
        assertEquals(2, payload.getInt("totalPending"));
        assertEquals(0, payload.getInt("remaining"));
        assertEquals("AL", payload.getJSONArray("items").getJSONObject(0).getString("code"));
        assertEquals("ASU", payload.getJSONArray("items").getJSONObject(1).getString("code"));

        int removed = QuickCodeStore.acknowledgeIds(context, Collections.singletonList(a.getString("id")));
        assertEquals(1, removed);
        assertEquals(1, QuickCodeStore.pendingCount(context));
        assertEquals(b.getString("id"), QuickCodeStore.pending(context).get(0).getString("id"));
    }

    @Test public void receiverCapturesRemoteInputAndPostsPersistentNotification() {
        Intent reply = new Intent(context, QuickCodeReceiver.class)
                .setAction(QuickCodeNotification.ACTION_REPLY);
        Bundle results = new Bundle();
        results.putCharSequence(QuickCodeNotification.REMOTE_INPUT_KEY, "asu");
        RemoteInput[] remoteInputs = new RemoteInput[]{
                new RemoteInput.Builder(QuickCodeNotification.REMOTE_INPUT_KEY).build()
        };
        RemoteInput.addResultsToIntent(remoteInputs, reply, results);

        new QuickCodeReceiver().onReceive(context, reply);

        assertEquals(1, QuickCodeStore.pendingCount(context));
        assertEquals("ASU", QuickCodeStore.pending(context).get(0).optString("code"));

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        StatusBarNotification found = null;
        for (StatusBarNotification sbn : nm.getActiveNotifications()) {
            if (sbn.getId() == QuickCodeNotification.NOTIF_ID) found = sbn;
        }
        assertNotNull(found);
        assertEquals(QuickCodeNotification.CHANNEL_ID, found.getNotification().getChannelId());
        assertTrue((found.getNotification().flags & Notification.FLAG_ONGOING_EVENT) != 0);
        String text = String.valueOf(found.getNotification().extras.getCharSequence(Notification.EXTRA_TEXT));
        assertTrue(text.contains("ASU"));
    }
}
