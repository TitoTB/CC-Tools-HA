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

## Datos persistentes

La configuración, la sesión del navegador, el historial y las capturas se almacenan en `/data`. Home Assistant conserva estos datos durante las actualizaciones y los incluye en las copias de seguridad del complemento.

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
