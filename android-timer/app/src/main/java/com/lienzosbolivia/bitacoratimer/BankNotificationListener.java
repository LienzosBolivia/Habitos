package com.lienzosbolivia.bitacoratimer;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.Set;

/**
 * Captures posted notifications from banking/wallet apps in the background and persists them
 * in NotificationStore until Bitácora fetches and acknowledges receipt.
 */
public final class BankNotificationListener extends NotificationListenerService {
    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            if (sbn == null) return;
            String pkg = sbn.getPackageName();
            if (NotificationFilter.isIgnoredSystemPackage(pkg) || getPackageName().equals(pkg)) return;

            Notification notif = sbn.getNotification();
            if (notif == null) return;
            if ((notif.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

            Bundle extras = notif.extras;
            if (extras == null) return;

            String title = charSeqToString(extras.getCharSequence(Notification.EXTRA_TITLE));
            String bigText = charSeqToString(extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
            String text = charSeqToString(extras.getCharSequence(Notification.EXTRA_TEXT));
            String subText = charSeqToString(extras.getCharSequence(Notification.EXTRA_SUB_TEXT));

            CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            StringBuilder bodyBuilder = new StringBuilder();
            if (!bigText.isEmpty()) bodyBuilder.append(bigText);
            else if (!text.isEmpty()) bodyBuilder.append(text);

            if (lines != null && lines.length > 0) {
                for (CharSequence line : lines) {
                    String s = charSeqToString(line);
                    if (!s.isEmpty() && bodyBuilder.indexOf(s) < 0) {
                        if (bodyBuilder.length() > 0) bodyBuilder.append('\n');
                        bodyBuilder.append(s);
                    }
                }
            }
            if (!subText.isEmpty() && bodyBuilder.indexOf(subText) < 0) {
                if (bodyBuilder.length() > 0) bodyBuilder.append('\n');
                bodyBuilder.append(subText);
            }

            String body = bodyBuilder.toString().trim();
            String appName = resolveAppName(pkg);
            long postTime = sbn.getPostTime() > 0 ? sbn.getPostTime() : System.currentTimeMillis();

            // Store only package/app metadata for app selector UI (no message contents for non-finance apps).
            NotificationStore.recordSeenApp(this, pkg, appName, postTime);

            boolean captureAll = NotificationStore.isCaptureAll(this);
            Set<String> allowed = NotificationStore.getAllowedPackages(this);
            if (!NotificationFilter.shouldCapture(pkg, appName, title, body, captureAll, allowed)) return;

            String id = NotificationFilter.deterministicId(pkg, postTime, title, body);
            NotificationStore.appendIfNew(this, id, pkg, appName, title, body, postTime);
        } catch (Throwable ignored) {
            // Never crash the notification listener service on malformed extras.
        }
    }

    private String resolveAppName(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(info);
            if (label != null && label.length() > 0) return label.toString();
        } catch (Exception ignored) {}
        return pkg;
    }

    private static String charSeqToString(CharSequence cs) {
        return cs == null ? "" : cs.toString().trim();
    }
}
