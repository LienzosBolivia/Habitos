package com.lienzosbolivia.bitacoratimer;
import android.content.*;
import android.os.Build;

public final class AlarmReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c,Intent i){
        if(NativeAlarms.CLEAN_HISTORY.equals(i.getAction())){NativeAlarms.maintainHistory(c);return;}
        if(Intent.ACTION_BOOT_COMPLETED.equals(i.getAction())||Intent.ACTION_TIME_CHANGED.equals(i.getAction())||Intent.ACTION_TIMEZONE_CHANGED.equals(i.getAction())||Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())){
            NativeAlarms.maintainHistory(c);
            for(org.json.JSONObject v:NativeAlarms.all(c))if(v.optBoolean("armed")&&v.optLong("end")>System.currentTimeMillis())try{NativeAlarms.register(c,v);}catch(RuntimeException ignored){}
            QuickCodeNotification.refresh(c);
            return;
        }
        String id=i.getStringExtra("id");if(!TimerRequest.validId(id)||!NativeAlarms.read(c,id).optBoolean("armed"))return;
        Intent service=new Intent(c,AlarmSoundService.class).putExtra("id",id);
        try{if(Build.VERSION.SDK_INT>=26)c.startForegroundService(service);else c.startService(service);}
        catch(RuntimeException error){
            android.app.NotificationManager nm=(android.app.NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
            String channel="bitacora_alarm_fallback";
            if(Build.VERSION.SDK_INT>=26){android.app.NotificationChannel n=new android.app.NotificationChannel(channel,"Avisos de alarma",android.app.NotificationManager.IMPORTANCE_HIGH);n.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM),new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ALARM).build());nm.createNotificationChannel(n);}
            android.app.Notification.Builder b=Build.VERSION.SDK_INT>=26?new android.app.Notification.Builder(c,channel):new android.app.Notification.Builder(c);
            b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("Bitácora · Tiempo terminado").setContentText(NativeAlarms.read(c,id).optString("label")).setContentIntent(NativeAlarms.show(c,id)).setCategory(android.app.Notification.CATEGORY_ALARM).setAutoCancel(true);
            if(Build.VERSION.SDK_INT<26)b.setDefaults(android.app.Notification.DEFAULT_SOUND);
            nm.notify(id,7102,b.build());
        }
    }
}
