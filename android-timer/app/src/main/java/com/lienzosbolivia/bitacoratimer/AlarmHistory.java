package com.lienzosbolivia.bitacoratimer;

import java.util.Calendar;
import java.util.TimeZone;

/** Local calendar days, including daylight-saving changes; active timers are never history. */
public final class AlarmHistory {
    private AlarmHistory() {}
    public static long dayStart(long now,TimeZone zone){
        Calendar day=Calendar.getInstance(zone);day.setTimeInMillis(now);
        day.set(Calendar.HOUR_OF_DAY,0);day.set(Calendar.MINUTE,0);day.set(Calendar.SECOND,0);day.set(Calendar.MILLISECOND,0);
        return day.getTimeInMillis();
    }
    public static long nextCleanup(long now,TimeZone zone){
        Calendar day=Calendar.getInstance(zone);day.setTimeInMillis(dayStart(now,zone));day.set(Calendar.MINUTE,2);
        if(day.getTimeInMillis()<=now)day.add(Calendar.DATE,1);
        return day.getTimeInMillis();
    }
    public static boolean expired(long start,long end,long now,TimeZone zone){
        long today=dayStart(now,zone);
        if(end>0)return end<today && end<now-65000L;
        return end==0 && start>0 && start<today;
    }
}
