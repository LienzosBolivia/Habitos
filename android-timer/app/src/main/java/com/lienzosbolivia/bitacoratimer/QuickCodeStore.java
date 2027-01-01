package com.lienzosbolivia.bitacoratimer;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import org.json.*;

/**
 * Cola persistente de códigos rápidos de 2-3 letras enviados desde la barra
 * de notificaciones fija. Cada código guarda su hora exacta para cruzarse
 * automáticamente con los extractos PDF/CSV en Finanzas.
 */
public final class QuickCodeStore {
    static final String PREFS = "bitacora_quick_codes_v1";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_QUEUE = "queue_json";
    private static final String KEY_ACKED = "acked_json";
    private static final String KEY_SEQ = "seq";
    private static final int MAX_QUEUE = 500;
    private static final int MAX_ACKED = 1000;

    private QuickCodeStore() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * Valida y normaliza un código de exactamente 2 o 3 letras (sin dígitos ni palabras extra).
     * Devuelve cadena vacía si no cumple el formato.
     */
    public static String normalizeCode(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return "";
        String stripped = Normalizer.normalize(trimmed, Normalizer.Form.NFD)
                .replaceAll("\\p{InCombiningDiacriticalMarks}+", "")
                .toUpperCase(Locale.ROOT);
        if (!stripped.matches("^[A-Z]{2,3}$")) return "";
        return stripped;
    }

    public static boolean isEnabled(Context c) {
        return prefs(c).getBoolean(KEY_ENABLED, true);
    }

    public static void setEnabled(Context c, boolean enabled) {
        prefs(c).edit().putBoolean(KEY_ENABLED, enabled).commit();
    }

    public static synchronized JSONObject record(Context c, String rawCode, long nowMs) {
        String code = normalizeCode(rawCode);
        if (code.isEmpty()) return null;
        SharedPreferences p = prefs(c);
        int seq = p.getInt(KEY_SEQ, 0) + 1;
        JSONArray queue = readArray(p, KEY_QUEUE);
        JSONObject item;
        try {
            item = new JSONObject()
                    .put("id", "qc_" + nowMs + "_" + seq)
                    .put("code", code)
                    .put("at", nowMs);
        } catch (JSONException e) {
            return null;
        }
        queue.put(item);
        if (queue.length() > MAX_QUEUE) {
            JSONArray trimmed = new JSONArray();
            for (int i = queue.length() - MAX_QUEUE; i < queue.length(); i++) {
                trimmed.put(queue.opt(i));
            }
            queue = trimmed;
        }
        p.edit()
                .putInt(KEY_SEQ, seq)
                .putString(KEY_QUEUE, queue.toString())
                .commit();
        return item;
    }

    public static synchronized List<JSONObject> pending(Context c) {
        JSONArray queue = readArray(prefs(c), KEY_QUEUE);
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject obj = queue.optJSONObject(i);
            if (obj != null && obj.has("id") && obj.has("code")) out.add(obj);
        }
        return out;
    }

    public static synchronized int pendingCount(Context c) {
        return pending(c).size();
    }

    public static synchronized int acknowledgeIds(Context c, Collection<String> ids) {
        if (ids == null || ids.isEmpty()) return 0;
        Set<String> ackSet = new HashSet<>();
        for (String id : ids) {
            if (id != null && !id.trim().isEmpty()) ackSet.add(id.trim());
        }
        if (ackSet.isEmpty()) return 0;

        SharedPreferences p = prefs(c);
        JSONArray queue = readArray(p, KEY_QUEUE);
        JSONArray nextQueue = new JSONArray();
        int removed = 0;
        for (int i = 0; i < queue.length(); i++) {
            JSONObject obj = queue.optJSONObject(i);
            if (obj == null) continue;
            if (ackSet.contains(obj.optString("id"))) {
                removed++;
            } else {
                nextQueue.put(obj);
            }
        }

        JSONArray acked = readArray(p, KEY_ACKED);
        Set<String> seenAcked = new HashSet<>();
        for (int i = 0; i < acked.length(); i++) seenAcked.add(acked.optString(i));
        for (String id : ackSet) {
            if (!seenAcked.contains(id)) {
                acked.put(id);
                seenAcked.add(id);
            }
        }
        if (acked.length() > MAX_ACKED) {
            JSONArray trimmed = new JSONArray();
            for (int i = acked.length() - MAX_ACKED; i < acked.length(); i++) {
                trimmed.put(acked.opt(i));
            }
            acked = trimmed;
        }

        p.edit()
                .putString(KEY_QUEUE, nextQueue.toString())
                .putString(KEY_ACKED, acked.toString())
                .commit();
        return removed;
    }

    public static synchronized String buildSyncPayload(Context c, int maxItems) {
        List<JSONObject> all = pending(c);
        int limit = maxItems > 0 ? maxItems : 60;
        int take = Math.min(all.size(), limit);
        JSONArray items = new JSONArray();
        for (int i = 0; i < take; i++) {
            items.put(all.get(i));
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("v", 1);
            payload.put("enabled", isEnabled(c));
            payload.put("ts", System.currentTimeMillis());
            payload.put("totalPending", all.size());
            payload.put("remaining", Math.max(0, all.size() - take));
            payload.put("items", items);
        } catch (JSONException ignored) {}
        byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static JSONArray readArray(SharedPreferences p, String key) {
        String raw = p.getString(key, "[]");
        try {
            return new JSONArray(raw);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
}
