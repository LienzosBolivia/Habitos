package com.lienzosbolivia.bitacoratimer;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.provider.Settings;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * Durable atomic queue for captured bank notifications, acknowledged IDs, and seen-app metadata.
 * Notifications are never removed until Bitácora explicitly sends their IDs back in `ack`.
 */
final class NotificationStore {
    static final String PREFS = "finanzas_notif_prefs_v1";
    static final String KEY_CAPTURE_ALL = "capture_all";
    static final String KEY_ALLOWED_PACKAGES = "allowed_packages";

    static final String FILE_QUEUE = "finanzas_notifications_v1.json";
    static final String FILE_ACKED = "finanzas_acked_ids_v1.json";
    static final String FILE_SEEN_APPS = "finanzas_seen_apps_v1.json";

    static final int MAX_QUEUE = 500;
    static final int MAX_ACKED = 1000;
    static final int MAX_PAYLOAD_BYTES = 11000;
    static final int MAX_BODY_CHARS = 700;

    static final Object LOCK = new Object();

    static final class SyncBatch {
        final String payloadJson;
        final String encodedBase64Url;
        final int sentCount;
        final int remaining;
        final int totalPending;

        SyncBatch(String payloadJson, String encodedBase64Url, int sentCount, int remaining, int totalPending) {
            this.payloadJson = payloadJson;
            this.encodedBase64Url = encodedBase64Url;
            this.sentCount = sentCount;
            this.remaining = remaining;
            this.totalPending = totalPending;
        }
    }

    private NotificationStore() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isCaptureAll(Context c) {
        return prefs(c).getBoolean(KEY_CAPTURE_ALL, false);
    }

    static void setCaptureAll(Context c, boolean value) {
        prefs(c).edit().putBoolean(KEY_CAPTURE_ALL, value).apply();
    }

    static Set<String> getAllowedPackages(Context c) {
        Set<String> stored = prefs(c).getStringSet(KEY_ALLOWED_PACKAGES, null);
        return stored == null ? new HashSet<>() : new HashSet<>(stored);
    }

    static void setPackageAllowed(Context c, String pkg, boolean allowed) {
        Set<String> set = getAllowedPackages(c);
        if (allowed) set.add(pkg);
        else set.remove(pkg);
        prefs(c).edit().putStringSet(KEY_ALLOWED_PACKAGES, set).apply();
    }

    static boolean isListenerEnabled(Context c) {
        try {
            String flat = Settings.Secure.getString(c.getContentResolver(), "enabled_notification_listeners");
            if (flat == null || flat.isEmpty()) return false;
            String targetPkg = c.getPackageName();
            for (String entry : flat.split(":")) {
                ComponentName cn = ComponentName.unflattenFromString(entry);
                if (cn != null && targetPkg.equals(cn.getPackageName())) return true;
            }
        } catch (RuntimeException ignored) {}
        return false;
    }

    private static String readFile(File f, String fallback) {
        if (!f.exists()) return fallback;
        try (FileInputStream in = new FileInputStream(f);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (IOException e) {
            return fallback;
        }
    }

    private static void writeFileAtomic(File target, String content) {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(content.getBytes(StandardCharsets.UTF_8));
            out.flush();
            out.getFD().sync();
        } catch (IOException e) {
            // Best-effort cleanup
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            return;
        }
        if (!tmp.renameTo(target)) {
            try (FileOutputStream out = new FileOutputStream(target)) {
                out.write(content.getBytes(StandardCharsets.UTF_8));
                out.flush();
            } catch (IOException ignored) {}
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    private static JSONArray loadArray(Context c, String name) {
        String raw = readFile(new File(c.getFilesDir(), name), "[]");
        try { return new JSONArray(raw); } catch (JSONException e) { return new JSONArray(); }
    }

    private static void saveArray(Context c, String name, JSONArray arr) {
        writeFileAtomic(new File(c.getFilesDir(), name), arr.toString());
    }

    static boolean appendIfNew(Context c, String id, String pkg, String appName, String title, String body, long postTime) {
        if (id == null || id.isEmpty()) return false;
        synchronized (LOCK) {
            JSONArray acked = loadArray(c, FILE_ACKED);
            for (int i = 0; i < acked.length(); i++) {
                if (id.equals(acked.optString(i))) return false;
            }
            JSONArray queue = loadArray(c, FILE_QUEUE);
            for (int i = 0; i < queue.length(); i++) {
                JSONObject obj = queue.optJSONObject(i);
                if (obj != null && id.equals(obj.optString("id"))) return false;
            }

            String safeTitle = NotificationFilter.clean(title);
            if (safeTitle.length() > 160) safeTitle = safeTitle.substring(0, 160);
            String safeBody = body == null ? "" : body.trim();
            if (safeBody.length() > MAX_BODY_CHARS) safeBody = safeBody.substring(0, MAX_BODY_CHARS);

            try {
                JSONObject item = new JSONObject()
                        .put("id", id)
                        .put("pkg", pkg == null ? "" : pkg)
                        .put("app", appName == null ? "" : appName)
                        .put("title", safeTitle)
                        .put("body", safeBody)
                        .put("at", postTime > 0 ? postTime : System.currentTimeMillis());
                queue.put(item);
                while (queue.length() > MAX_QUEUE) {
                    queue.remove(0);
                }
                saveArray(c, FILE_QUEUE, queue);
                return true;
            } catch (JSONException e) {
                return false;
            }
        }
    }

    static void recordSeenApp(Context c, String pkg, String appName, long at) {
        if (pkg == null || pkg.isEmpty()) return;
        synchronized (LOCK) {
            JSONArray list = loadArray(c, FILE_SEEN_APPS);
            boolean updated = false;
            for (int i = 0; i < list.length(); i++) {
                JSONObject obj = list.optJSONObject(i);
                if (obj != null && pkg.equals(obj.optString("pkg"))) {
                    try {
                        obj.put("app", appName == null || appName.isEmpty() ? obj.optString("app", pkg) : appName);
                        obj.put("count", obj.optInt("count", 0) + 1);
                        obj.put("lastAt", at > 0 ? at : System.currentTimeMillis());
                    } catch (JSONException ignored) {}
                    updated = true;
                    break;
                }
            }
            if (!updated) {
                try {
                    list.put(new JSONObject()
                            .put("pkg", pkg)
                            .put("app", appName == null || appName.isEmpty() ? pkg : appName)
                            .put("count", 1)
                            .put("lastAt", at > 0 ? at : System.currentTimeMillis()));
                } catch (JSONException ignored) {}
            }
            // Keep most recent 80 apps max
            while (list.length() > 80) list.remove(0);
            saveArray(c, FILE_SEEN_APPS, list);
        }
    }

    static JSONArray getSeenApps(Context c) {
        synchronized (LOCK) {
            return loadArray(c, FILE_SEEN_APPS);
        }
    }

    static int getPendingCount(Context c) {
        synchronized (LOCK) {
            return loadArray(c, FILE_QUEUE).length();
        }
    }

    static int acknowledgeIds(Context c, String idsCsv) {
        if (idsCsv == null || idsCsv.trim().isEmpty()) return 0;
        Set<String> ackSet = new HashSet<>();
        for (String raw : idsCsv.split(",")) {
            String trimmed = raw.trim();
            if (!trimmed.isEmpty()) ackSet.add(trimmed);
        }
        if (ackSet.isEmpty()) return 0;
        synchronized (LOCK) {
            JSONArray queue = loadArray(c, FILE_QUEUE);
            JSONArray kept = new JSONArray();
            int removed = 0;
            for (int i = 0; i < queue.length(); i++) {
                JSONObject obj = queue.optJSONObject(i);
                if (obj == null) continue;
                if (ackSet.contains(obj.optString("id"))) removed++;
                else kept.put(obj);
            }
            if (removed > 0) saveArray(c, FILE_QUEUE, kept);

            JSONArray acked = loadArray(c, FILE_ACKED);
            Set<String> existingAck = new HashSet<>();
            for (int i = 0; i < acked.length(); i++) existingAck.add(acked.optString(i));
            boolean changed = false;
            for (String id : ackSet) {
                if (existingAck.add(id)) { acked.put(id); changed = true; }
            }
            while (acked.length() > MAX_ACKED) acked.remove(0);
            if (changed) saveArray(c, FILE_ACKED, acked);
            return removed;
        }
    }

    static JSONArray compactSeenApps(JSONArray full) {
        List<JSONObject> list = new ArrayList<>();
        for (int i = 0; i < full.length(); i++) {
            JSONObject obj = full.optJSONObject(i);
            if (obj != null) list.add(obj);
        }
        Collections.sort(list, (a, b) -> Long.compare(b.optLong("lastAt"), a.optLong("lastAt")));
        JSONArray out = new JSONArray();
        int cap = Math.min(20, list.size());
        for (int i = 0; i < cap; i++) {
            JSONObject src = list.get(i);
            try {
                out.put(new JSONObject()
                        .put("pkg", src.optString("pkg"))
                        .put("app", src.optString("app"))
                        .put("count", src.optInt("count", 1)));
            } catch (JSONException ignored) {}
        }
        return out;
    }

    static SyncBatch buildSyncPayload(Context c, int limit) {
        int safeLimit = Math.max(1, Math.min(50, limit));
        synchronized (LOCK) {
            JSONArray queue = loadArray(c, FILE_QUEUE);
            int total = queue.length();
            JSONArray batch = new JSONArray();
            JSONArray seenCompact = compactSeenApps(loadArray(c, FILE_SEEN_APPS));
            boolean enabled = isListenerEnabled(c);

            for (int i = 0; i < total && batch.length() < safeLimit; i++) {
                JSONObject item = queue.optJSONObject(i);
                if (item == null) continue;
                batch.put(item);
                JSONObject candidate = makeEnvelope(enabled, batch, Math.max(0, total - batch.length()), total, seenCompact);
                int byteLen = candidate.toString().getBytes(StandardCharsets.UTF_8).length;
                if (byteLen > MAX_PAYLOAD_BYTES && batch.length() > 1) {
                    batch.remove(batch.length() - 1);
                    break;
                }
            }

            int sentCount = batch.length();
            int remaining = Math.max(0, total - sentCount);
            JSONObject payload = makeEnvelope(enabled, batch, remaining, total, seenCompact);
            String json = payload.toString();
            String encoded = NotificationFilter.encodeBase64Url(json.getBytes(StandardCharsets.UTF_8));
            return new SyncBatch(json, encoded, sentCount, remaining, total);
        }
    }

    private static JSONObject makeEnvelope(boolean enabled, JSONArray items, int remaining, int total, JSONArray seenApps) {
        try {
            return new JSONObject()
                    .put("v", 1)
                    .put("listenerEnabled", enabled)
                    .put("ts", System.currentTimeMillis())
                    .put("remaining", remaining)
                    .put("totalPending", total)
                    .put("items", items)
                    .put("seenApps", seenApps);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }
}
