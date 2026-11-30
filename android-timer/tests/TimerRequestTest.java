import com.lienzosbolivia.bitacoratimer.TimerRequest;

public final class TimerRequestTest {
    private static void check(boolean condition) { if (!condition) throw new AssertionError(); }
    public static void main(String[] args) {
        long now = 1000000000L;
        check(TimerRequest.remainingSeconds(now + 180000, now) == 180);
        check(TimerRequest.remainingSeconds(now + 180000, now + 45000) == 135);
        check(TimerRequest.remainingSeconds(now + 1, now) == 1);
        check(TimerRequest.remainingSeconds(now, now) == 0);
        check(TimerRequest.remainingSeconds(now - 1, now) == 0);
        check(TimerRequest.remainingSeconds(now + 86400000, now) == 86400);
        check(TimerRequest.remainingSeconds(now + 86400001, now) == 0);
        check(TimerRequest.remainingSeconds(Long.MAX_VALUE, -1) == 0);
        check(TimerRequest.validId("b0123456789abcdef"));
        check(!TimerRequest.validId(null));
        check(!TimerRequest.validId("bad;component=x"));
        check(!TimerRequest.validId(""));
        System.out.println("12 timer request checks passed");
    }
}
