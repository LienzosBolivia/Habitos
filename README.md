# Bitácora de Hábitos

Aplicación en español para hábitos, rutinas, tareas, proyectos, sesiones de enfoque, recompensas y evidencias. Se sirve como sitio estático y se puede instalar como PWA.

## Protección de datos

- Los datos y las evidencias se guardan en IndexedDB. Un error de lectura no reinicia ni sobrescribe la bitácora.
- Antes de restaurar o reiniciar se conserva una copia recuperable completa. Se mantienen las últimas tres en este dispositivo, descargables desde **Estadísticas → Copia de seguridad → Ver copias recuperables**. Estas copias también dependen del almacenamiento del navegador: descarga un JSON para conservarlo fuera del dispositivo.
- Las restauraciones validan el formato y cambian datos y fotos en una sola transacción. Si la transacción falla, se conservan los datos anteriores.
- Si Drive y este dispositivo tienen versiones diferentes, se conservan los cambios locales y se pide elegir. Al elegir la copia local para Drive, se guardan ambas versiones como puntos de recuperación antes de subir. No hay fusión automática de registros.
- Una subida no da por sincronizados cambios realizados mientras estaba en curso. Los errores de Drive no se interpretan como ausencia de un respaldo.
- Las nuevas exportaciones excluyen claves de API y tokens. La clave de Groq se conserva en `sessionStorage` durante la sesión de la pestaña. Los respaldos antiguos ya existentes pueden conservar credenciales antiguas.

## Pantallas y planificación

**Hoy** muestra primero la locomotora y la sesión de enfoque; después, el creador de tareas con selector rápido y buscador de tareas guardadas/anteriores (permite filtrar escribiendo cualquier letra, elegir o ejecutar con un solo clic y quitar sugerencias sin borrar el historial) y las tareas del día. Conserva el tren, las monedas, la ruleta y los controles de sesión.

**Estadísticas** incluye períodos de 7, 30 y 90 días, comparación con el período anterior, tiempo ejecutando tareas, días con actividad, tareas completadas y progreso de proyectos. El tiempo de subtareas ya está incluido en su tarea; no se suma dos veces. Las rutinas nuevas guardan su fecha de creación; las antiguas mantienen el historial disponible. Tanto las **rutinas semanales** como los **hábitos diarios** permiten activar **«Tarea diferente por cada día»** (por ejemplo, lunes *Pecho*, martes *Pierna*, miércoles *Espalda*) y editarlos en línea con el botón **✎**.

La **IA** presenta una propuesta editable: permite elegir tareas, modificar subtareas, descartar el plan y evitar nombres duplicados antes de guardar. Los servicios externos requieren sus conexiones y permisos habituales.

## Apagado de emergencia

El botón rojo **Apagado de emergencia** de la cabecera inicia un protocolo de tres pasos pensado para frenar los apagados por impulso sin bloquear nunca una emergencia real:

1. **Baño de agua fría automático (10 minutos)**: el sistema guarda el tiempo real trabajado hasta ese instante y ejecuta automáticamente la tarea «🚿 Baño de agua fría» con cronómetro, límite de 10 minutos registrado en la bitácora y barra de progreso. En cualquier momento se puede cancelar el apagado y volver al sistema (o minimizar la ventana mientras corre el cronómetro; al llegar a 00:00 se abre automáticamente el contrato).
2. **Contrato de validación firmado**: al completar los 10 minutos se abre el contrato que exige marcar la casilla garantizando haber cumplido el baño de agua fría, escribir una firma personal (mínimo 3 caracteres) y detallar el motivo real de la emergencia (mínimo 5 palabras) para desbloquear la decisión.
3. **Desbloqueo — Pausa de claridad psicológica**: recién después de completar los 10 minutos y firmar el contrato se desbloquea la pregunta final, citando el motivo escrito y planteando preguntas retóricas para decidir entre **No apagar — Mantener el sistema activo** (opción destacada) o **Sí, apagar el sistema ahora**. En ambos casos la evidencia firmada del baño frío se guarda en la galería local (sin otorgar monedas extra).

Al confirmar el apagado real, conserva el tiempo trabajado hasta ese instante y termina la sesión actual sin completar tareas pendientes, gastar monedas ni desactivar permanentemente el encendido automático. Detiene la locomotora, el descanso y el seguimiento automático. Una Piedra del Estudio en curso se conserva como interrumpida, sin premio ni penalización por el estudio incompleto. Los compromisos cuya hora cae dentro del apagado no generan una nueva penalización de seguimiento.

El modo queda guardado en la bitácora y continúa al recargar. Desde el mismo botón se puede consultar el historial de evidencias, con fechas de apagado, reactivación y firma del contrato. **Reactivar sistema** devuelve los controles normales sin recuperar la sesión anterior ni disparar el inicio automático de ese mismo día. La configuración anterior del inicio automático se conserva para las próximas jornadas.

Durante la emergencia no se programan nuevos avisos. Calendar retira los avisos futuros administrados por la bitácora cuando hay conexión y autorización; los temporizadores ya enviados al puente Android son externos al navegador y deben cancelarse mediante los controles individuales de Temporizadores. La página no puede apagar alarmas del teléfono de forma independiente. El registro y el estado del protocolo viajan con los respaldos normales; otras pestañas o dispositivos deben abrir la versión guardada para respetar el mismo estado.

## Desarrollo y pruebas

El código de la aplicación permanece en `index.html`; no requiere compilación ni dependencias para utilizarla. Las dependencias siguientes son solo para pruebas (Node.js 24):

```sh
npm ci
npm test
npx playwright install --with-deps chromium
npm run test:browser
```

Las pruebas de datos usan JSDOM e IndexedDB simulado para verificar errores de escritura, restauración atómica, copias recuperables, conflictos de Drive, estadísticas y revisión de planes de IA. Las pruebas de navegador usan Chromium, una pantalla móvil y datos sintéticos; no utilizan cuentas personales ni claves reales de los servicios externos.

Para utilizar un Chromium ya instalado, establece `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` con la ruta de su ejecutable. El flujo de GitHub Actions ejecuta ambas suites en un entorno de pruebas.

## RPG 3.0

Los hábitos diarios pagan una bonificación por día cumplido, una sola vez por fecha: días 1–7, 0,5; 8–21, 1; 22–45, 1,5; 46–90, 2,5 monedas. La suma exacta es **166 monedas** en un ciclo perfecto de 90 días (3,5 + 14 + 36 + 112,5). Es una bonificación adicional a las monedas por tiempo validado y proyectos. Al completar el ciclo el hábito queda Forjado y deja de pagar, incluso si luego pierde su racha. Los hábitos antiguos ya forjados no reciben pagos retroactivos.

El XP se acredita con el tiempo validado por evidencia, conservando fracciones sin redondear cada minuto parcial. El nivel usa el umbral `round(300 × (nivel − 1)^1.5)`. El multiplicador ×2 se desbloquea en nivel 5 y el descanso con monedas reduce su espera de 10 a 8 minutos en nivel 10. Se requiere una moneda completa para comprar un descanso.

El inventario añade tickets de re-giro (3 monedas, nivel 3), condensadores (5 monedas, nivel 3) y escudos de racha (5 monedas, nivel 5). Los escudos protegen una racha existente si ayer no se cumplió el hábito, sin inventar un cumplimiento ni generar un pago. Los condensadores actualizan también el límite guardado de la tarea o subtarea, para que el descuento sobreviva a una pausa o recarga. La tienda anterior de permisos sigue disponible desde el inventario.

Desactivar el arranque automático deja pendiente una auditoría para la siguiente reconexión. El usuario distingue un fallo de disciplina de mantenimiento: solo al confirmar disciplina se vacía el saldo, se baja un nivel (mínimo 1) y se recibe 50% XP durante 48 horas. Cerrar o recargar el navegador, por sí solo, no prueba un fallo de disciplina.

## Packs de bienvenida

El botón **🎁** de la barra superior abre los bonos de bienvenida, con siete packs únicos: **5, 5, 6, 6, 7, 7 y 9 monedas** (45 en total). Los días 2 y 6 incluyen un ticket de re-giro; el día 1, un duplicador; el día 7, un escudo. Los ítems se agregan al inventario y pueden usarse sin alcanzar todavía el nivel de compra.

El programa empieza cuando el usuario abre por primera vez esta versión, incluso para cuentas existentes. El primer pack está disponible de inmediato para reclamarlo; los siguientes se desbloquean por fecha, en orden, con un máximo de un reclamo por día. Se usa el reloj de la aplicación. Los packs pendientes no vencen si se falta un día, pero no se pueden cobrar juntos al volver.

El saldo, el inventario y el recibo del reclamo se guardan juntos antes de mostrar el premio. El progreso de bienvenida está incluido en los respaldos de la bitácora. Esta es una aplicación personal con datos locales y sincronización por respaldo: no es un sistema de premios validado por un servidor.

## Tienda e inventario

La pestaña inferior **Tienda** reúne seis objetos y una sección **Inventario**. Los pases de scroll y juego cuestan 6 monedas; el social, 10. Todos duran 10 minutos y se acumulan al comprarlos, incluso sin sesión activa. En Inventario, **Usar** consume una unidad e inicia el tiempo libre sin volver a cobrar; se necesita sesión activa y no tener otro permiso en curso. Los tres detienen el sistema.

El **Duplicador ×2** reemplaza al condensador (5 monedas, nivel 3). Las unidades antiguas se convierten una por una. Al usarlo, duplica los pagos de trabajo acreditados durante 30 minutos (tiempo, finalización, hábitos y proyectos); no modifica tareas, XP ni packs. No consume otra unidad si hay uno activo.

## Locomotora durante el tiempo libre

Al usar una moneda de 3 minutos o un pase de scroll/juego, la ejecución se apaga temporalmente: locomotora y humo detenidos, sonido apagado y sin sumar tiempo de tareas o de pensando. El panel muestra el tiempo libre restante. La sesión conserva su fecha de fin y el cooldown vigente; al finalizar el permiso se retoma el estado de espera únicamente si la sesión sigue activa. Un permiso guardado se respeta después de recargar la aplicación.

## Moneda extra por completar trabajo con evidencia

Completar una tarea sin subtareas y con una nota o foto de evidencia otorga **1 moneda adicional**, independientemente de las monedas acumuladas por tiempo. Si tiene subtareas, cada subtarea efectivamente completada otorga **1 moneda**, validada con la evidencia de su tarea principal; en ese caso no se agrega otra moneda al cerrar la principal. Si se completan primero las subtareas y se guarda después la evidencia, se acreditan las pendientes al guardar o editar esa evidencia.

El bono aplica a tareas puntuales, tareas de proyectos y hábitos/rutinas. En hábitos y rutinas se registra una vez por tarea o subtarea y por fecha; en tareas puntuales y de proyectos, una sola vez por identificador aunque se cambien de fecha. Los permisos comprados no generan este bono. Desmarcar, volver a marcar, editar la evidencia o recargar no repite los pagos. Una tarea ya premiada como principal no vuelve a pagar al añadir subtareas; una premiada por subtareas no paga después como principal al borrarlas.

Los recibos se conservan en `coins.completionRewards`, junto con el saldo en los respaldos. No hay un barrido automático de registros antiguos: se comprueba el bono al completar trabajo, marcar subtareas o guardar/editar la evidencia. El XP y las reglas de monedas por tiempo conservan su cálculo anterior.


## Alarmas y galería

Los temporizadores se activan mediante **Bitácora · Alarmas 2.1**, con registros independientes en Android. En **Alarmas → Actualizar puente** instala una vez el APK nuevo y concede los permisos de alarmas exactas y notificaciones. No se reutiliza el paquete de la versión 1. La versión 2 programa sus propios avisos de Android; no espera una confirmación que Reloj no ofrece.

Al usar una moneda, activar un pase, iniciar una tarea o sesión en Android, Bitácora guarda una solicitud pendiente y abre el puente dentro del mismo toque, sin esperar al guardado asíncrono. Un registro síncrono recuperable protege la solicitud si Android cambia de aplicación antes de terminar el guardado. No hay un segundo botón «Activar» en el flujo normal; «Reintentar apertura» solo aparece si no llega la confirmación después de diez segundos. **No descuenta ni empieza a contar hasta recibir la confirmación de programación de Android.** El tiempo se referencia al inicio nativo real; esperar permisos no se acredita como trabajo ni consume el descanso. Solicitud, recibo y movimiento de monedas se guardan con protección contra reintentos: cerrar, recargar o repetir la confirmación no vuelve a cobrar.

El seguimiento usa la misma activación previa. Si llega la hora sin un gesto disponible, la solicitud queda pendiente y el siguiente toque abre el puente; no se inventa una ejecución con el navegador suspendido. Los seguimientos sin duración pueden confirmar un inicio sin alarma de finalización. El estado pendiente se conserva al recargar y se concilia si el puente devuelve a otra pestaña del mismo navegador.

**Añadir temporizador** permite crear tiempos auxiliares sin detener los ya activos ni gastar monedas. Cada temporizador tiene su propio identificador, registro, fecha de fin y cancelación. Si coinciden varios vencimientos, Android mantiene sus tarjetas individuales. Los cambios de reloj, volumen, permisos o una detención forzada del puente siguen sujetos a las reglas de Android; aceptar la programación no certifica el sonido físico.

El acceso a Google se comprueba al tocar la aplicación. Si está próximo a caducar, una sola autorización reúne Drive y Calendar para la misma cuenta; los tokens solo se comparten después de verificar el correo y los permisos concedidos. Se limitan reintentos, se respeta desconectar manualmente y no se cambian cuentas distintas en silencio. Abrir una aplicación nativa tiene prioridad sobre renovar Google, para no consumir dos aperturas en el mismo gesto. Google puede exigir confirmación o iniciar sesión; la web no puede eliminar ese requisito ni renovar desde procesos de fondo.

Calendar se conserva para horarios preparados con al menos 30 minutos de margen, con un aviso previo de 15 minutos y otro a la hora fijada. Los eventos confirmados permanecen al acercarse su hora. Las rutinas se preparan 30 días por adelantado y se renuevan al usar la app; el margen no garantiza sincronización ni sonido. Los tokens y solicitudes nativas pendientes son locales y no se exportan con los respaldos. La pantalla conserva controles breves dentro de **Alarmas**.

Galería muestra monedas recibidas junto a las tareas y subtareas, y una vista **Monedas** con ingresos, compras, descuentos y usos. Cada compra descuenta una vez; activar un ítem registra uso sin cobrar otra vez. El saldo previo se conserva como saldo inicial; no se reconstruyen importes históricos sin recibos. Los pagos por cada bloque acumulado de 30 minutos se atribuyen a la tarea cuya acreditación completa ese bloque. Los movimientos se conservan en los respaldos y se validan al importar.

Al tocar una evidencia, el visor permite **Editar / añadir información**. Conserva foto, fecha original y metadatos al modificar la nota; la edición no repite recompensas ya acreditadas.

## Archivo de enlaces en Galería

**Galería → Archivo** guarda enlaces de Google Drive con nombre obligatorio y fecha elegida por el usuario. La búsqueda por nombre ignora tildes y mayúsculas; el filtro de mes usa esa fecha. Las fichas se ordenan por fecha descendente y permiten editar nombre, fecha o enlace, quitar el registro local y abrir el original en Drive. Quitar un enlace no elimina el archivo de Google Drive.

Las fichas muestran una vista previa embebida con carga diferida; al tocar **Ver** se abre el visor dentro de la página. Al cerrar se descarga el iframe del visor. Se muestran inicialmente 12 fichas y se pueden cargar más, mientras la búsqueda recorre todos los registros. Los formatos compatibles, los permisos de Drive, la sesión de Google y la conectividad determinan si Google puede mostrar una vista previa; siempre hay un enlace **Abrir en Drive** como alternativa. Se usan visores de Google, sin copiar archivos, hacerlos públicos ni intentar extraerlos a un canvas entre dominios.

Acepta enlaces HTTPS de archivos y carpetas de `drive.google.com`, incluidos `file/d`, `open?id` y `uc?id`, y documentos de `docs.google.com`. Conserva `resourcekey` cuando es necesario para el acceso. Rechaza otros dominios, enlaces incompletos y protocolos de contenido activo. Los registros se guardan en `state.archiveLinks` y viajan en los respaldos y la sincronización existentes. Los respaldos anteriores sin Archivo siguen siendo válidos.


## Préstamos de monedas

En el regalo superior, **Bonificaciones → Préstamo** permite solicitar de 1 a 100 monedas enteras, sin requisitos de nivel ni relación con los packs de bienvenida. Solo se admite una deuda activa. Se recibe el capital completo y se devuelve el capital más un **interés único del 10%** (25 → 27,5; 100 → 110). La cotización muestra las cifras antes de aceptar. No hay vencimiento, cobro automático ni interés diario.

La liquidación es manual y requiere conservar al menos **1 moneda de reserva** después del pago. Tras pagar se puede pedir otro préstamo. Los duplicadores no multiplican los préstamos y los préstamos no generan XP. Tanto la entrega como el pago se registran en Galería → Monedas. El estado activo y los recibos pagados se conservan en `coins.loans` y en los respaldos, que validan capital, tasa, interés, total e identificadores.

Cada operación guarda saldo, deuda y movimiento juntos en una transacción local; se bloquean solicitudes simultáneas y se comprueba que otra pestaña no haya cambiado los datos. Si la escritura falla, el estado anterior permanece intacto. La sincronización conserva el manejo existente de conflictos entre dispositivos.


El duplicador de bienvenida se entrega el día 1 para nuevas semanas. Las semanas ya iniciadas con el calendario anterior conservan su duplicador del día 4, sin duplicar ni perder el premio. El precio actual del escudo es 5 monedas; conserva el requisito de nivel 5.

## Proyectos en las tareas del día

En **Hoy → Proyectos del día**, abre la barra desplegable (cerrada por defecto, con el contador de seleccionados) y marca uno, varios o pulsa **Seleccionar todos** para incorporar las tareas de tus proyectos activos, incluidos los vencidos que todavía no completaste. Puedes desmarcar cada proyecto de forma independiente sin eliminarlo ni perder sus tareas o progreso. Si una tarea de ese proyecto está en ejecución, primero debes pausarla o completarla. La selección se guarda por fecha y también se puede editar en Calendario (hoy o días pasados); las selecciones antiguas de un solo proyecto siguen siendo válidas.

## Modo de seguimiento diario

El habitáculo de Hoy incluye **Seguimiento de hoy**, debajo de la locomotora, con un interruptor propio. Al activarlo incluye las tareas principales de hoy (hábitos, rutinas, tareas puntuales y tareas de todos los proyectos seleccionados) y añade automáticamente las nuevas tareas de ese día. **Elegir tareas y añadir subtareas** permite excluir principales o incluir subtareas explícitamente. Los permisos comprados no entran como trabajo a cumplir. La lista es independiente de las tareas originales: excluir no borra la tarea.

Cada compromiso admite una hora de hoy y una duración opcional de 1 a 1440 minutos. En blanco significa ejecución sin límite, incluso si antes tenía un límite guardado. La propuesta de hora es aleatoria dentro de lo que queda del día (priorizando 06:00–22:30), editable antes de aceptar. Si faltan horarios se vuelve a preguntar al regresar a la app y cada cinco minutos de uso; **Decidir después** evita que el diálogo vuelva a abrirse cada segundo.

A los 30 minutos se pide confirmar la hora dentro de la app. Para horarios preparados con margen, Calendar entrega un aviso de 15 minutos y otro a la hora fijada. Los compromisos cercanos ofrecen un temporizador de Reloj; no se repiten preavisos cada pocos minutos. No se generan sonidos ni notificaciones locales del navegador.

Al llegar la hora, comienza cuando hay una sesión activa, no hay descanso pagado y no está corriendo otra tarea. Si coinciden varias, esperan en cola; las vencidas empiezan **al volver a ejecutar**, sin inventar tiempo trabajado durante la ausencia. Una pausa no provoca reinicios continuos; guardar una nueva hora permite programar otra ejecución. La duración finita pausa el trabajo al agotarse, sin marcar cumplimiento ni fabricar evidencia. Las reglas de evidencia y recompensas siguen iguales. Mientras el seguimiento está activo sustituye el auto-inicio antiguo por recordatorios para evitar dos planificadores compitiendo.

El cierre se hace a **medianoche local**, o al regresar si la aplicación estaba cerrada. Cada tarea principal con un compromiso seleccionado y con **hora guardada**, todavía sin completar, genera **5 monedas de penalización una sola vez por día**, aunque la ejecución no haya llegado a iniciarse; incluir padre y varias subtareas no multiplica la multa. Una subtarea elegida por separado puede cumplir su compromiso sin completar el padre no seleccionado. Las tareas sin hora guardada y las subtareas no elegidas no generan cargos. Marcar completado basta para evitar la penalización: no se exige evidencia. Excluir o quitar un compromiso antes de iniciarlo lo retira de la obligación; después de haberlo iniciado, desactivar el modo o excluirlo conserva el compromiso programado de ese día.

Saldo, recibo de cierre y descuento se guardan en el mismo estado persistido. Si el saldo no alcanza, queda `coins.followPenaltyDue`: se descuenta de posteriores créditos, incluidos premios y préstamos, y se anota por separado en Galería → Monedas. El saldo no se vuelve negativo ni el multiplicador aumenta las penalizaciones. La lista, sus horarios, avisos, recibos y deuda pendiente se incluyen y validan en los respaldos; los respaldos antiguos siguen siendo válidos.

## Autorización estable de Google Drive

El acceso a Drive usa el modelo de tokens de Google Identity Services: el permiso de acceso caduca y se vuelve a obtener desde **Conectar / Reconectar con Google** o al pulsar Subir/Restaurar si hace falta. La app ya no intenta abrir autorizaciones al tocar cualquier control, regresar del segundo plano ni mediante un temporizador. Solo hay una solicitud activa y las respuestas viejas no pueden alterar una conexión nueva. No se fuerza `prompt: consent` en cada intento.

Un token vigente se conserva durante su vida útil completa y se recupera al recargar. Caducar no borra la bitácora ni el correo recordado: la interfaz distingue **acceso caducado** de una desconexión explícita. `popup_closed` y ventanas bloqueadas ofrecen un mensaje en español y permiten reintentar, conservando el acceso anterior si aún sirve. Se admite una breve demora de cierre para móviles que entregan el token inmediatamente después de cerrar la ventana.

El token se guarda antes de consultar el correo; un fallo de esa consulta no invalida el permiso de Drive. Antes de reanudar una operación pendiente se comprueba la identidad o se descarta la referencia a la versión de otra cuenta, para no aplicar suposiciones de sincronización entre cuentas. Un error 401 invalida únicamente el token que hizo esa petición; 403 no se interpreta como cierre de sesión. No se reintentan escrituras automáticamente. Desconectar es local y no revoca todos los permisos de Google otorgados a la aplicación.

Si Android o un navegador integrado cierra la ventana sin devolver el resultado, abre el enlace de Bitácora directamente en Chrome y permite las ventanas emergentes para el sitio. No es necesario borrar datos, cookies ni restablecer la bitácora para reintentar. Las pruebas de OAuth usan respuestas simuladas; la autorización real se completa en el dispositivo del usuario.


El selector de seguimiento permanece abierto al marcar y desmarcar varias casillas, conserva el foco y la posición, y actualiza únicamente la lista elegida. Las filas que ya estaban en la lista conservan sus horarios todavía en edición. Los packs de bienvenida mantienen sus importes originales aunque haya un duplicador activo; el ×2 solo afecta pagos de trabajo (tiempo, finalización de tareas/subtareas, rachas y proyectos), no regalos ni préstamos.

La detección del puente usa también las pistas de plataforma y los recibos de activación del dispositivo. En navegadores que ocultan Android se puede seleccionar una sola vez **Alarmas → Usar alarmas de Android**. Una activación confirmada recuerda esa elección. Los tiempos cortos ya iniciados con la ruta antigua quedan en espera del puente al detectarse, conservan el tiempo restante y no se vuelven a cobrar. El botón del formulario de duración es **Confirmar y activar**; el listado no añade otro botón Activar para iniciar esos tiempos.

La evidencia y la marca de cumplimiento son acciones independientes. Cada tarea permite guardar y editar avances aunque esté pendiente; la galería y la vista de evidencia muestran su estado actual. Guardar una nota o foto no marca la tarea. Los bonos por tarea/subtarea, tiempo y hábito requieren evidencia válida y la correspondiente marca de cumplimiento, en cualquier orden, con los recibos existentes que evitan pagos duplicados. Desmarcar conserva la evidencia.

El puente Android 2.1 limpia cada día el historial de alarmas vencidas de días anteriores y conserva las futuras, incluso si cruzan medianoche. El mantenimiento es silencioso e inexacto, con recuperación al abrir o reiniciar el teléfono. La web limpia sus registros técnicos antiguos sin borrar monedas, evidencia ni recibos de pago. Esta versión requiere reemplazar el APK 2.0 por la nueva firma de distribución; desinstalar el puente cancela sus temporizadores pendientes, por lo que conviene dejar que terminen antes. La web y sus datos se conservan.

### Piedra del Estudio

Objeto gratuito (nivel 1) de Tienda → Inventario. Antes de usarlo exige un tema o video específico y una sesión activa con más de 30 minutos restantes, para poder cubrir el bloque dentro de su horario original. Android confirma primero su alarma de 30 minutos; recién entonces se consume la piedra y empieza la excepción. No se modifica la alarma ni la fecha de fin de la sesión principal.

La piedra **no apaga ni pausa el sistema**: habilita una excepción única de 30 minutos únicamente para ver o estudiar ese tema (sin habilitar scroll, TikTok ni ocio). El panel muestra un aviso destacado con el tiempo restante, sin botón de pausa ni de cierre anticipado para que el contador no pueda manipularse; si terminas antes, puedes seguir usando tus tareas, la ruleta y el resto de la app con normalidad mientras la piedra sigue corriendo. Al terminar los 30 minutos queda pendiente entregar una captura de pantalla PNG, JPG o WebP. El diálogo aparece al volver a la app y permite entregar, posponer sin cobrar o confirmar «No entregar captura». Una nota sola no sirve. Solo al entregar la imagen se guardan atómicamente una tarea completada con el tema, sus 30 minutos y su evidencia; recibe las recompensas normales de una tarea con evidencia, sin duplicarlas tras recargar.

Rechazar explícitamente la entrega cobra 5 monedas una sola vez y no crea tarea ni evidencia. Si no hay saldo suficiente, se registra el resto para descontarlo de monedas posteriores sin dejar un saldo negativo. No se permite otra piedra mientras haya un estudio activo o una captura pendiente. Tanto pendientes como resoluciones y recibos se conservan en los respaldos.
