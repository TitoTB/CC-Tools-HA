# CC Tools

Automatiza tareas de Creality Cloud desde Home Assistant y administra su ejecución mediante una interfaz web propia.

La versión **1.0.65** incorpora impresión desde perfiles compatibles mediante **FlowSlicer**, **Programación Make**, **Comunidad** voluntaria y la interfaz **español/inglés**. Mantiene el enfoque API-first y el navegador como respaldo y para accesos interactivos.

FlowSlicer admite inicialmente **Ender-3 V3 (F001), boquilla de 0,4 mm y PLA**. Biblioteca y Favoritos están disponibles en Mis impresoras y Programar impresiones. Las nuevas programaciones Make usan diseños ajenos aún no valorados, de más de 15 y menos de 90 minutos, y califican con cinco estrellas tras confirmar su finalización. Los puntos se verifican por separado.

Activa Comunidad desde el corazón de la cabecera si deseas compartir tu perfil y utilizar el directorio comunitario. El idioma puede cambiarse en **Ajustes > Sesión > Idioma**. Las instalaciones existentes conservan sus datos y requieren activar expresamente las nuevas funciones.

Consulta la pestaña **Documentación** para revisar la zona horaria y completar el asistente de puesta en marcha.

Desde la versión **1.0.72**, **Abrir interfaz web** utiliza **Ingress** para acceder a CC Tools dentro de Home Assistant, también desde su acceso remoto habitual. Puedes activar **Mostrar en la barra lateral**. Se conserva el acceso directo por el puerto **8080**, su asignación externa y la compatibilidad con la integración de Home Assistant. El navegador remoto funciona mediante ambos accesos.

## Made to Shine

La tarjeta Made to Shine permite programar los votos del evento Creality Cloud Awards 2026 a creadores y diseños. Elige candidatos al azar en cada ronda, respeta los votos ya realizados y participa automáticamente en los sorteos disponibles, con un máximo de dos al día. El contador muestra 0/2, 1/2 o 2/2 sorteos.

Se incorpora desactivada. Activa su interruptor y configura el horario y los grupos de votación. La ventana inicial es 08:00–22:00, en la zona horaria configurada. La ronda y la caducidad de boletos siguen UTC+8. La tarjeta se oculta el 8 de enero de 2027 en la zona configurada; las acciones se detienen cuando Creality cierra el evento.

La tarea usa API-first, registra el canal y el resultado, y permite recibir avisos de ejecución y error en Ajustes > Notificaciones. Los premios se conservan en los registros. Los intentos se guardan por cuenta antes del envío para evitar repetir votos o sorteos cuyo resultado haya quedado sin confirmar. Un boleto o un premio de almacenamiento no se presenta como puntos acreditados.
