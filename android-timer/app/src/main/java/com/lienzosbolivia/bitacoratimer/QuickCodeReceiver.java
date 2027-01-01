package com.lienzosbolivia.bitacoratimer;

import android.app.RemoteInput;
import android.content.*;
import android.os.Bundle;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.JSONObject;

/**
 * Recibe las 2-3 letras enviadas inline desde la notificación fija, las guarda
 * con su hora exacta y refresca la barra para el siguiente pago.
 */
public final class QuickCodeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !QuickCodeNotification.ACTION_REPLY.equals(intent.getAction())) return;
        Bundle input = RemoteInput.getResultsFromIntent(intent);
        CharSequence raw = input == null ? null : input.getCharSequence(QuickCodeNotification.REMOTE_INPUT_KEY);
        long now = System.currentTimeMillis();
        JSONObject saved = QuickCodeStore.record(context, raw == null ? "" : raw.toString(), now);
        int pending = QuickCodeStore.pendingCount(context);
        if (saved != null) {
            String hhmm = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date(now));
            QuickCodeNotification.show(context, "✓ " + saved.optString("code") + " (" + hhmm + ") · " + pending + " pend.");
        } else {
            QuickCodeNotification.show(context, "Usa solo 2–3 letras (ej. AL, ASU) · " + pending + " pend.");
        }
    }
}
