package com.lienzosbolivia.bitacoratimer;

import android.app.AlarmManager;
import android.content.Context;
import org.json.JSONObject;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=28)
public class NativeAlarmsTest {
    Context context;AlarmManager manager;
    final String first="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",second="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    @Before public void setup(){context=RuntimeEnvironment.getApplication();manager=(AlarmManager)context.getSystemService(Context.ALARM_SERVICE);NativeAlarms.prefs(context).edit().clear().commit();}
    @Test public void severalTimersAndRetryNeverReplaceEachOther()throws Exception{
        JSONObject a=NativeAlarms.arm(context,first,180,"Descanso");JSONObject b=NativeAlarms.arm(context,second,600,"Otra tarea");
        assertEquals(2,Shadows.shadowOf(manager).getScheduledAlarms().size());assertEquals(2,NativeAlarms.all(context).size());
        JSONObject repeat=NativeAlarms.arm(context,first,180,"Descanso");assertEquals(a.getLong("start"),repeat.getLong("start"));assertEquals(a.getLong("end"),repeat.getLong("end"));
        assertEquals(2,Shadows.shadowOf(manager).getScheduledAlarms().size());assertNotEquals(NativeAlarms.pending(context,first),NativeAlarms.pending(context,second));
        assertTrue(b.getLong("end")>a.getLong("end"));
    }
    @Test public void cancellingOneLeavesTheOtherScheduled()throws Exception{
        NativeAlarms.arm(context,first,180,"Uno");JSONObject b=NativeAlarms.arm(context,second,600,"Dos");NativeAlarms.cancel(context,first);
        assertEquals(1,Shadows.shadowOf(manager).getScheduledAlarms().size());assertFalse(NativeAlarms.read(context,first).has("id"));
        assertEquals(b.getLong("end"),NativeAlarms.read(context,second).getLong("end"));assertTrue(NativeAlarms.read(context,second).getBoolean("armed"));
    }
    @Test public void anIndefiniteStartAcknowledgesButSchedulesNoEndAlarm()throws Exception{
        JSONObject v=NativeAlarms.arm(context,first,0,"Sin límite");assertTrue(v.getBoolean("armed"));assertEquals(0,v.getLong("end"));assertEquals(0,Shadows.shadowOf(manager).getScheduledAlarms().size());
    }
    @Test public void invalidRequestCannotCreateAnAlarm()throws Exception{
        try{NativeAlarms.arm(context,first,86401,"Inválido");fail();}catch(IllegalArgumentException expected){}
        assertEquals(0,Shadows.shadowOf(manager).getScheduledAlarms().size());assertEquals(0,NativeAlarms.all(context).size());
    }
}
