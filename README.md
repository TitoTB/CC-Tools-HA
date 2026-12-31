# CC Tools para Home Assistant

CC Tools es una herramienta diseñada, en conjunto con [esta integración](https://github.com/TitoTB/Creality-Cloud-HA), para interactuar con Creality Cloud desde Home Assistant, permitiendo:

- Realizar o programar tareas que te otorgan puntos.
- Crear una programación de impresiones para tu granja de impresión 3D.
- Apoyar a tus diseñadores favoritos con comentarios, likes e impulsos.
- Guardar diseños descargados en tu colección de Creality Cloud, manualmente o con una programación.
- Acceder fácilmente a los apartados más importantes de Creality Cloud.
- Hacer un seguimiento de los diseños con los que interactúas.
- Hacer un seguimiento de los puntos que has conseguido.
- Programar el intercambio de puntos por premios, y hacer un seguimiento del pedido.
- Programar notificaciones de Telegram que te avisen de los eventos importantes.
- Exponer ciertas entidades en Home Assistant, para usarlas en tus notificaciones, paneles y automatizaciones.

## Novedades de 1.0.73

Con la búsqueda entre favoritos activada, **descargas, me gusta, colecciones y comentarios** atienden primero los diseños aptos de **autores con prioridad**, después los de los **demás favoritos** y finalmente los candidatos del catálogo público que cumplan los requisitos de cada tarea. **Make** aplica el mismo orden sin repetir diseños valorados o reservados. Colecciones y comentarios conservan el requisito de descarga previa. Los límites diarios y la exclusión de diseños propios se mantienen.

Los **boosts se reparten exclusivamente entre autores favoritos**: recibe el siguiente turno el autor con menos impulsos registrados y, en empate, se atiende primero al grupo prioritario. Dentro del autor se eligen sus diseños menos impulsados. Las ejecuciones manuales de CC Tools cuentan en el reparto y los contadores se conservan tras reiniciar. Los impulsos realizados fuera de CC Tools no se contabilizan si no están registrados.

La prioridad procede del **plugin WordPress CC Tools 0.1.4**, que reutiliza las membresías sincronizadas por Miembros/Patreon Connect: Aguacatec Hero activo o la vinculación especial Aguacatec. El directorio transmite únicamente el booleano de prioridad, sin correos ni datos de membresía. Un plugin anterior que no envíe ese campo sigue siendo compatible y no atribuye prioridad.

Solo el **avatar superior de la cuenta conectada con prioridad** muestra el borde arcoíris y el distintivo de Patreon; los avatares de Favoritos conservan su aspecto normal. En Ajustes > Favoritos aparece el aviso de agradecimiento con el enlace a [Aguacatec Hero](https://www.patreon.com/cw/AguacaTEC). Los logs identifican el grupo de origen y los autores pendientes de reintento.

## Novedades de 1.0.65

### Perfiles de impresión y Make

En **Mis impresoras** y **Programar impresiones** puedes alternar entre **Biblioteca**, con tus G-code, y **Favoritos**, con perfiles compatibles seleccionados desde el catálogo del corazón amarillo. La impresión desde perfiles utiliza FlowSlicer por API. Esta primera implementación admite **Ender-3 V3 (F001), boquilla de 0,4 mm y PLA**. Las demás impresoras conservan la impresión desde la biblioteca.

El corazón de la barra de **Programar impresiones** crea una **Programación Make**. Busca primero entre autores favoritos y después en el catálogo general, excluye tus propios diseños y los que ya has valorado, alterna autores y duraciones y comprueba que la bandeja dure **más de 15 y menos de 90 minutos** después del laminado. Configura horario, intervalo y cantidad diaria; el valor inicial de una nueva programación es 10. Tras confirmar la finalización correcta, publica cinco estrellas sobre el trabajo exacto. Los puntos se verifican de forma independiente y las valoraciones aparecen en Diseños.

Los envíos y valoraciones inciertos no se repiten automáticamente. Un archivo de un modelo rechazado antes de cualquier envío queda diagnosticado y Make puede probar otro; los fallos del paquete común de parámetros o los envíos sin confirmar detienen la ejecución.

### Comunidad

El corazón de la cabecera abre **Únete a la comunidad**. Activar **Compartir mi perfil** registra la cuenta de Creality verificada en el directorio de Aguacatec y activa la prioridad de favoritos en las cinco herramientas que la utilizan, sin habilitar las tareas. Desmarcar una de esas prioridades y aceptar el aviso da de baja inmediatamente.

La tarjeta Comunidad de Favoritos agrupa los perfiles, evita duplicados y actualiza el directorio diariamente, de forma escalonada. Las estadísticas incluyen tu propio perfil, mientras que las actividades lo excluyen. La baja local es inmediata; los demás miembros reciben las actualizaciones al sincronizar. Las inscripciones caducan tras 30 días sin renovación. No se envían a WordPress cookies, contraseñas ni tokens de Creality.

La primera consulta se programa dentro de las siguientes 24 horas. Los autores nuevos entran directamente en la cola de indexación, que procesa uno cada vez. El directorio y los catálogos se actualizan en segundo plano.

Desde **1.0.68**, puedes autorizar el **seguimiento automático de perfiles** en **Ajustes > Sesión > Seguimiento de perfiles** o mediante el segundo interruptor del popup de comunidad. La opción viene desactivada y requiere confirmar la cuenta conectada. Al activarla, CC Tools sigue a Aguacatec y, si compartes tu perfil, a los miembros actuales y nuevos de la comunidad. Comprueba primero si ya los sigues y excluye tu propia cuenta. La preferencia queda vinculada a esa cuenta; cambiar de cuenta requiere una nueva autorización. Desactivar la opción detiene las acciones futuras, pero no deja de seguir a nadie.

El [plugin WordPress CC Tools](wordpress/cc-tools/README.md), cuyo ZIP se adjunta a la release, permite administrar altas, bajas y bloqueos sin crear usuarios WordPress. La inscripción inicial confía en la identidad comunicada por el cliente; la verificación independiente de propiedad frente a clientes modificados no forma parte de esta versión.

### Idioma

**Ajustes > Sesión > Idioma** permite elegir **Automático**, **Español** o **English**, con guardado inmediato. Automático usa la primera preferencia del navegador: español para español, gallego, euskera, catalán y valenciano, incluidas variantes regionales; inglés para el resto. La selección manual prevalece y persiste tras reiniciar.

Se adaptan la interfaz, las fechas, los números y los mensajes de CC Tools, incluidos registros antiguos al mostrarlos y descargarlos. Los nombres de diseños, autores, ficheros, comentarios y datos técnicos originales se conservan. La zona horaria no cambia. Las notificaciones usan la preferencia guardada; en automático, el último idioma detectado por la interfaz.

## Made to Shine

La tarjeta Made to Shine permite programar los votos del evento Creality Cloud Awards 2026 a creadores y diseños. Elige candidatos al azar en cada ronda, respeta los votos ya realizados y participa automáticamente en los sorteos disponibles, con un máximo de dos al día. El contador muestra 0/2, 1/2 o 2/2 sorteos.

Se incorpora desactivada. Activa su interruptor y configura el horario y los grupos de votación. La ventana inicial es 08:00–22:00, en la zona horaria configurada. La ronda y la caducidad de boletos siguen UTC+8. La tarjeta se oculta el 8 de enero de 2027 en la zona configurada; las acciones se detienen cuando Creality cierra el evento.

La tarea usa API-first, registra el canal y el resultado, y permite recibir avisos de ejecución y error en Ajustes > Notificaciones. Los premios se conservan en los registros. Los intentos se guardan por cuenta antes del envío para evitar repetir votos o sorteos cuyo resultado haya quedado sin confirmar. Un boleto o un premio de almacenamiento no se presenta como puntos acreditados.

## Instalación

Desde **1.0.49**, CC Tools intenta primero las llamadas directas a la API de Creality Cloud. Mantiene el navegador como respaldo y para el primer inicio de sesión o verificaciones que requieran intervención. Cada ejecución muestra el canal utilizado, si se realizó la acción y si se confirmó su recompensa.

Las instalaciones existentes se actualizan desde la misma ficha del complemento, conservando configuración, sesión e historial. Para recuperar la sesión por API tras un reinicio, activa **Ajustes > Sesión > Creality Cloud > Inicio de sesión automático** y abre y cierra una vez el navegador remoto con la cuenta recordada. Si la cuenta recordada ha caducado o requiere verificación, se conserva el acceso por navegador.

1. Abre Home Assistant y entra en **Configuración > Aplicaciones > Tienda de aplicaciones**.
2. Abre el menú de los tres puntos de la esquina superior derecha y selecciona **Repositorios**.
3. Añade esta URL:

   ```text
   https://github.com/TitoTB/CC-Tools-HA
   ```

4. Cierra el diálogo de repositorios y busca **CC Tools** en la tienda.
5. Abre su ficha y pulsa **Instalar**. La primera compilación puede tardar varios minutos.
6. En la pestaña **Configuración**, revisa la zona horaria.
7. Inicia el complemento y pulsa **Abrir interfaz web**.
8. Completa el asistente inicial.

## Soporte

Para resolver dudas, comunicar fallos o proponer mejoras, visita la [comunidad de Aguacatec en Telegram](https://t.me/aguacatec_es/13374).

## Disclaimer

**CC Tools no es una aplicación oficial** y no está de ninguna manera afiliada con Creality o Creality Cloud. Se trata de una iniciativa desarrollada por la [comunidad de Aguacatec](https://t.me/aguacatec_es/13374), con el objetivo de mejorar la experiencia de la impresión 3D e integrarla en nuestro sistema domótico de automatización.

El objetivo no es, en ningún caso, violar o evadir las reglas de Creality Cloud. **Utiliza la herramienta bajo tu responsabilidad**, cumpliendo siempre las normas establecidas por la plataforma.

Si quieres reportar algún fallo o hacer alguna sugerencia, puedes unirte a [nuestra comunidad de Telegram](https://t.me/aguacatec_es/13374).

## Licencia

Este proyecto se distribuye bajo la [licencia MIT](LICENSE).
