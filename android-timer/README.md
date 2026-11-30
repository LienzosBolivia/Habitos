# Bitácora · Puente de temporizadores Android

Aplicación complementaria mínima para Android 6 o posterior. Recibe un plazo absoluto desde Bitácora mediante `bitacora-timer://timer?at=...&id=...&label=...` y envía `AlarmClock.ACTION_SET_TIMER` a la aplicación Reloj con el tiempo **restante** en segundos y `EXTRA_SKIP_UI=true`. Reloj ejecuta el temporizador; el puente no depende de un proceso web ni mantiene un servicio en segundo plano.

Instala el APK publicado en la versión `timer-bridge-v1.0.0` de este repositorio. Android puede pedir autorizar la instalación desde el navegador; el instalador es de distribución directa, firmado con clave de depuración, no una aplicación de Play Store. No solicita internet, cuentas de Google, contactos, archivos ni acceso a los datos de hábitos. Solo declara `SET_ALARM`.

En Bitácora, pulsa **Activar en Reloj (Android)** junto al tiempo corto. El puente comprueba que el plazo no haya vencido y envía el tiempo restante. Verifica en Reloj que el temporizador esté funcionando y tenga sonido. La compatibilidad final depende de la aplicación Reloj instalada; si rechaza la solicitud o no la admite, usa el tiempo mostrado para crearla manualmente.

Un recibo local evita reenviar automáticamente la misma solicitud al volver o girar la pantalla. No es una confirmación de que Reloj haya iniciado el temporizador. El botón de reenvío avisa del riesgo de duplicados. El puente no puede identificar ni cancelar de forma fiable un temporizador ya creado por otra app: al pausar/reprogramar en Bitácora, cancela el anterior en Reloj. No uses el reenvío como botón para consultar: **Ver temporizadores en Reloj** no crea otro.

## Compilar

JDK 17, Android SDK 35 y Gradle 8.11.1:

```sh
gradle -p android-timer :app:assembleDebug :app:lintDebug --no-daemon
```

El flujo `android-timer.yml` compila, comprueba los límites de tiempo y genera el APK. Al llegar a `main` publica la primera versión del instalador, sin reemplazar un APK ya publicado con una firma diferente. Las actualizaciones requieren aumentar la versión y conservar una clave de firma de distribución. No se almacena ninguna clave privada de distribución en este repositorio.

Las pruebas de política comprueban expiración, redondeo, límite de 24 horas, desbordamiento, identificadores y tiempo perdido durante la entrega. La prueba de sonido y compatibilidad con Reloj requiere un teléfono real.
