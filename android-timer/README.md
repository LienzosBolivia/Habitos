# Bitácora · Alarmas Android 2.4

El puente 2 programa temporizadores **propios** mediante `AlarmManager.setAlarmClock`. Ya no delega la activación a otra aplicación Reloj, que no proporciona un resultado de inicio verificable. Cada solicitud tiene una URI y un PendingIntent únicos: varios temporizadores pueden coexistir y cancelar uno no cancela los demás.

Instala `bitacora-alarmas-2.4.0.apk` desde la versión `timer-bridge-v2.4.0` del repositorio. La aplicación se llama **Bitácora · Alarmas** y usa el identificador `com.lienzosbolivia.bitacoraalarms`, distinto del puente anterior, para evitar conflictos con la firma de distribución directa. El APK está firmado con clave de depuración; no proviene de Play Store. Para pasar desde 2.0 hay que desinstalar solo el puente Android anterior: la firma de depuración de aquella compilación no se conservó. Esto cancela los temporizadores que tenga pendientes. Instala 2.4 cuando esos temporizadores ya hayan terminado y concede sus permisos. No desinstales la web ni borres sus datos. El identificador del puente 2 se conserva para la integración con Bitácora. Esta versión no solicita acceso a notificaciones bancarias; Finanzas opera directamente con extractos PDF/CSV en la web.

En la primera activación se solicitan alarmas exactas y notificaciones cuando la versión de Android lo exige. No se confirma ningún inicio antes de contar con los permisos, guardar el registro y aceptar Android la programación. El puente devuelve a la web un nonce impredecible con las marcas de inicio/fin. La web verifica la solicitud pendiente y aplica el inicio y el gasto de moneda una sola vez. Reintentar el mismo identificador devuelve las mismas marcas de tiempo; no vuelve a empezar ni crea otro temporizador.

Un inicio sin límite devuelve una confirmación sin crear una alarma de finalización. Los temporizadores finitos usan el sistema de Android, fuera del navegador. Al vencer, un servicio de audio de alarma muestra una tarjeta por temporizador y permite detenerla; si coinciden varios, suena una alarma común y permanecen las tarjetas individuales. El servicio detiene el sonido al minuto o al detener todos los avisos. Usa el volumen de alarmas del dispositivo. Si Android impide iniciar el servicio, se intenta una notificación de alarma de respaldo.

Se resguardan los registros y se reprograman plazos futuros al reiniciar el teléfono, si permanecen los permisos. El usuario puede cancelar temporizadores individualmente desde la web o desde la aplicación Android. No se solicita internet, cuentas, contactos ni acceso a los datos de hábitos. La confirmación indica que Android aceptó programar; no garantiza un volumen audible, permisos futuros ni supervivencia a una detención forzada de la app.

## Compilar y verificar

JDK 17, SDK 35, Gradle 8.11.1:

```sh
gradle -p android-timer :app:assembleDebug :app:testDebugUnitTest :app:lintDebug --no-daemon
```

Las pruebas Robolectric verifican temporizadores simultáneos, idempotencia de solicitudes, cancelación individual y límites inválidos con AlarmManager de Android simulado. La política pura comprueba duración y desbordamientos. El sonido y los permisos especiales requieren una prueba en el teléfono real. El flujo publica una versión inmutable al llegar a main; futuras actualizaciones deben conservar una clave de distribución privada o usar un instalador/identificador distinto. No se incluyen claves privadas de distribución en este repositorio.

## Limpieza diaria

Una operación silenciosa de Android se programa para las 00:02 del siguiente cambio de día local. Es inexacta: Android puede retrasar tareas de mantenimiento por ahorro de batería. La misma limpieza se ejecuta al abrir el puente y al reiniciar, cambiar la hora o cambiar de zona horaria. La programación usa días de calendario para respetar cambios de horario de verano.

Se borran los registros que terminaron antes del día actual, sus avisos residuales y los recibos sin alarma de finalización de días anteriores. Se dejan al menos 65 segundos desde el vencimiento para no cortar la señal que puede durar un minuto. Las alarmas con un vencimiento futuro y las terminadas hoy se conservan. Las canceladas ya se eliminan de inmediato. La web también depura sus registros técnicos de días anteriores sin tocar los recibos de pagos, las monedas, las evidencias ni los recordatorios de Google Calendar.
