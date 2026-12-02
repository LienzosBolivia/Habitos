import com.lienzosbolivia.bitacoratimer.AlarmHistory;
import java.util.*;

public final class AlarmHistoryTest {
    static void check(boolean ok){if(!ok)throw new AssertionError();}
    static long at(TimeZone zone,int year,int month,int day,int hour,int minute){Calendar c=Calendar.getInstance(zone);c.clear();c.set(year,month-1,day,hour,minute);return c.getTimeInMillis();}
    public static void main(String[] args){
        TimeZone zone=TimeZone.getTimeZone("America/La_Paz");long midnight=at(zone,2026,12,2,0,0),now=midnight+120000;
        check(AlarmHistory.dayStart(now,zone)==midnight);
        check(AlarmHistory.expired(midnight-3600000,midnight-120000,now,zone));
        check(!AlarmHistory.expired(midnight-3600000,midnight+180000,now,zone));
        check(!AlarmHistory.expired(midnight,midnight+60000,now,zone));
        check(AlarmHistory.expired(midnight-3600000,0,now,zone));
        check(!AlarmHistory.expired(midnight,0,now,zone));
        check(!AlarmHistory.expired(midnight-3600000,midnight-1000,midnight+1000,zone));
        check(AlarmHistory.nextCleanup(midnight+60000,zone)==midnight+120000);
        check(AlarmHistory.nextCleanup(now,zone)==at(zone,2026,12,3,0,2));
        TimeZone dst=TimeZone.getTimeZone("America/New_York");long spring=at(dst,2026,3,8,0,2);
        check(AlarmHistory.nextCleanup(spring,dst)-spring==23*3600000L);
        long fall=at(dst,2026,11,1,0,2);check(AlarmHistory.nextCleanup(fall,dst)-fall==25*3600000L);
        System.out.println("11 alarm history checks passed");
    }
}
