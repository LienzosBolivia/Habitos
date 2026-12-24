import com.lienzosbolivia.bitacoratimer.NotificationFilter;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class NotificationFilterTest {
    public static void main(String[] args) {
        // Ignored system packages
        if (!NotificationFilter.isIgnoredSystemPackage("com.android.systemui")) throw new AssertionError("systemui must be ignored");
        if (!NotificationFilter.isIgnoredSystemPackage("com.lienzosbolivia.bitacoraalarms")) throw new AssertionError("self must be ignored");
        if (NotificationFilter.isIgnoredSystemPackage("bo.com.bnb.movil")) throw new AssertionError("BNB must not be ignored");

        // Finance heuristics
        Set<String> empty = new HashSet<>();
        if (!NotificationFilter.shouldCapture("bo.com.bnb.movil", "BNB Móvil", "Débito QR", "Bs 45,50", false, empty)) {
            throw new AssertionError("BNB notification must be captured");
        }
        if (!NotificationFilter.shouldCapture("com.bancamovil.ganadero", "GanaMóvil", "Aviso", "Retiro Bs 200", false, empty)) {
            throw new AssertionError("GanaMóvil notification must be captured");
        }
        if (!NotificationFilter.shouldCapture("com.random.app", "SMS", "Aviso", "Se realizó una transferencia de Bs 300,00 en tu cuenta", false, empty)) {
            throw new AssertionError("Currency + finance text must be captured");
        }
        if (NotificationFilter.shouldCapture("com.whatsapp", "WhatsApp", "Juan", "Hola vamos a cenar", false, empty)) {
            throw new AssertionError("Unrelated chat must not be captured by default");
        }
        if (!NotificationFilter.shouldCapture("com.custom.bankapp", "Mi Banco", "Alerta", "Operación lista", false, Collections.singleton("com.custom.bankapp"))) {
            throw new AssertionError("Explicitly allowed package must be captured");
        }
        if (!NotificationFilter.shouldCapture("com.custom.other", "Otra", "Msg", "Hola", true, empty)) {
            throw new AssertionError("captureAll must capture non-system app");
        }

        // Deterministic ID
        String id1 = NotificationFilter.deterministicId("bo.com.bnb.movil", 1700000040000L, "Débito", "Bs 50");
        String id2 = NotificationFilter.deterministicId("bo.com.bnb.movil", 1700000045000L, "Débito", "Bs 50");
        String id3 = NotificationFilter.deterministicId("bo.com.bnb.movil", 1700000180000L, "Débito", "Bs 50");
        if (!id1.equals(id2)) throw new AssertionError("Same minute + text must yield same ID");
        if (id1.equals(id3)) throw new AssertionError("Different minute must yield different ID");
        if (!id1.startsWith("n_") || id1.length() != 18) throw new AssertionError("Unexpected ID format: " + id1);

        // Base64URL encoding
        String enc = NotificationFilter.encodeBase64Url("{\"ok\":true,\"txt\":\"Bs 12,50 ñ\"}".getBytes(StandardCharsets.UTF_8));
        String decoded = new String(Base64.getUrlDecoder().decode(enc), StandardCharsets.UTF_8);
        if (!decoded.equals("{\"ok\":true,\"txt\":\"Bs 12,50 ñ\"}")) {
            throw new AssertionError("Base64URL roundtrip failed: " + decoded);
        }

        System.out.println("NotificationFilterTest passed");
    }
}
