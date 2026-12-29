package com.lienzosbolivia.bitacoratimer;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import org.json.*;
import java.util.*;

/** Every request has a unique PendingIntent URI; registering another never replaces it. */
final class NativeAlarms {
    static final String CHANNEL="bitacora_native_v2";
    static android.content.SharedPreferences prefs(Context c){return c.getSharedPreferences("native_alarms_v2",Context.MODE_PRIVATE);}
    static JSONObject read(Context c,String id){try{return new JSONObject(prefs(c).getString(id,"{}"));}catch(Exception e){return new JSONObject();}}
    static List<JSONObject> all(Context c){List<JSONObject> out=new ArrayList<>();for(String id:prefs(c).getAll().keySet()){JSONObject v=read(c,id);if(v.has("id"))out.add(v);}Collections.sort(out,(a,b)->Long.compare(a.optLong("end"),b.optLong("end")));return out;}
    static final String CLEAN_HISTORY="com.lienzosbolivia.bitacoraalarms.CLEAN_HISTORY";
    static Intent cleanupIntent(Context c){return new Intent(c,AlarmReceiver.class).setAction(CLEAN_HISTORY).setData(Uri.parse("bitacora-alarm://history-cleanup"));}
    static PendingIntent cleanupPending(Context c){return PendingIntent.getBroadcast(c,0,cleanupIntent(c),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);}
    static int pruneHistory(Context c,long now){
        int removed=0;android.content.SharedPreferences.Editor edit=prefs(c).edit();
        AlarmManager alarms=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        NotificationManager notifications=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        for(JSONObject v:all(c))if(AlarmHistory.expired(v.optLong("start"),v.optLong("end"),now,TimeZone.getDefault())){
            String id=v.optString("id");PendingIntent expired=pending(c,id);alarms.cancel(expired);expired.cancel();show(c,id).cancel();
            notifications.cancel(id,7101);notifications.cancel(id,7102);edit.remove(id);removed++;
        }
        if(removed>0)edit.commit();return removed;
    }
    static void maintainHistory(Context c){
        long now=System.currentTimeMillis();pruneHistory(c,now);
        // Housekeeping is silent and inexact; it never takes an exact user-alarm slot.
        ((AlarmManager)c.getSystemService(Context.ALARM_SERVICE)).set(AlarmManager.RTC_WAKEUP,AlarmHistory.nextCleanup(now,TimeZone.getDefault()),cleanupPending(c));
    }
    static Intent ring(Context c,String id){return new Intent(c,AlarmReceiver.class).setData(Uri.parse("bitacora-alarm://ring/"+id)).putExtra("id",id);}
    static PendingIntent pending(Context c,String id){return PendingIntent.getBroadcast(c,0,ring(c,id),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);}
    static PendingIntent show(Context c,String id){return PendingIntent.getActivity(c,0,new Intent(c,MainActivity.class).setData(Uri.parse("bitacora-alarm://timer?op=status&id="+id)),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);}
    static void channel(Context c){if(Build.VERSION.SDK_INT>=26){NotificationChannel n=new NotificationChannel(CHANNEL,"Temporizadores",NotificationManager.IMPORTANCE_HIGH);n.setSound(null,null);n.setDescription("Temporizadores activos y control de alarma");c.getSystemService(NotificationManager.class).createNotificationChannel(n);}}
    static void register(Context c,JSONObject record){
        long end=record.optLong("end");if(end<=0)return;
        AlarmManager m=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        if(Build.VERSION.SDK_INT>=31&&!m.canScheduleExactAlarms())throw new SecurityException("Permite alarmas exactas en Ajustes.");
        m.setAlarmClock(new AlarmManager.AlarmClockInfo(end,show(c,record.optString("id"))),pending(c,record.optString("id")));
    }
    static JSONObject arm(Context c,String id,int seconds,String label)throws Exception{
        return arm(c,id,seconds,label,false);
    }
    static JSONObject arm(Context c,String id,int seconds,String label,boolean strict)throws Exception{
        if(!TimerRequest.validId(id)||seconds<0||seconds>86400)throw new IllegalArgumentException("Temporizador inválido");
        JSONObject old=read(c,id);if(old.has("id")&&old.optBoolean("armed"))return old;
        long start=old.has("id")?old.getLong("start"):System.currentTimeMillis();
        JSONObject v=new JSONObject().put("id",id).put("start",start).put("end",seconds==0?0:start+seconds*1000L).put("label",label).put("strict",strict).put("armed",false);
        if(!prefs(c).edit().putString(id,v.toString()).commit())throw new Exception("No se pudo guardar el temporizador.");
        try{register(c,v);v.put("armed",true);if(!prefs(c).edit().putString(id,v.toString()).commit())throw new Exception("No se pudo confirmar el guardado.");}
        catch(Exception e){((AlarmManager)c.getSystemService(Context.ALARM_SERVICE)).cancel(pending(c,id));prefs(c).edit().remove(id).commit();throw e;}
        return v;
    }
    static void cancel(Context c,String id){((AlarmManager)c.getSystemService(Context.ALARM_SERVICE)).cancel(pending(c,id));prefs(c).edit().remove(id).commit();((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(id,7102);c.startService(new Intent(c,AlarmSoundService.class).setAction("stop").putExtra("id",id).putExtra("force",true));}
}
