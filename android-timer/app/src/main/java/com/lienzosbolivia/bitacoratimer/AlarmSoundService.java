package com.lienzosbolivia.bitacoratimer;

import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
import android.provider.Settings;
import java.util.*;
import org.json.JSONObject;

/** One sound, independent alarm cards. Dismissing one never dismisses another. Strict alarms keep ringing until cancelled from Bitácora. */
public final class AlarmSoundService extends Service {
    private static final String BITACORA_URL="https://lienzosbolivia.github.io/Habitos/";
    private final Set<String> sounding=new HashSet<>();
    private final Set<String> strictSounding=new HashSet<>();
    private MediaPlayer player;private PowerManager.WakeLock wake;private final Handler handler=new Handler(Looper.getMainLooper());
    private final Runnable wakeRenew=new Runnable(){
        @Override public void run(){
            if(strictSounding.isEmpty())return;
            if(wake!=null){try{wake.acquire(65000);}catch(Exception ignored){}}
            handler.postDelayed(this,50000);
        }
    };
    @Override public IBinder onBind(Intent i){return null;}
    private Notification card(String id,String text,boolean strict){
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,NativeAlarms.CHANNEL):new Notification.Builder(this);
        if(strict){
            Intent openWeb=new Intent(Intent.ACTION_VIEW,android.net.Uri.parse(BITACORA_URL)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent openPending=PendingIntent.getActivity(this,id.hashCode(),openWeb,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            return b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Bitácora · Ejecuta la tarea")
                .setContentText(text)
                .setCategory(Notification.CATEGORY_ALARM)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(openPending)
                .addAction(android.R.drawable.ic_media_play,"▶ Abrir Bitácora",openPending)
                .build();
        }
        Intent stop=new Intent(this,AlarmSoundService.class).setAction("stop").setData(android.net.Uri.parse("bitacora-alarm://stop/"+id)).putExtra("id",id);
        PendingIntent action=PendingIntent.getService(this,0,stop,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("Bitácora · Tiempo terminado").setContentText(text).setCategory(Notification.CATEGORY_ALARM).setOngoing(true).setContentIntent(NativeAlarms.show(this,id)).addAction(android.R.drawable.ic_media_pause,"Detener",action).build();
    }
    private void refreshForeground(){
        if(sounding.isEmpty()){stopSelf();return;}
        NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if(sounding.size()==1){
            String onlyId=sounding.iterator().next();
            nm.cancel(onlyId,7101);
            boolean onlyStrict=strictSounding.contains(onlyId);
            startForeground(7100,card(onlyId,NativeAlarms.read(this,onlyId).optString("label","Temporizador"),onlyStrict));
            return;
        }
        String firstId=strictSounding.isEmpty()?sounding.iterator().next():strictSounding.iterator().next();
        boolean anyStrict=!strictSounding.isEmpty();
        startForeground(7100,card(firstId,sounding.size()+" temporizadores terminados",anyStrict));
        for(String sid:sounding){
            nm.notify(sid,7101,card(sid,NativeAlarms.read(this,sid).optString("label","Temporizador"),strictSounding.contains(sid)));
        }
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null){stopSelf();return START_NOT_STICKY;}
        String id=intent.getStringExtra("id");if(!TimerRequest.validId(id)){stopSelf();return START_NOT_STICKY;}
        NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if("stop".equals(intent.getAction())){
            boolean force=intent.getBooleanExtra("force",false);
            if(strictSounding.contains(id)&&!force)return START_NOT_STICKY;
            sounding.remove(id);strictSounding.remove(id);nm.cancel(id,7101);refreshForeground();return START_NOT_STICKY;
        }
        JSONObject v=NativeAlarms.read(this,id);if(!v.optBoolean("armed")){refreshForeground();return START_NOT_STICKY;}
        boolean strict=v.optBoolean("strict",false);
        NativeAlarms.channel(this);sounding.add(id);if(strict)strictSounding.add(id);
        refreshForeground();
        if(player==null)try{
            wake=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Bitacora:alarma");wake.setReferenceCounted(false);wake.acquire(65000);
            player=new MediaPlayer();player.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK);player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            android.net.Uri sound=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);if(sound==null)sound=Settings.System.DEFAULT_NOTIFICATION_URI;
            player.setDataSource(this,sound);player.setLooping(true);player.prepare();player.start();
        }catch(Exception ignored){}
        if(strict){
            handler.removeCallbacks(wakeRenew);
            handler.postDelayed(wakeRenew,50000);
            return START_STICKY;
        }
        handler.postDelayed(()->{if(!strictSounding.contains(id)){sounding.remove(id);nm.cancel(id,7101);refreshForeground();}},60000);
        return START_NOT_STICKY;
    }
    @Override public void onDestroy(){handler.removeCallbacksAndMessages(null);if(player!=null){player.release();player=null;}if(wake!=null&&wake.isHeld())wake.release();stopForeground(true);super.onDestroy();}
}
