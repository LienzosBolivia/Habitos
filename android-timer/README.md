# Bitácora · Alarmas Android 2.0

El puente 2 programa temporizadores **propios** mediante `AlarmManager.setAlarmClock`. Ya no delega la activación a otra aplicación Reloj, que no proporciona un resultado de inicio verificable. Cada solicitud tiene una URI y un PendingIntent únicos: varios temporizadores pueden coexistir y cancelar uno no cancela los demás.

Instala `bitacora-alarmas-2.0.0.apk` desde la versión `timer-bridge-v2.0.0` del repositorio. La aplicación se llama **Bitácora · Alarmas** y usa el identificador `com.lienzosbolivia.bitacoraalarms`, distinto del puente anterior, para evitar conflictos con la firma de distribución directa. El APK está firmado con clave de depuración; no proviene de Play Store. El antiguo puente puede permanecer instalado, pero la web nueva llama al paquete nuevo.

En la primera activación se solicitan alarmas exactas y notificaciones cuando la versión de Android lo exige. No se confirma ningún inicio antes de contar con los permisos, guardar el registro y aceptar Android la programación. El puente devuelve a la web un nonce impredecible con las marcas de inicio/fin. La web verifica la solicitud pendiente y aplica el inicio y el gasto de moneda una sola vez. Reintentar el mismo identificador devuelve las mismas marcas de tiempo; no vuelve a empezar ni crea otro temporizador.

Un inicio sin límite devuelve una confirmación sin crear una alarma de finalización. Los temporizadores finitos usan el sistema de Android, fuera del navegador. Al vencer, un servicio de audio de alarma muestra una tarjeta por temporizador y permite detenerla; si coinciden varios, suena una alarma común y permanecen las tarjetas individuales. El servicio detiene el sonido al minuto o al detener todos los avisos. Usa el volumen de alarmas del dispositivo. Si Android impide iniciar el servicio, se intenta una notificación de alarma de respaldo.

Se resguardan los registros y se reprograman plazos futuros al reiniciar el teléfono, si permanecen los permisos. El usuario puede cancelar temporizadores individualmente desde la web o desde la aplicación Android. No se solicita internet, cuentas, contactos ni acceso a los datos de hábitos. La confirmación indica que Android aceptó programar; no garantiza un volumen audible, permisos futuros ni supervivencia a una detención forzada de la app.

## Compilar y verificar

JDK 17, SDK 35, Gradle 8.11.1:

```sh
gradle -p android-timer :app:assembleDebug :app:testDebugUnitTest :app:lintDebug --no-daemon
```

Las pruebas Robolectric verifican temporizadores simultáneos, idempotencia de solicitudes, cancelación individual y límites inválidos con AlarmManager de Android simulado. La política pura comprueba duración y desbordamientos. El sonido y los permisos especiales requieren una prueba en el teléfono real. El flujo publica una versión inmutable al llegar a main; futuras actualizaciones deben conservar una clave de distribución privada o usar un instalador/identificador distinto. No se incluyen claves privadas de distribución en este repositorio.
