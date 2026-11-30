package com.lienzosbolivia.bitacoratimer;

/** Pure policy: calculate at handoff time, never extend a break by restarting its full duration. */
public final class TimerRequest {
    public static int remainingSeconds(long deadline, long now) {
        long delta;
        try { delta = Math.subtractExact(deadline, now); } catch (ArithmeticException e) { return 0; }
        if (delta <= 0 || delta > 86400000L) return 0;
        return (int) ((delta + 999L) / 1000L);
    }
    public static boolean validId(String id) { return id != null && id.matches("[a-z0-9]{5,100}"); }
    private TimerRequest() {}
}
