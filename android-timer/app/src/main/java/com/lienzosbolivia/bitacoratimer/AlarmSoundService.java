package com.lienzosbolivia.bitacoratimer;

import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
import android.provider.Settings;
import java.util.*;
import org.json.JSONObject;

/** One sound, independent alarm cards. Dismissing one never dismisses another. */
public final class AlarmSoundService extends Service {
    private final Set<String> sounding=new HashSet<>();
    private MediaPlayer player;private PowerManager.WakeLock wake;private final Handler handler=new Handler(Looper.getMainLooper());
    @Override public IBinder onBind(Intent i){return null;}
    private Notification card(String id,String text){
        Intent stop=new Intent(this,AlarmSoundService.class).setAction("stop").setData(android.net.Uri.parse("bitacora-alarm://stop/"+id)).putExtra("id",id);
        PendingIntent action=PendingIntent.getService(this,0,stop,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,NativeAlarms.CHANNEL):new Notification.Builder(this);
        return b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("Bitácora · Tiempo terminado").setContentText(text).setCategory(Notification.CATEGORY_ALARM).setOngoing(true).setContentIntent(NativeAlarms.show(this,id)).addAction(android.R.drawable.ic_media_pause,"Detener",action).build();
    }
    private void refreshForeground(){
        if(sounding.isEmpty()){stopSelf();return;}
        NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if(sounding.size()==1){
            String onlyId=sounding.iterator().next();
            nm.cancel(onlyId,7101);
            startForeground(7100,card(onlyId,NativeAlarms.read(this,onlyId).optString("label","Temporizador")));
            return;
        }
        String firstId=sounding.iterator().next();
        startForeground(7100,card(firstId,sounding.size()+" temporizadores terminados"));
        for(String sid:sounding){
            nm.notify(sid,7101,card(sid,NativeAlarms.read(this,sid).optString("label","Temporizador")));
        }
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null){stopSelf();return START_NOT_STICKY;}
        String id=intent.getStringExtra("id");if(!TimerRequest.validId(id)){stopSelf();return START_NOT_STICKY;}
        NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if("stop".equals(intent.getAction())){
            sounding.remove(id);nm.cancel(id,7101);refreshForeground();return START_NOT_STICKY;
        }
        JSONObject v=NativeAlarms.read(this,id);if(!v.optBoolean("armed")){refreshForeground();return START_NOT_STICKY;}
        NativeAlarms.channel(this);sounding.add(id);
        refreshForeground();
        if(player==null)try{
            wake=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Bitacora:alarma");wake.setReferenceCounted(false);wake.acquire(65000);
            player=new MediaPlayer();player.setWakeMode(this,PowerManager.PARTIAL_WAKE_LOCK);player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            android.net.Uri sound=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);if(sound==null)sound=Settings.System.DEFAULT_NOTIFICATION_URI;
            player.setDataSource(this,sound);player.setLooping(true);player.prepare();player.start();
        }catch(Exception ignored){}
        handler.postDelayed(()->{sounding.remove(id);nm.cancel(id,7101);refreshForeground();},60000);
        return START_NOT_STICKY;
    }
    @Override public void onDestroy(){handler.removeCallbacksAndMessages(null);if(player!=null){player.release();player=null;}if(wake!=null&&wake.isHeld())wake.release();stopForeground(true);super.onDestroy();}
}
