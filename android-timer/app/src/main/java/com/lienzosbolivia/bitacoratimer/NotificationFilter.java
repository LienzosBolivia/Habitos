package com.lienzosbolivia.bitacoratimer;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/**
 * Pure Java notification filter, deterministic ID generator, and Base64URL codec
 * (zero Android SDK dependencies so it runs in plain javac unit tests).
 */
public final class NotificationFilter {
    private static final Set<String> IGNORED_PACKAGES = new HashSet<>(Arrays.asList(
            "com.lienzosbolivia.bitacoraalarms",
            "android",
            "com.android.systemui",
            "com.google.android.gms",
            "com.android.vending",
            "com.android.providers.downloads",
            "com.android.deskclock",
            "com.google.android.deskclock"
    ));

    private static final String[] BANK_APP_CUES = new String[]{
            "bnb", "ganadero", "ganamovil", "bg.com", "bmsc", "mercantil",
            "bisa", "ebisa", "bancounion", "unimovil", "uninet", "baneco",
            "economico", "bancosol", "altoke", "soli", "fortaleza", "fie",
            "prodem", "yape", "tigo", "bcp", "banco", "bank", "banca",
            "wallet", "billetera", "pago", "pagos", "finanz"
    };

    private static final String[] FINANCE_TEXT_CUES = new String[]{
            "bs ", "bs.", "bob", "$us", "usd", "débito", "debito", "abono",
            "depósito", "deposito", "transferencia", "retiro", "pago",
            "compra", "consumo", "cajero", "atm", "qr", "saldo", "cuenta",
            "tarjeta", "acredit", "cargo", "importe", "monto", "recibiste",
            "enviaste", "pagaste"
    };

    private static final char[] B64_URL =
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray();

    private NotificationFilter() {}

    public static String clean(String value) {
        if (value == null) return "";
        return value.replace('\r', ' ').replace('\n', ' ').trim().replaceAll("\\s+", " ");
    }

    public static boolean isIgnoredSystemPackage(String pkg) {
        if (pkg == null) return true;
        String p = pkg.trim().toLowerCase(Locale.ROOT);
        return p.isEmpty() || IGNORED_PACKAGES.contains(p);
    }

    public static boolean looksLikeFinanceNotification(String pkg, String appName, String title, String body) {
        String appHay = ((pkg == null ? "" : pkg) + " " + (appName == null ? "" : appName)).toLowerCase(Locale.ROOT);
        for (String cue : BANK_APP_CUES) {
            if (appHay.contains(cue)) return true;
        }
        String textHay = (" " + clean(title) + " " + clean(body) + " ").toLowerCase(Locale.ROOT);
        int hits = 0;
        boolean hasCurrency = false;
        for (String cue : FINANCE_TEXT_CUES) {
            if (textHay.contains(cue)) {
                hits++;
                if (cue.equals("bs ") || cue.equals("bs.") || cue.equals("bob") || cue.equals("$us") || cue.equals("usd")) {
                    hasCurrency = true;
                }
            }
        }
        return (hasCurrency && hits >= 2) || hits >= 3;
    }

    public static boolean shouldCapture(String pkg, String appName, String title, String body, boolean captureAll, Set<String> allowedPackages) {
        if (isIgnoredSystemPackage(pkg)) return false;
        String cleanTitle = clean(title);
        String cleanBody = clean(body);
        if (cleanTitle.isEmpty() && cleanBody.isEmpty()) return false;
        if (captureAll) return true;
        if (allowedPackages != null && allowedPackages.contains(pkg)) return true;
        return looksLikeFinanceNotification(pkg, appName, cleanTitle, cleanBody);
    }

    public static String deterministicId(String pkg, long postTimeMs, String title, String body) {
        long minuteBucket = Math.max(0L, postTimeMs) / 60000L;
        String seed = (pkg == null ? "" : pkg.trim().toLowerCase(Locale.ROOT))
                + "|" + minuteBucket
                + "|" + clean(title)
                + "|" + clean(body);
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(seed.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(18);
            sb.append("n_");
            for (int i = 0; i < 8; i++) {
                sb.append(String.format(Locale.ROOT, "%02x", digest[i] & 0xFF));
            }
            return sb.toString();
        } catch (Exception e) {
            return "n_" + Long.toHexString(seed.hashCode() & 0xFFFFFFFFL) + "_" + minuteBucket;
        }
    }

    public static String encodeBase64Url(byte[] input) {
        if (input == null || input.length == 0) return "";
        StringBuilder out = new StringBuilder(((input.length + 2) / 3) * 4);
        int i = 0;
        while (i < input.length) {
            int b0 = input[i++] & 0xFF;
            boolean has1 = i < input.length;
            int b1 = has1 ? (input[i++] & 0xFF) : 0;
            boolean has2 = i < input.length;
            int b2 = has2 ? (input[i++] & 0xFF) : 0;

            int triple = (b0 << 16) | (b1 << 8) | b2;
            out.append(B64_URL[(triple >>> 18) & 0x3F]);
            out.append(B64_URL[(triple >>> 12) & 0x3F]);
            if (has1) out.append(B64_URL[(triple >>> 6) & 0x3F]);
            if (has2) out.append(B64_URL[triple & 0x3F]);
        }
        return out.toString();
    }
}
