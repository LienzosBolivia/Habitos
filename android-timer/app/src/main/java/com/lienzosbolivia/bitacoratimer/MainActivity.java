package com.lienzosbolivia.bitacoratimer;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.provider.AlarmClock;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** No browser, accounts, network access or background process. Android's Clock owns the timer. */
public final class MainActivity extends Activity {
    private long deadline;
    private String requestId, label;
    private TextView message;
    private SharedPreferences receipts;
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        receipts = getSharedPreferences("requests", MODE_PRIVATE);
        showRequest(getIntent(), saved == null);
    }
    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent); setIntent(intent); showRequest(intent, true);
    }
    private void showRequest(Intent intent, boolean launch) {
        LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); box.setPadding(28, 48, 28, 28);
        message = new TextView(this); message.setTextSize(19); box.addView(message); setContentView(box);
        Uri uri = intent.getData(); deadline = 0; requestId = null;
        try {
            if (uri != null && "bitacora-timer".equals(uri.getScheme()) && "timer".equals(uri.getHost())) {
                deadline = Long.parseLong(uri.getQueryParameter("at")); requestId = uri.getQueryParameter("id");
            }
        } catch (RuntimeException ignored) { }
        label = uri == null ? null : uri.getQueryParameter("label");
        if (label == null || label.trim().isEmpty()) label = "Fin del tiempo de Bitácora";
        if (label.length() > 120) label = label.substring(0, 120);
        if (!TimerRequest.validId(requestId) || TimerRequest.remainingSeconds(deadline, System.currentTimeMillis()) == 0) {
            message.setText("Abre Bitácora y pulsa Activar en Reloj junto a un tiempo que todavía no haya terminado.");
        } else {
            message.setText(label + "\n\nEl temporizador lo ejecuta Reloj. Verifica allí que esté corriendo y que tenga sonido.");
            Button retry = new Button(this); retry.setText("Enviar de nuevo a Reloj"); box.addView(retry);
            retry.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("Podría crear otro temporizador. Cancela el anterior en Reloj si ya existe.").setNegativeButton("Cancelar", null).setPositiveButton("Enviar", (d, w) -> sendTimer()).show());
            if (launch && !receipts.contains(requestId)) sendTimer();
            else message.append("\n\nEsta solicitud ya se envió: no se creó otra automáticamente.");
        }
        Button clock = new Button(this); clock.setText("Ver temporizadores en Reloj"); box.addView(clock);
        clock.setOnClickListener(v -> { try { startActivity(new Intent(AlarmClock.ACTION_SHOW_TIMERS)); } catch (ActivityNotFoundException e) { message.append("\nAbre la aplicación Reloj de tu celular manualmente."); } });
        Button back = new Button(this); back.setText("Volver a Bitácora"); box.addView(back);
        back.setOnClickListener(v -> { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://lienzosbolivia.github.io/Habitos/"))); finish(); });
    }
    private void sendTimer() {
        int seconds = TimerRequest.remainingSeconds(deadline, System.currentTimeMillis());
        if (seconds == 0) { message.setText("Este plazo ya terminó o no es válido. Vuelve a Bitácora."); return; }
        Intent timer = new Intent(AlarmClock.ACTION_SET_TIMER)
            .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
            .putExtra(AlarmClock.EXTRA_MESSAGE, "Bitácora · " + label)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true);
        try {
            startActivity(timer);
            // A delivery receipt, not a claim that Clock accepted or sounded the timer.
            SharedPreferences.Editor edit = receipts.edit();
            for (String key : receipts.getAll().keySet()) if (receipts.getLong(key, 0) < System.currentTimeMillis() - 86400000L) edit.remove(key);
            edit.putLong(requestId, deadline).apply();
        } catch (ActivityNotFoundException | SecurityException e) {
            message.setText("Tu aplicación Reloj no admite esta solicitud. Crea allí un temporizador de " + seconds + " segundos para «" + label + "». No se ha confirmado ningún temporizador.");
        }
    }
}
