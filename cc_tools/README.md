# CC Tools

Automatiza tareas de Creality Cloud desde Home Assistant y administra su ejecución mediante una interfaz web propia.

La versión **1.0.49** utiliza API-first e incorpora **Añadir a la colección**, con programación, prioridad de autores favoritos y comprobación de recompensas. El navegador se conserva como respaldo y para accesos interactivos.

Consulta la pestaña **Documentación** para revisar la zona horaria y completar el asistente de puesta en marcha.

## Made to Shine

La tarjeta Made to Shine permite programar los votos del evento Creality Cloud Awards 2026 a creadores y diseños. Elige candidatos al azar en cada ronda, respeta los votos ya realizados y participa automáticamente en los sorteos disponibles, con un máximo de dos al día. El contador muestra 0/2, 1/2 o 2/2 sorteos.

Se incorpora desactivada. Activa su interruptor y configura el horario y los grupos de votación. La ventana inicial es 08:00–22:00, en la zona horaria configurada. La ronda y la caducidad de boletos siguen UTC+8. La tarjeta se oculta el 8 de enero de 2027 en la zona configurada; las acciones se detienen cuando Creality cierra el evento.

La tarea usa API-first, registra el canal y el resultado, y permite recibir avisos de ejecución y error en Ajustes > Notificaciones. Los premios se conservan en los registros. Los intentos se guardan por cuenta antes del envío para evitar repetir votos o sorteos cuyo resultado haya quedado sin confirmar. Un boleto o un premio de almacenamiento no se presenta como puntos acreditados.
