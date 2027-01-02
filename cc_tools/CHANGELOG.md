# Changelog

## 1.0.74

- Conserva durante seis horas los descartes de preparación de Make por duración, incompatibilidad o archivo de modelo inválido, separados por cuenta, impresora y perfil. Continúa con otros candidatos sin registrar los descartes como impresiones ni repetir sus laminados. Al alcanzar cuatro preparaciones, mantiene la búsqueda pendiente y reprograma el horario sin consumirlo como una impresión fallida.
- Reintenta hasta tres veces las consultas de lectura ante errores de red, HTTP 429 y errores de servidor. Conserva los candidatos válidos de catálogos parciales y su página pendiente, y registra endpoint, estado HTTP, código, mensaje e identificador de petición sin incluir sesiones ni credenciales. Mejora también los diagnósticos de favoritos comunitarios y de envíos rechazados por la API.
- Reconsulta el mismo resultado de FlowSlicer cuando faltan campos de identidad y conserva los valores esperados y recibidos si existe una discrepancia real. Mantiene el bloqueo antes de imprimir y no repite solicitudes de laminado, impresiones ni valoraciones como consecuencia de esos reintentos.
- Permite revincular explícitamente una programación a una impresora actual cuando su referencia antigua ya no existe en la cuenta (#49). Conserva horarios, límites y el identificador de la programación; consulta de nuevo la compatibilidad y exige seleccionar los archivos de la nueva impresora antes de guardar. El botón de añadir ofrece reparar la programación huérfana en lugar de crear otra silenciosamente.
- Impide cambiar la identidad de la impresora de una programación con una impresión pendiente de verificar, tanto en la interfaz como al guardar la configuración. Mantiene el aviso de cero impresiones al día y no cambia ese límite automáticamente.

## 1.0.73

- Prioriza los candidatos aptos por grupos: autores con prioridad confirmada en WordPress, resto de autores favoritos y catálogo público cuando la tarea lo permite. Se aplica a descargas, me gusta, colecciones, comentarios y programación Make, con reparto entre autores dentro de cada grupo y conservando los límites diarios, la exclusión de diseños propios y las comprobaciones de acciones anteriores.
- Reparte los boosts exclusivamente entre autores favoritos mediante rondas: elige al autor con menos impulsos registrados y, en empate, atiende primero al grupo prioritario. Dentro del autor elige los diseños menos impulsados. Los contadores persistidos incluyen las ejecuciones manuales de CC Tools y conservan el reparto tras reiniciar.
- Resuelve por API los diseños prioritarios antes de elegir recomendaciones de otros autores para dar me gusta. Registra el origen del diseño en Logs y conserva los diagnósticos de los autores pendientes de reintento sin considerarlos agotados.
- Aísla las consultas de catálogos de autores en Make para que un error de un perfil no oculte los candidatos válidos de los demás. Limita la concurrencia de consultas y mantiene las protecciones de identidad, duración, valoraciones previas y envíos inciertos.
- Sincroniza el booleano de prioridad del directorio comunitario al actualizar y después con la cadencia diaria escalonada. Mantiene la compatibilidad con plugins WordPress anteriores que no proporcionan ese campo, sin atribuirles prioridad ni consultar continuamente.
- Añade un borde arcoíris y un distintivo de Patreon exclusivamente al avatar superior de la cuenta conectada con prioridad. Mantiene separado el LED de sesión, corrige el icono SVG de respaldo que podía aparecer bajo la foto y utiliza un contorno fijo con colores animados, sin máscaras giratorias. Respeta las animaciones reducidas.
- Añade el aviso informativo de Aguacatec Hero entre la introducción y la URL de Perfiles favoritos, con borde izquierdo arcoíris, fondo degradado y enlace de Patreon sin icono adicional. Incluye la frase «se priorizan en las tareas de CC Tools» y su traducción al inglés.
- Incorpora el plugin WordPress CC Tools 0.1.4: vinculación administrativa de miembros de Patreon, estado del tier, prioridad de Aguacatec Hero activo y opción especial Aguacatec, contadores y acciones con iconos. Corrige las sugerencias por alias y muestra el correo de Patreon solo en el selector administrativo. El directorio exporta únicamente la prioridad calculada, sin correos ni datos de membresía.

## 1.0.72

- Añade acceso mediante Ingress en un puerto interno exclusivo del Supervisor y conserva el puerto directo 8080 para la interfaz y la integración.
- Adapta recursos, llamadas API, capturas y navegación a la ruta de Ingress, sin reescribir los datos del historial ni las direcciones externas.
- Adapta el visor noVNC y su ruta WebSocket a ambos accesos, también al abrir otra pestaña y al reconectar. Comprueba los upgrades antes de cualquier petición HTTP y en ambos servidores.
- Compacta la tabla de Diseños con columnas de ancho controlado y textos algo más pequeños para que la columna Valoración no quede fuera del contenedor.

## 1.0.71

- Corrige la planificación diaria de Made to Shine: muestra la ejecución completada de hoy, excluye la próxima ejecución de mañana y aplica el acento rojo del evento. Las consultas de estado y los intentos incompletos no cuentan como ejecución completada.
- Compacta la tabla de Diseños: trunca los nombres largos de diseños y categorías con puntos suspensivos y conserva el texto completo al pasar el cursor. Reduce el ancho de la columna Categoría.
- La columna Valoración muestra únicamente una estrella con puntas redondeadas, sin la puntuación visible. Conserva la puntuación confirmada en el tooltip y la etiqueta accesible.

## 1.0.70

- Corrige la solicitud forzada de aceleración de FlowSlicer (#48): utiliza el modo normal (`isSpeedUp: false`) tanto al laminar como al enviar la impresión. Mantiene los ajustes de la pieza, la verificación del G-code y las protecciones contra envíos duplicados.
- Los reintentos del modo normal no heredan la espera de los rechazos del modo acelerado de versiones anteriores. Si el servidor rechaza también el modo normal, conserva los reintentos espaciados y su persistencia tras reiniciar.
- Elimina el mensaje «Estás ganando puntos extra gracias a la comunidad!» del popup de comunidad en español e inglés, conservando los avisos de error y sincronización pendiente.
- Mueve Seguimiento de perfiles debajo del apartado Creality Cloud en Ajustes > Sesión y elimina el texto CC Tools situado encima de Idioma.

## 1.0.69

- Elimina el mensaje «Seguimiento automático activado. Los perfiles se comprobarán en segundo plano.» del popup Únete a la comunidad y de Ajustes > Sesión > Seguimiento de perfiles, en ambos idiomas. Conserva los avisos de guardado y error.

## 1.0.68

- Incorpora seguimiento API-first de perfiles, desactivado por defecto y con autorización explícita para la cuenta conectada. Permite seguir a Aguacatec y, al compartir el perfil, a los miembros actuales y nuevos de la comunidad; comprueba las relaciones existentes, evita seguirse a sí mismo y revalida la cuenta antes de cada acción. Desactivar la opción no deja de seguir a nadie.
- Añade el control de seguimiento en Ajustes > Sesión y en el popup de comunidad, con preferencias coordinadas, recuperación tras reiniciar y reintentos en segundo plano. Simplifica el popup eliminando el botón Actualizar comunidad y actualiza sus textos.
- Homogeneiza la casilla de seguimiento con Inicio de sesión automático, amplía el espacio del estado de los perfiles favoritos y utiliza el enlace de Telegram en inglés cuando ese idioma está seleccionado. Retira el listado de candidatos del popup Made to Shine.
- Corrige #50: sincroniza el contador y la planificación de comentarios con el progreso diario confirmado por la API, también cuando se completó fuera de CC Tools. Combina los totales sin duplicarlos, conserva la distinción entre progreso ya completado y publicaciones nuevas, y vincula la consulta a la cuenta, fecha y zona horaria.
- Corrige #49: relaciona las impresoras mediante su identidad interna y sincroniza automáticamente el nombre visible del Banco de trabajo en tarjetas, selectores y programaciones, sin perder horarios, archivos ni rotaciones al renombrarlas. Las configuraciones antiguas ambiguas requieren volver a seleccionar la impresora.
- Distingue biblioteca G-code vacía, archivos incompatibles y errores de consulta. Registra los fallos del catálogo en Logs con la etapa y la respuesta API, y avisa cuando una programación tiene 0 impresiones al día sin modificar el valor.
- Mejora el diagnóstico de #48: identifica el rechazo de derechos de laminado 400006, conserva el código, mensaje e identificador de solicitud de Creality y el diseño afectado, sin dar por confirmado que se haya agotado la cuota ni que se haya enviado una impresión.
- Espacia los reintentos de ese rechazo a 1, 2, 4 y como máximo 6 horas por cuenta. Conserva el plazo tras reiniciar y pospone el intento programado sin consumirlo ni repetir avisos durante la espera. La biblioteca G-code y el seguimiento de trabajos ya aceptados conservan su funcionamiento.

- Corrige #44: conserva la respuesta autenticada del perfil durante toda la navegación y recuperación de la página, con un margen adicional de 45 segundos después de la carga. Las respuestas tempranas se procesan inmediatamente; una ausencia de respuesta sigue siendo inconclusa y no confirma ni cierra la sesión.
- Guarda los fallos de «Cerrar navegador» en Logs como «Sesión de Creality Cloud», con el diagnóstico técnico y los tiempos de la comprobación. La respuesta del servidor también incluye el diagnóstico disponible.

## 1.0.67

- Corrige la primera sincronización comunitaria: utiliza la próxima franja escalonada dentro de las siguientes 24 horas, sin saltarse un día. Al actualizar repara las fechas antiguas que podían retrasarla casi 48 horas y conserva la cadencia diaria después de las consultas manuales.
- Encola la indexación de los autores nuevos en cuanto llega el directorio, sin una segunda espera diaria. La cola procesa un autor cada vez y evita duplicados; conserva la revisión diaria de los autores conocidos y reintenta errores de API después de cinco minutos.
- Añade «Actualizar comunidad» en el popup para consultar el directorio sin salir ni volver a inscribirse. Actualiza los contadores, conserva los metadatos de indexación e inicia la consulta de los autores nuevos en segundo plano. Protege frente a pulsaciones repetidas y conserva los perfiles anteriores ante errores de red.
- Incluye los mensajes nuevos en español e inglés. No requiere actualizar el plugin WordPress.

## 1.0.66

- Corrige el seguimiento de FlowSlicer cuando Creality acepta el envío pero la consulta posterior agota su tiempo: conserva el trabajo como aceptado con confirmación pendiente, reintenta solo las consultas y recupera el registro exacto sin repetir el envío ni el laminado.
- El monitor recupera automáticamente las tareas aceptadas guardadas antes de reiniciar, también las creadas en 1.0.65 que no llegaron a registrar pendingVerification. Conserva perfil, bandeja, valoración y referencia de recompensa; no utiliza una tarea distinta ni libera un envío sin confirmar.
- Mantiene bloqueada la programación mientras se confirma el trabajo y distingue el envío aceptado en Mis impresoras y en los logs, en español e inglés.
- Tras recuperar el seguimiento verifica la finalización y los puntos por API y publica la valoración configurada solo para la impresión exacta completada correctamente. Los fallos temporales al consultar la valoración mantienen el seguimiento para reintentarlo; una publicación con resultado incierto conserva la protección contra duplicados.

## 1.0.65

- Incorpora impresión API-first desde perfiles compatibles de autores favoritos mediante FlowSlicer, tanto en Mis impresoras como en Programar impresiones. Permite alternar Biblioteca/Favoritos y seleccionar modelos en un catálogo con imagen, autor, duración, ordenación y paginación. Esta primera implementación admite Ender-3 V3 (F001), boquilla de 0,4 mm y PLA; conserva los ajustes de proceso del autor al adaptar la bandeja.
- Añade Programación Make: utiliza primero diseños de autores favoritos y después el catálogo general, excluye diseños propios y previamente valorados, alterna autores y duraciones y admite bandejas de más de 15 y menos de 90 minutos. Las nuevas programaciones parten de 10 impresiones diarias y permiten ajustar horario e intervalo. Comprueba de nuevo la duración tras laminar y publica una valoración de cinco estrellas solo después de confirmar la finalización del trabajo correspondiente.
- Mejora la recuperación de envíos, el tiempo restante, la verificación de impresiones y la resolución manual de seguimientos huérfanos. Protege los intentos antes de enviar y evita repetir impresiones o valoraciones cuyo resultado no esté confirmado.
- Registra las valoraciones Make en Diseños y clasifica sus puntos como Valoración. Unifica Qualified Model Points Reward bajo Modelos cualificados y actualiza los puntos acreditados mediante el historial de la API.
- Incorpora Comunidad voluntaria: corazón blanco sobre degradado ámbar, popup de participación con confeti y tarjeta agregada de favoritos. El alta utiliza la cuenta de Creality verificada, activa la prioridad de favoritos y sincroniza el directorio diariamente de forma escalonada. Desmarcar la prioridad y aceptar el aviso da de baja inmediatamente sin guardar la programación; conserva los cambios pendientes del formulario. El contador y la última incorporación incluyen el perfil propio solo para estadísticas.
- Incluye el plugin WordPress CC Tools para gestionar el directorio comunitario, altas, bajas, bloqueos y caducidad de 30 días. No crea cuentas WordPress ni recibe la sesión de Creality. La primera inscripción confía en la identidad comunicada por el cliente; no implementa verificación independiente de propiedad frente a clientes modificados.
- Añade español/inglés con detección del primer idioma del navegador: español para es/gl/eu/ca y valenciano, incluidas variantes regionales, e inglés para el resto. Ajustes > Sesión > Idioma permite elegir Automático, Español o English, con guardado inmediato. Adapta textos, fechas, números y mensajes conocidos sin cambiar nombres de diseños, autores, ficheros ni respuestas técnicas originales.
- Amplía las traducciones de logs, también del historial y los TXT descargados. Prioriza las plantillas específicas y traduce mensajes compuestos de impresión y valoración sin modificar los registros guardados.
- Corrige el rechazo de modelos 3MF con archivos internos legítimos superiores a 64 MiB: permite hasta 128 MiB por entrada de modelo, conserva 64 MiB para parámetros, 256 MiB totales y 40 MiB comprimidos, y mantiene comprobaciones de integridad, rutas y geometría. El diagnóstico identifica diseño, perfil, bandeja, entrada interna, tamaños y motivo. Make omite un modelo rechazado antes de cualquier envío y conserva el diagnóstico; los fallos comunes de parámetros y los envíos inciertos detienen la ejecución.
- Conserva las programaciones existentes, la biblioteca, la sesión y el historial. Comunidad y las programaciones Make nuevas requieren activación explícita.

## 1.0.64

- Retira la opción de notificación exclusiva de premios de Made to Shine y su envío independiente por Telegram. Los premios siguen apareciendo en los registros.
- Elimina el botón «Configurar Made to Shine» de Ajustes > Notificaciones. La configuración permanece accesible desde la tarjeta.
- Conserva las notificaciones configurables de ejecución y error y elimina la preferencia obsoleta al cargar la configuración.


## 1.0.63

- Incorpora Made to Shine para los votos diarios a creadores y diseños del evento Creality Cloud Awards 2026, con candidatos al azar y respeto de los votos ya emitidos.
- Programa la tarea por API y utiliza automáticamente hasta dos boletos diarios. Conserva los intentos antes de enviarlos y contrasta sus resultados para evitar duplicados ante una respuesta perdida.
- Añade la tarjeta en primera posición con icono ranking-star, degradado rojo, contador de sorteos 0/2 y nieve decorativa que respeta la preferencia de reducir movimiento. El aviso de fin del evento usa el mismo rojo de la tarjeta.
- Simplifica la configuración a horario y selección de creadores/diseños, con inicio predeterminado a las 08:00 y ocultación automática el 8 de enero. El módulo se incorpora desactivado y conserva los datos y horarios personalizados de las instalaciones existentes.
- Incorpora registros de ejecución y notificaciones configurables por Telegram para el resultado de la tarea, sus errores y los premios del sorteo.

## 1.0.62

- Distingue las paradas y eliminaciones manuales de seguimiento como «Cancelada manualmente». Migra los registros históricos identificables, los excluye de la tasa de errores y evita emitir eventos de fallo en Home Assistant por estas acciones voluntarias.
- Contrasta las impresiones con estado finalizado y printErr=1 con la telemetría del mismo trabajo y dispositivo, incluyendo sus fechas. Solo reconcilia el indicador de cancelación cuando la evidencia confirma el fin; conserva los errores originales y no oculta errores de hardware ni cancelaciones reales.
- Comprueba la recompensa por separado, incluso cuando la finalización sigue siendo contradictoria. Los boletos o una finalización no implican puntos acreditados.
- Los cierres de impresión incluyen canal de ejecución y diagnóstico técnico con estado, código de error, fechas y evidencia de finalización. Corrige el mensaje «terminó en finalizada» registrado como fallo sin explicación.

## 1.0.61

- Conserva el diagnóstico depurado de los rechazos al publicar comentarios por API, incluido código, mensaje del servidor, endpoint e identificador de petición.
- Detalla el incentivo antes y después, los movimientos de recompensa y la disponibilidad del historial en las verificaciones de comentarios. Distingue la ausencia de recompensa observable de una consulta incompleta, manteniendo los puntos sin verificar hasta disponer de evidencia.
- Comprueba que los diagnósticos excluyen el contenido de los comentarios y los datos privados de la petición.

## 1.0.60

- Permite abrir una programación existente desde el selector de impresoras y conserva los G-code seleccionados al actualizar la lista.
- Busca los G-code compatibles por API usando el identificador de la impresora. Recupera el identificador en perfiles antiguos cuando la impresora se puede identificar de forma inequívoca.

## 1.0.59

- Recupera la sesión API antes de ejecutar tareas manuales o programadas y antes de verificar impresiones pendientes cuando faltan credenciales en memoria. Comprueba la cuenta configurada y vuelve a comprobar las credenciales si la lectura inicial de puntos invalida el token.
- Permite recuperar la cuenta al arrancar después de un acceso automático correcto, sin esperar al intervalo de reintento. Los intentos fallidos conservan el límite de reintentos y se respeta el interruptor de inicio automático.
- Una comprobación inconclusa impide ejecutar acciones en el navegador sin declarar cerrada la sesión. Las tareas programadas conservan su posición y registran el motivo antes de reintentarse; la preparación de la sesión queda dentro del límite de ejecución y no inicia la acción si se cancela.
- Conserva LOGIN_REQUIRED si un clic termina en la página de acceso. Un me gusta sin petición aceptada ni recompensa confirmada se registra como no verificado, no como una acción realizada sin puntos. El check-in identifica correctamente el respaldo Playwright y su motivo API.
- Acepta redirecciones entre rutas de idiomas conocidos del mismo sitio oficial, manteniendo el diseño o categoría, origen y parámetros solicitados. Corrige el falso NAVIGATION_TARGET_MISMATCH al pasar de /es/model-detail a /model-detail.

## 1.0.58

- Conserva los metadatos completos y verificados del cliente al recordar y recuperar la cuenta: zona horaria, marca, canal, sistema operativo, versión, plataforma, idioma e identificador del cliente. Corrige el Invalid Parameter reproducido en boosts y validación de comentarios con las cabeceras incompletas del inicio automático.
- Completa las cuentas guardadas por versiones anteriores y actualiza su archivo privado tras verificar el usuario. Reutiliza únicamente los metadatos de esa cuenta; instala el token API nuevo obtenido mediante OAuth y no persiste ese token temporal ni contraseñas, cookies o cabeceras de autenticación antiguas como metadatos.
- Mantiene los metadatos al cerrar el navegador y recalcula el desfase horario al recuperar la sesión, respetando la zona configurada y el horario de verano. Las sesiones capturadas parcialmente también completan los campos requeridos antes de las peticiones API.
- Verifica la conservación de cabeceras a través de OAuth y de las consultas posteriores de boosts, validación de comentarios y check-in. Comprobados en el servicio real el saldo de boosts, la validación de texto y el estado/historial del check-in usando cabeceras reconstruidas, sin aplicar boosts, publicar comentarios ni repetir el check-in.

## 1.0.57

- El check-in usa el servidor web de Creality Cloud observado en la captura real, manteniendo el cuerpo JSON vacío y las cabeceras de sesión. El resto de acciones conserva su servidor API.
- Confirma el check-in con el estado posterior o un registro del día actual en el historial, respetando la zona horaria. Tolera actualizaciones retrasadas mediante lecturas limitadas; no interpreta el hasDid del envío como resultado final ni repite una acción enviada.
- Distingue el rechazo explícito del check-in de un resultado incierto e identifica el servidor consultado en los diagnósticos, sin incluir credenciales.
- Colecciones y boosts resuelven por API el identificador real de diseños antiguos a partir del historial de descargas. Guardan el ID verificado sin modificar el UUID local ni las acciones realizadas; nunca envían el alias como ID del modelo.
- Omite candidatos sin identidad verificable y continúa con otros. Comprueba coincidencias, autor e identidad del detalle, y conserva un diagnóstico cuando no se puede resolver ningún candidato.

## 1.0.56

- Conserva en los diagnósticos API el endpoint, método, código HTTP, código interno, mensaje depurado del servidor e identificador de respuesta. Distingue timeouts y respuestas no JSON sin volcar cuerpos completos, cabeceras, credenciales ni contenido privado de los comentarios.
- Los fallos de colección identifican el diseño y si falló la consulta de cuenta, del modelo, de recompensa o el envío del guardado. Un fallo al consultar el modelo ya no se presenta como un guardado fallido sin diseño conocido.
- El boost conserva el paso API que motivó el respaldo Playwright: disponibilidad, consulta del modelo, permiso o validación. Si después falla el navegador, el log incluye ambas causas y el canal de respaldo.
- El check-in registra las respuestas anterior, de envío y posterior, con su estado confirmado. Un resultado incierto incorpora estos detalles sin repetir el check-in por el navegador; si ya estaba hecho, registra que no se intentó otra acción.
- Los envíos de impresión aceptados se presentan como «Envío aceptado» y «Esperando confirmación de la impresora» hasta que la telemetría confirme el trabajo actual. No genera un diagnóstico de discrepancia por el desfase normal durante los primeros dos minutos.
- Si la confirmación tarda más, el aviso indica «Confirmación pendiente» sin afirmar que la impresora ha arrancado ni reenviar la impresión. Mantiene la protección frente a datos contradictorios y trabajos desconectados.

## 1.0.55

- Resuelve impresiones cuyo registro de Creality Cloud permanece en «Imprimiendo» aunque la telemetría confirme su finalización. Solo utiliza un estado terminal del mismo dispositivo y printId, con fecha posterior al inicio y a la identificación del trabajo.
- Aplica la misma reconciliación al monitor, a «Mis impresoras» y a la recuperación de envíos. Conserva el estado original del registro y la evidencia de telemetría en el diagnóstico, sin inventar una fecha de fin en la respuesta original.
- La finalización por telemetría no acredita puntos por sí sola: el monitor verifica la recompensa por separado y actualiza el resultado del registro inicial.
- Al finalizar el seguimiento, libera también el envío guardado de ese printId para que las siguientes impresiones no recuperen indefinidamente el mismo trabajo.
- «Eliminar proceso» comprueba la finalización antes de liberar el seguimiento y su envío guardado. No elimina trabajos cuya finalización no se haya podido confirmar ni envíos de otra impresión, y no envía órdenes de parada a la impresora.
- Añade regresiones del caso de telemetría finalizada con registro activo, del monitor con verificación de puntos, del siguiente envío y de la protección de trabajos activos y datos antiguos o ajenos.

## 1.0.54

- «Mis impresoras» consulta por API el registro exacto de una impresión confirmada aunque los datos generales del dispositivo todavía indiquen que está inactivo. Muestra impresión o pausa según ese registro y mantiene «Desconectada» cuando el dispositivo está desconectado.
- Si la consulta falla, la identidad no coincide o los datos no permiten confirmar el estado, muestra «Estado sin confirmar». No habilita otro envío por tratar un estado desconocido como inactivo.
- No reutiliza el porcentaje, el tiempo restante ni los errores de una impresión anterior. Cuando esos datos todavía no se pueden asociar al trabajo actual, los muestra como pendientes de confirmar. Los controles que dependen de la telemetría permanecen deshabilitados si la identidad no está confirmada.
- Registra las discrepancias con los estados, identificadores y fechas de ambas fuentes en «Estado de impresoras», sin repetir la misma incidencia en cada actualización ni contarla como una impresión ejecutada o fallida.
- Guarda el dispositivo de las impresiones confirmadas y admite los seguimientos anteriores por perfil o nombre único, evitando asignarlos a otra impresora.
- Amplía los diagnósticos de envíos inciertos: muestra por qué se descarta cada registro candidato y conserva esa información también al utilizar «Resolver envío pendiente», sin incluir respuestas completas ni credenciales.

## 1.0.53

- Recupera por API los envíos de impresión sin confirmar cuando identifica un único registro del mismo dispositivo, G-code y momento del intento. Retoma el seguimiento y la verificación de puntos sin volver a enviar la impresión.
- Muestra los envíos inciertos en «Mis impresoras» y habilita «Resolver envío pendiente». Permite recuperar el seguimiento o liberar explícitamente el intento tras comprobar por API que la impresora está conectada e inactiva. Conserva el bloqueo ante actividad, desconexión, datos ambiguos o errores de consulta.
- Protege las operaciones simultáneas sobre una impresora, actualiza los intentos de forma atómica y distingue los rechazos explícitos de las respuestas de envío inciertas. Añade el motivo y la fase de recuperación al diagnóstico técnico.
- Resuelve por API los diseños favoritos pendientes consultando sus autores verificados, también cuando no aparecen entre las recomendaciones recientes. Mantiene la prioridad de favoritos y el filtro de categorías sin descargar modelos ajenos a la selección.
- Acepta los cambios de idioma de las URL del catálogo en el respaldo Playwright cuando siguen apuntando a la misma categoría y registra las URL solicitada y final si la navegación falla.
- Actualiza el indicador de puntos del registro inicial de una impresión cuando su verificación posterior confirma el resultado, también en los logs ya guardados, sin duplicar impresiones en los contadores.
- Corrige la posición y los colores de las casillas de notificación de «Dar me gusta» y «Añadir a la colección».

## 1.0.52

- Distingue la publicación confirmada de un comentario y la acreditación de su recompensa. Los indicadores reconocen también publicaciones guardadas en los logs anteriores.
- Guarda las verificaciones pendientes y las revisa por API cada dos minutos durante un período de treinta minutos, retomándolas tras reiniciar. Contrasta el incentivo con el historial de puntos sin atribuir un movimiento diario a un comentario concreto sin evidencia.
- Recupera publicaciones tras un timeout consultando autor, diseño, contenido, imagen y hora del intento. Evita reenviar comentarios con un resultado incierto y bloquea otra publicación del mismo tipo mientras se comprueba la anterior.
- Añade diagnósticos de los rechazos de validación y del motivo de recurrir al respaldo Playwright, sin volcar contenido ni credenciales en el diagnóstico de moderación.
- Agrupa «Got the support» como «Impulsos recibidos», también en los movimientos guardados.
- Validación local: 422 pruebas superadas, incluidas regresiones de publicación, timeout, verificación posterior, reinicio y deduplicación.

## 1.0.51

- Actualiza por API el saldo y los movimientos recientes de puntos al iniciar y terminar cada tarea, también cuando falla, se omite o termina con una excepción. Incluye los canjes programados y la finalización real de las impresiones.
- El contador diario de impresiones acreditadas usa las recompensas «Finish a Print» del historial de Creality Cloud. La interfaz y Home Assistant reflejan ese dato aunque haya fallado el seguimiento local de una impresión.
- Conserva los identificadores de los movimientos para evitar duplicados y distinguir recompensas recibidas en el mismo segundo. Respeta la fecha y la zona horaria configuradas.
- Las consultas automáticas de puntos tienen un tiempo máximo de espera, conservan los últimos datos si no hay respuesta y no abren el navegador como respaldo. Si todavía no hay un historial API del día, el contador utiliza los registros locales disponibles.
- Añade pruebas de sincronización, recompensas, deduplicación y coherencia con Home Assistant. Batería completa: 403 pruebas superadas.

## 1.0.50

- Corrige el descubrimiento de diseños al seleccionar categorías como «Impresoras 3D»: obtiene la jerarquía del catálogo por API y filtra por identificadores de categoría y descendientes, sin comparar el nombre de una subcategoría con el de su categoría principal.
- Evita descartar candidatos válidos por diferencias de idioma o etiquetas y mantiene el filtro seleccionado cuando recurre al respaldo.
- El navegador abre directamente la ruta de la categoría, sin depender de un clic en su texto traducido, y rechaza redirecciones a otra categoría.
- Añade pruebas de filtrado API por subcategoría y navegación de respaldo con título en otro idioma. Batería completa: 382 pruebas superadas.

## 1.0.49

- Adopta API-first para las tareas y consultas de Creality Cloud; mantiene el navegador como respaldo cuando corresponde y para accesos o verificaciones interactivas.
- Añade «Añadir a la colección» con ejecución manual y programación, prioridad de autores favoritos, columna/filtro de colección y notificaciones independientes. Registra diseños ya guardados fuera de CC Tools y continúa con otro.
- Recupera la sesión mediante OAuth por API utilizando la cuenta recordada cuando está habilitado el inicio automático, con comprobación posterior de identidad y respaldo del navegador.
- Consulta por API perfil, puntos, historial, pedidos, catálogo, favoritos, impresoras, biblioteca G-code y progreso de recompensas.
- Ejecuta por API check-in, descargas, me gusta, comentarios con imagen, boost/lotería, envío y seguimiento de impresiones, pausa/reanudación/detención y canje de objetivos compatibles.
- Registra por separado el canal de ejecución, la acción realizada y la recompensa confirmada. Conserva los premios de lotería, incluidos puntos y almacenamiento.
- Evita repetir automáticamente publicaciones, impresiones o canjes de resultado incierto. Los intentos de impresión y canje se conservan en `/data` para su revisión.
- Conserva el identificador, puerto, configuración y datos de la instalación estable. La actualización procede de la copia experimental probada por el mantenedor; las pruebas automatizadas de canje no consumen puntos reales.

## 1.0.48

- Ejecuta Chromium como proceso visible independiente y conecta Playwright mediante CDP, conservando el perfil persistente entre tareas y accesos manuales.
- Cierra de forma coordinada Chromium antes de reutilizar el perfil y evita bloqueos provocados por procesos o cierres solapados.
- Rechaza automáticamente las cookies opcionales desde el control oficial de Creality Cloud sin alterar las cookies necesarias ni las verificaciones de seguridad.
- Mantiene la espera pasiva, la revalidación periódica y la intervención manual para verificaciones de Cloudflare incorporadas en 1.0.47.

## 1.0.47

- Distingue correctamente una verificación de Cloudflare de un límite de peticiones cuando Creality Cloud responde con HTTP 429 y `cf-mitigated: challenge`.
- Espera hasta 60 segundos en la misma pestaña y sesión para que una verificación pasiva pueda completarse, conserva las cookies y reintenta una vez la página original.
- Revalida cada cinco minutos la URL afectada y reanuda automáticamente las tareas cuando la verificación queda resuelta.
- Conserva pendiente la tarea programada durante la verificación y solicita abrir el navegador remoto si Cloudflare requiere interacción manual.

## 1.0.46

- Reconoce la estructura HTML actual y la anterior de los perfiles favoritos de Creality Cloud.
- Valida que el identificador mostrado corresponda al perfil solicitado antes de guardarlo.
- Evita confundir el avatar del usuario conectado con el avatar del perfil y admite perfiles sin imagen.
- Mantiene la comprobación que impide añadir perfiles sin diseños publicados.

## 1.0.45

- Detecta las verificaciones de Cloudflare en llamadas API mediante la cabecera oficial `cf-mitigated`, incluso cuando la respuesta utiliza HTTP 200.
- Conserva en el diagnóstico el proveedor de seguridad, `cf-ray`, el tipo de contenido y una muestra segura de las respuestas interceptadas.
- Evita confundir una respuesta de Cloudflare con una sesión cerrada o con el rechazo funcional de una acción.
- Recomprueba cada cinco minutos las pausas por verificación de seguridad y reanuda las automatizaciones cuando el perfil persistente vuelve a estar disponible.

## 1.0.44

- Limita los candidatos para boost a modelos realmente descargados, laminados o impresos, excluyendo los diseños que solo proceden del índice de autores favoritos.
- Mantiene la preferencia por autores favoritos únicamente dentro de los modelos descargados aptos y rota los candidatos sin repetir los tres intentos anteriores.
- Intenta restablecer inmediatamente cada nueva caducidad de sesión antes de enviar una alerta y evita que un intento reciente bloquee la recuperación de una incidencia nueva.
- Informa del motivo real cuando el inicio de sesión automático no puede recuperar la cuenta recordada.

## 1.0.43

- Recupera automáticamente una sesión cerrada seleccionando la cuenta recordada mediante el flujo OAuth nativo de Creality Cloud.
- Prioriza la cuenta cuyo usuario coincide con el perfil configurado y evita iniciar sesión con otra cuenta recordada.
- Verifica el perfil después del acceso y mantiene las automatizaciones pausadas cuando el token ha caducado o se necesita intervención manual.
- Aclara en Ajustes que el inicio automático utiliza la cuenta recordada por el navegador y no almacena contraseñas nuevas.

## 1.0.42

- Muestra sin decimales todos los importes del popup de historial de puntos.
- Mantiene intactos los valores originales para los cálculos internos.

## 1.0.41

- Añade una papelera roja para retirar del seguimiento los pedidos disponibles o cancelados.
- Conserva ocultos esos pedidos mientras no cambie su estado, sin eliminarlos de Creality Cloud.
- Actualiza el enlace de la guía para conectar OctoPrint con Creality Cloud.

## 1.0.40

- Evita contabilizar dos veces un mismo movimiento cuando Creality Cloud repite la operación con texto adicional de la página.
- Deduplica correctamente check-ins, descargas, impresiones, comentarios y me gusta por su identidad normalizada.
- Mantiene separadas las recompensas legítimas `Consecutive Check-in` y `Member Double Check-in` aunque compartan fecha, hora e importe.
- Limpia automáticamente los duplicados históricos almacenados durante la siguiente actualización de puntos.

## 1.0.39

- Corrige la regresión de la versión 1.0.38 que podía bloquear todas las tareas si el Banco de trabajo no solicitaba automáticamente el perfil del usuario.
- Permite continuar una tarea cuando la comprobación de sesión es inconclusa, sin marcar por ello la sesión como restablecida.
- Mantiene la detección explícita de sesiones cerradas, tokens inválidos y verificaciones de seguridad.
- Evita clasificar por sí sola una comprobación de sesión inconclusa como una caída general de Creality Cloud.
- Aplaza las tareas programadas mientras el navegador remoto está abierto, en lugar de cerrar la sesión interactiva del usuario.

## 1.0.38

- Solo reanuda las automatizaciones cuando Creality Cloud confirma positivamente el perfil autenticado.
- Mantiene las tareas pausadas cuando la comprobación de sesión no devuelve una respuesta concluyente.
- Detecta el acceso cerrado aunque el primer control de inicio de sesión encontrado esté oculto.
- Evita que el check-in muestre un estado desconocido cuando realmente se ha cerrado la sesión.

## 1.0.37

- Limita a diez el número máximo de diseños que se pueden descubrir cada día.
- Aplica el mismo límite en la interfaz, la planificación, la ejecución y la validación del servidor.
- Ajusta automáticamente a diez las configuraciones anteriores que tuvieran un valor superior.

## 1.0.36

- Reconoce el botón "Impulsar de nuevo" de Creality Cloud en diseños que ya habían recibido un boost.
- Evita descartar modelos válidos y devolver `BOOST_TARGET_NOT_FOUND` cuando todavía quedan boosts disponibles.

## 1.0.35

- Mantiene el límite de un boost diario únicamente para las ejecuciones programadas.
- Permite aplicar manualmente varios boosts el mismo día mientras queden boletos disponibles.
- Comprueba el límite automático antes de abrir Chromium y evita búsquedas innecesarias de modelos.
- Limita cada búsqueda a tres candidatos rotativos y registra los modelos revisados y sus rechazos cuando no se puede aplicar el boost.

## 1.0.34

- Sustituye el enlace "Ver histórico" del seguimiento de pedidos por un botón con icono.
- Añade un botón para consultar manualmente los pedidos sin esperar a la actualización automática de 24 horas.
- Muestra el estado de la consulta manual y conserva los pedidos conocidos cuando Creality Cloud no responde.

## 1.0.33

- Unifica el valor "Puntos obtenidos hoy" de Home Assistant con el badge de CC Tools.
- Suma únicamente los movimientos positivos del día y evita que los gastos reduzcan los puntos obtenidos.

## 1.0.32

- Añade la opción "Inicio de sesión automático" en Ajustes > Sesión > Creality Cloud.
- Recupera una sesión cerrada usando exclusivamente los datos que ya recuerda el perfil persistente del navegador.
- Mantiene las automatizaciones pausadas cuando Creality Cloud exige completar el acceso manualmente.
- Limita los intentos automáticos fallidos a uno cada 30 minutos para evitar bucles.
- Mueve el indicador LED de sesión un píxel hacia arriba y hacia la derecha.

## 1.0.31

- Comprueba y sincroniza la sesión de Creality Cloud antes de ejecutar cada tarea.
- Detecta automáticamente una sesión restablecida y reanuda las automatizaciones sin exigir cerrar manualmente el navegador.
- Ajusta la posición del indicador LED para integrarlo mejor sobre el avatar.
- Aclara la opción de notificación cuando un cupón pasa a estar disponible.

## 1.0.30

- Mejora el indicador de sesión del avatar con un efecto luminoso de tipo LED.
- Sitúa el indicador sobre el contenedor del avatar para evitar que el borde o el resplandor queden recortados.

## 1.0.29

- Muestra sobre el avatar un indicador verde o rojo según el último estado confirmado de la sesión de Creality Cloud.
- Reconoce la redirección al centro de cuentas de Creality como una sesión cerrada.
- Evita que los diagnósticos secundarios de descarga oculten una pérdida de sesión.
- Expone el estado de sesión a la integración de Home Assistant.

## 1.0.28

- Detecta con mayor fiabilidad una sesión de Creality Cloud caducada y pausa las automatizaciones hasta completar un nuevo inicio de sesión.
- Envía un único aviso de sesión cerrada y reanuda la actividad después de confirmar el acceso.
- Refuerza el canje programado validando región, producto, precio, cantidad y número de pedido antes de registrar el éxito.
- Evita repetir automáticamente un canje cuyo resultado no se pueda confirmar.
- Actualiza los avatares de los perfiles favoritos e impide añadir perfiles sin diseños publicados.
- Añade paginación y descarga de registros, y clasifica la última ejecución como puntual, retrasada o fallida.
- Amplía el diagnóstico del navegador, del planificador y del estado de las impresoras.

## 1.0.27

- Expone a Home Assistant la planificación pendiente y su revisión estable.
- Añade el estado detallado de la ejecución activa y la detección `stale` del planificador.
- Proporciona la información necesaria para el reinicio automático seguro de la integración.

## 1.0.26

- Limita los comentarios a diseños cuya descarga haya sido verificada.
- Excluye modelos meramente indexados desde favoritos o descubiertos en el catálogo.
- Omite la tarea sin publicar comentarios cuando no quedan descargas válidas.

## 1.0.25

- Evita que una tarea correcta sin incidencia se interprete como un error vacío.
- Impide las pausas falsas de 60 minutos por una supuesta caída de Creality Cloud.
- Mantiene la detección de errores vacíos reales cuando se reciben de forma explícita.

## 1.0.24

- Registra en Logs el motivo técnico de cada pausa temporal por indisponibilidad de Creality Cloud.
- Incluye código original, URL, HTTP, fallos consecutivos y fecha del próximo intento.
- Evita que estos registros técnicos consuman posiciones de la planificación diaria.

## 1.0.23

- Impide que la consulta auxiliar de boosts deje bloqueado el planificador indefinidamente.
- Aplica watchdog a las consultas de boosts, pedidos y canjes.
- Detecta y libera automáticamente ejecuciones antiguas cuyo tiempo máximo ya ha vencido.

## 1.0.22

- Evita que respuestas vacías oculten el error real de una descarga con `Cannot read properties of null`.
- Conserva y reprograma las descargas cuando Creality Cloud devuelve una página incompleta.
- Amplía los datos técnicos con la fase y la pila necesarias para diagnosticar futuros cambios de la web.

## 1.0.21

- Trata los timeouts de navegación y los estados HTTP 502, 503 y 504 como indisponibilidades temporales de Creality Cloud.
- Conserva los turnos pendientes y aplica reintentos progresivos sin generar alertas por cada tarea.
- Envía un único aviso al confirmar la incidencia y otro cuando las automatizaciones se recuperan.

## 1.0.20

- Reintenta la comprobación inicial de sesión cuando Creality Cloud tarda en responder.
- Evita registrar y notificar como descarga fallida una indisponibilidad puntual de la portada.
- Conserva el turno planificado y lo desplaza diez minutos cuando la comprobación no puede completarse.

## 1.0.19

- Trata los timeouts recuperables del planificador como reintentos aplazados y conserva su diagnóstico en Logs.
- Evita que esos bloqueos transitorios consuman una posición del plan diario de impresiones.
- Suprime las alertas de Telegram para timeouts que se reprograman automáticamente.

## 1.0.18

- Cierra automáticamente el recordatorio de reposición del check-in después de marcar que no vuelva a mostrarse durante el ciclo.
- Reintenta el descubrimiento de impresoras cuando el Banco de trabajo carga lentamente o desde caché.
- Evita que los registros de seguimiento y verificación consuman posiciones adicionales del plan diario de impresiones.
- Mantiene la plantilla actualizada de Telegram para pedidos disponibles.

## 1.0.17

- Comprueba la sesión de Creality Cloud antes de iniciar cada automatización y avisa cuando haya caducado.
- Finaliza las tareas bloqueadas tras ocho minutos, libera Chromium y reprograma el mismo turno automáticamente.
- Permite que el botón de inicio de sesión cancele una automatización que esté reteniendo el navegador.
- Registra en el log del contenedor el inicio, el final y la duración de cada tarea.

## 1.0.16

- Amplía el diagnóstico de compatibilidad entre impresoras y archivos G-code.
- Distingue la ausencia de boletos boost del rechazo real de un diseño.
- Cambia a blanco los puntos requeridos del objetivo al superar el 50% de progreso.

## 1.0.15

- Detecta todas las impresoras combinando las dos respuestas del Banco de trabajo.
- Mantiene separadas varias impresoras del mismo modelo mediante sus identificadores únicos.

## 1.0.14

- Reconoce los cupones canjeados como disponibles y abre la tienda con el descuento precargado.
- Mantiene los pedidos disponibles activos hasta que alcancen un estado realmente finalizado.
- Actualiza las plantillas de Telegram con iconos específicos y mensajes más concisos.
- Sustituye la notificación de pedido enviado por la de cupón disponible.

## 1.0.13

- Añade el panel Mis impresoras con conectividad, estado, progreso y detalle de errores en tiempo real.
- Permite pausar, reanudar y detener impresiones, además de liberar procesos bloqueados cuando sea necesario.
- Incorpora el envío manual desde cada impresora inactiva utilizando la galería completa de G-code.
- Distingue correctamente entre impresoras inactivas, desconectadas, imprimiendo y finalizadas sin arrastrar datos antiguos.
- Evita confundir contenido externo incrustado con una verificación de seguridad de Creality Cloud.
- Elimina el bloque manual duplicado Realizar impresión.

## 1.0.12

- Corrige las conversiones de puntos Spotlight en el historial sin mezclar el encabezado y los filtros de Creality Cloud.
- Repara automáticamente los nombres defectuosos que ya estuvieran guardados en el historial.
- Retira la herramienta experimental Completa tu colección y su configuración asociada.

## 1.0.11

- Mantiene actualizada la disponibilidad de boletos boost y mejora sus reintentos.
- Refuerza la verificación de recompensas de comentarios y descargas.
- Tolera navegaciones lentas de Creality Cloud sin duplicar errores de descarga.
- Añade el enlace al histórico de pedidos y expone el último pedido a la integración de Home Assistant.

## 1.0.10

- Evita que Home Assistant reutilice respuestas antiguas del estado y de los registros.
- Actualiza los registros cada diez segundos mientras el apartado Logs está visible.

## 1.0.9

- Añade la API local utilizada por la integración Creality Cloud para Home Assistant.
- Expone puntos, recompensas, tareas, pedidos, impresoras, controles y eventos de CC Tools.
- Actualiza inmediatamente los registros al abrir Logs y cada diez segundos mientras el apartado está visible.

## 1.0.8

- Activa automáticamente cada herramienta al guardar su programación.
- Evita publicar comentarios duplicados comprobando previamente el historial real del usuario en Creality Cloud.

## 1.0.7

- Refuerza la primera conexión de noVNC con precarga y reintentos automáticos del visor.
- Sincroniza el perfil, el historial completo de puntos y el seguimiento de pedidos después del primer inicio de sesión en Creality Cloud.

## 1.0.6

- Elimina la contraseña y el inicio de sesión internos del panel de CC Tools.
- Corrige la verificación del check-in y utiliza todos los boletos de lotería recibidos sin registrar falsos fallos.
- Añade el seguimiento diario de pedidos de la tienda de regalos al historial de puntos.
- Permite archivar pedidos enviados y notificarlos por Telegram cuando pasan de pendiente a enviado.

## 1.0.5

- Recupera automáticamente el perfil y el avatar de Creality Cloud después del inicio de sesión del asistente.
- Permite reintentar la consulta del perfil cuando el primer intento no obtiene datos.

## 1.0.4

- Permite iniciar el complemento sin repetir `initial_password` cuando ya existen credenciales guardadas.
- Muestra en rojo el aviso que solicita configurar la contraseña inicial.
- Reconecta automáticamente el visor noVNC si el primer intento queda esperando conexión.

## 1.0.3

- Posponemos la indexación inicial de perfiles favoritos hasta completar el asistente.
- Actualiza automáticamente Aguacatec y los demás favoritos al finalizar la configuración inicial.

## 1.0.2

- Evita que la carga automática del perfil ocupe el navegador durante el asistente inicial.
- Cierra el navegador interactivo al avanzar tras iniciar sesión para guardar la sesión y liberar las automatizaciones.

## 1.0.1

- Sustituye el error técnico de opción obligatoria por una indicación clara para configurar la contraseña antes de iniciar CC Tools.

## 1.0.0

- Primera versión pública instalable desde un repositorio de Home Assistant.
- Compatibilidad con `amd64` y `aarch64`.
- Configuración inicial protegida mediante una contraseña obligatoria.
- Automatizaciones, historial, notificaciones y herramientas de Creality Cloud administradas desde la interfaz web de CC Tools.
