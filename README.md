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
