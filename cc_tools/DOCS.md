# CC Tools

CC Tools ejecuta automatizaciones de Creality Cloud desde Home Assistant.

## Configuración

Antes de iniciar el complemento puedes configurar:

- `timezone`: zona horaria utilizada para planificar las automatizaciones. El valor predeterminado es `Europe/Madrid`.

## Primer acceso

1. Guarda la configuración del complemento.
2. Inicia CC Tools.
3. Pulsa **Abrir interfaz web**.
4. Completa el asistente para iniciar sesión en Creality Cloud y, opcionalmente, configurar Telegram.

## Acceso web: Ingress y puerto directo

**Abrir interfaz web** utiliza Ingress para mostrar CC Tools dentro de Home Assistant. Sirve tanto desde la red local como desde el acceso remoto que ya utilices para Home Assistant, incluido un dominio propio, Home Assistant Cloud o una VPN. Puedes activar **Mostrar en la barra lateral** en la página del complemento.

Se mantiene el acceso directo en `http://IP_DE_HOME_ASSISTANT:8080`, con el puerto externo configurable en la pestaña Red del complemento. La integración de Home Assistant puede seguir consultando este puerto.

Ingress utiliza el puerto interno 8099, que no se publica en el host y acepta únicamente al Supervisor. La interfaz, las API, las capturas y el navegador remoto usan la ruta de Ingress. El visor se abre en una pestaña aparte y conserva esa ruta para su conexión WebSocket y sus reconexiones. Si utilizas un proxy inverso para el dominio de Home Assistant, debe permitir WebSockets, igual que la propia interfaz de Home Assistant.

## Datos persistentes

La configuración, la sesión del navegador, el historial y las capturas se almacenan en `/data`. Home Assistant conserva estos datos durante las actualizaciones y los incluye en las copias de seguridad del complemento.

Las preferencias de idioma y comunidad se guardan en la misma configuración. Conserva también `community-registration.json`, el historial privado de Make y los registros de envíos: contienen la credencial de inscripción y las protecciones frente a impresiones o valoraciones duplicadas. Actualizar el complemento conserva `/data`; no es necesario desinstalarlo.

## Idioma

En **Ajustes > Sesión > Idioma**, elige Automático, Español o English. Se guarda al cambiarlo. Automático utiliza el primer idioma del navegador: español para es/gl/eu/ca y valenciano, con sus variantes, e inglés para el resto. La selección manual prevalece; no cambia tu zona horaria ni las programaciones. En automático, las notificaciones usan el último idioma detectado por la interfaz. Los registros antiguos se traducen al mostrarlos, sin reescribir los datos originales.

## Biblioteca, Favoritos y Make

En **Mis impresoras**, el selector de origen alterna los G-code de tu Biblioteca y los perfiles de Favoritos. El corazón amarillo de la barra abre el catálogo de autores favoritos para agregar o quitar diseños de tu selección. La tabla permite ordenar por autor o tiempo y muestra diez resultados por página. Se excluyen tus propios modelos. **Programar impresiones** permite utilizar las mismas fuentes.

La impresión desde perfiles adapta por API una bandeja compatible para **Ender-3 V3 (F001), boquilla de 0,4 mm y PLA**. Mantiene los ajustes de proceso del autor, verifica la geometría y los parámetros y confirma el G-code antes del envío. Las otras impresoras siguen utilizando Biblioteca; un cambio de nombre no sustituye la identificación del modelo en Creality.

El corazón de **Programar impresiones** crea una **Programación Make** con horario, cantidad e intervalo. Busca modelos ajenos aún no valorados primero en Favoritos y después en el catálogo general; alterna autores y duraciones, con un tiempo final superior a 15 e inferior a 90 minutos. Las nuevas programaciones parten de diez impresiones diarias. Publica cinco estrellas solo después de comprobar el trabajo exacto finalizado correctamente y verifica la recompensa por separado.

Un seguimiento pendiente se consulta antes de iniciar otro trabajo. Si necesitas usar **Eliminar proceso**, CC Tools comprueba el estado antes de liberar un intento; no convierte un resultado desconocido en una impresión correcta ni acredita puntos por ello. Ante un error de archivo, el diagnóstico incluye diseño, perfil, bandeja, entrada interna y límites. Make puede omitir un archivo de modelo rechazado antes del envío, pero no ignora errores del paquete común de parámetros o envíos inciertos.

## Comunidad

Activa **Compartir mi perfil** desde el corazón de la cabecera para compartir la cuenta Creality verificada con la comunidad de Aguacatec. Activa la prioridad de favoritos en descargas, comentarios, likes, colecciones y boosts; no habilita las tareas. Si desmarcas una prioridad y aceptas el aviso, se solicita la baja inmediatamente sin guardar la programación, preservando los cambios pendientes del formulario.

En Favoritos aparece una única tarjeta Comunidad. El directorio se actualiza diariamente de forma escalonada, con la primera consulta programada dentro de las siguientes 24 horas; los autores personales y comunitarios se deduplican. Los autores nuevos se encolan en cuanto se recibe el directorio y se consultan de uno en uno, sin esperar una segunda franja diaria. Los autores conocidos se revisan diariamente y los errores de API se reintentan después de cinco minutos. Los contadores incluyen tu perfil solo para estadísticas. Los perfiles sin diseños pueden participar y tendrán sus publicaciones en cuenta al actualizarse el catálogo.

El botón **Actualizar comunidad**, en el popup del corazón, consulta el directorio sin dar de baja ni volver a inscribir el perfil. Conserva los metadatos de los autores conocidos e inicia la indexación en segundo plano. Espera al menos un minuto entre consultas manuales; ante errores se mantiene el listado anterior y se respeta el reintento automático. Al actualizar desde 1.0.65/66 se corrigen las fechas iniciales que excedían 24 horas.

La inscripción se renueva al sincronizar y caduca tras 30 días sin renovación. La salida local es inmediata y los otros miembros la reciben en su siguiente sincronización. WordPress recibe datos públicos del perfil y una credencial propia de la instalación, nunca la sesión de Creality. El directorio es `https://aguacatec.es/wp-json/cc-tools/v1`; la primera inscripción confía en el cliente y no realiza verificación independiente de propiedad. El plugin administrativo y su contrato están disponibles en el repositorio.

## Chromium y verificaciones de seguridad

Las tareas intentan primero la API de Creality Cloud. Cuando se necesita el respaldo o un acceso interactivo, el navegador de sesión se inicia como un proceso visible independiente y Playwright se conecta mediante CDP. Mantiene el perfil existente en `/data/browser-session/chromium`, incluidas sus cookies y almacenamiento local. No requiere cambiar ajustes ni volver a iniciar sesión si el perfil sigue siendo válido. La conexión de depuración usa un puerto temporal en loopback dentro del contenedor; no se publica en Home Assistant.

### Inicio automático por API

Con **Ajustes > Sesión > Creality Cloud > Inicio de sesión automático** habilitado, abre y cierra una vez el navegador remoto con tu cuenta recordada. CC Tools conserva su token de identidad en el directorio privado `/data`, sin almacenar contraseñas nuevas ni mostrar credenciales en los logs. Después puede obtener una sesión de aplicación mediante OAuth por HTTP y verifica que el perfil recuperado coincida con el configurado. Al desactivar el inicio automático se elimina esa copia. Si se requiere intervención, mantiene el respaldo del navegador.

### Añadir a la colección

La tarjeta permite una ejecución manual o programar una acción diaria sobre los diseños descargados, con prioridad opcional de autores favoritos. Su programación requiere **Descubrir diseños** habilitado. Los diseños ya guardados fuera de CC Tools se registran y se omiten para continuar con otro; no se les atribuyen puntos nuevos. **Modelos descargados** incluye columna y filtro de colección, así como corrección manual del estado local; esta corrección no cambia la colección en Creality Cloud.

El guardado aceptado y la recompensa confirmada se muestran por separado. Un intento con respuesta incierta no se repite automáticamente. Las impresiones y canjes mantienen además registros privados en `/data/api-print-intents` y `/data/api-shop-intents`; comprueba el Banco de trabajo o los pedidos antes de liberar un intento incierto.

Se conserva la gestión de Cloudflare de 1.0.47: espera pasiva, aviso para abrir el navegador remoto y comprobación periódica de las tareas pausadas. El cambio de arranque se ha comprobado en Home Assistant en CC Tools Dev, pero no garantiza que Cloudflare acepte siempre la sesión. La casilla de verificación sigue siendo manual.

Al finalizar la tarea o cerrar el navegador remoto, se cierra también el proceso externo y se conserva el perfil para la siguiente apertura. Si no puede arrancar la pantalla virtual o Chromium, se informa del error sin cambiar automáticamente a un navegador sin pantalla. Las consultas paralelas aisladas mantienen su comportamiento anterior.

Cuando aparece el aviso inicial de cookies de Creality, CC Tools pulsa **Reject all / Rechazar todas**. El sitio rechaza las categorías opcionales y conserva las necesarias. La elección se guarda mediante el propio sitio en el perfil persistente: CC Tools no borra cookies ni escribe preferencias manualmente. Si ya existe una elección y el aviso no aparece, no se modifica; puede revisarse manualmente desde **Cookie Settings**. Solo se actúa sobre el aviso identificado de Creality, sin pulsar controles de Cloudflare ni abrir ajustes personalizados.

## Soporte

Puedes comunicar dudas, fallos y sugerencias en la [comunidad de Aguacatec en Telegram](https://t.me/aguacatec_es/13374).

## Aviso

CC Tools no es una aplicación oficial ni está afiliada con Creality o Creality Cloud. Utiliza la herramienta bajo tu responsabilidad y respeta siempre las normas establecidas por la plataforma.
