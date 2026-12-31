# CC Tools 0.1.4

Plugin WordPress de Aguacatec, https://aguacatec.es/. PHP >= 7.4, WordPress >= 6.0, MySQL/MariaDB con InnoDB y GET_LOCK. Sin dependencias Composer. No crea cuentas WP ni contacta con Creality: el primer registro **asume la propiedad del perfil declarada por el cliente**, sin comprobarla en el servidor. No es una prueba de identidad.

## Actualizar a 0.1.4

En WordPress, abre **Plugins → Añadir nuevo → Subir plugin**, selecciona `cc-tools-wordpress-v0.1.4.zip` y pulsa **Reemplazar el actual con el subido**. Conserva la instalación existente y sus datos. La migración de esquema añade los campos de vinculación de Patreon al actualizar desde versiones anteriores a 0.1.1; las vinculaciones ya existentes se conservan.

Esta versión incluye la tabla compacta, los iconos de moderación según el estado, la vinculación administrativa con Patreon, la opción única Aguacatec, las columnas Patreon/Prioridad y los contadores globales de usuarios. Utiliza los datos que ya sincronizan Miembros/Patreon Connect; no es necesario actualizar CC Tools en Home Assistant para administrar estas vinculaciones.

### Cambios de 0.1.4

- El directorio autenticado incorpora un booleano de prioridad calculado en el servidor para CC Tools 1.0.73. No se acepta ese dato del cliente ni se exportan correos, tiers o identificadores de Patreon/WordPress.
- Conserva las vinculaciones existentes, la migración de esquema 2 y la compatibilidad con los clientes anteriores.

### Cambios de 0.1.3

- Centra el contenido de los contadores superiores.
- Homogeneiza el tamaño y la alineación horizontal de los iconos de acciones.
- Muestra el correo de Patreon en las sugerencias y en el miembro seleccionado para distinguir nombres iguales. Si no está disponible, lo indica expresamente.

### Cambios de 0.1.2

- Los dos contadores se reparten todo el ancho disponible.
- Utiliza el icono oficial de Patreon de Font Awesome, en negro.
- Corrige las sugerencias para alias como j2g2, apodos y campos antiguos de nombre/apellidos, así como tildes y nombres compuestos. Revisa todos los miembros vinculados en lotes, prioriza coincidencias exactas y avisa cuando hay más resultados.

## Contrato de la aplicación

Base prevista: `https://aguacatec.es/wp-json/cc-tools/v1`. Solo POST JSON, máximo 8192 bytes. Las tres rutas requieren `Authorization: Bearer <credential>`. El cliente genera **antes de la primera petición** un UUID (recomendado UUID v4) y 32 bytes aleatorios codificados como 64 caracteres hexadecimales, y los conserva en almacenamiento local privado. Nunca enviar la credencial en URL, query ni body; los parámetros query se rechazan excepto `rest_route` del propio WordPress. El plugin acepta hexadecimal sin distinguir mayúsculas; almacena SHA-256 del hexadecimal normalizado a minúsculas, nunca el secreto. No emite ni rota credenciales.

* `/join`: `{ "installationId": "UUID", "profile": { "userId": "123456", "name": "Nombre", "avatarUrl": "https://pic2-cdn.creality.com/avatar/example", "profileUrl": "https://www.crealitycloud.com/es/user/123456" } }`.
* `/sync`: mismo body que join. Renueva 30 días desde la hora UTC del servidor. Puede actualizar nombre/avatar del mismo userId. Una instalación caducada puede renovar si su perfil está habilitado.
* `/leave`: `{ "installationId": "UUID" }`. Idempotente con la credencial de una instalación conocida, incluso bloqueada/inactiva. También responde `{ "ok": true }` si el UUID no existe (alta que nunca llegó al servidor), sin crear filas; si existe con otra credencial, 401.

Join/sync responden `{ "ok": true, "profiles": [...] }`, con los cuatro campos de perfil anteriores, userId siempre string y el booleano `priority` calculado en el servidor (no se acepta en el perfil enviado por el cliente). Lista completa ordenada por userId, deduplicada por userId, solo perfiles habilitados, no bloqueados, con al menos una instalación activa no caducada. Incluye el propio perfil; el cliente aplica su exclusión/prioridades. Máximo 5000 perfiles **y 1.900.000 bytes JSON** (compatible con el límite cliente de 2 MB). Si se supera cualquiera de los límites, HTTP 409 `community_capacity`, sin truncar ni confirmar cambios parciales. La capacidad se comprueba también en el alta administrativa. No hay endpoint público de directorio ni paginación REST.

Join vincula una instalación desconocida al hash enviado. Si ya existe, siempre exige la misma credencial: una petición sin ella o con otra devuelve 401 y no modifica nada. Permite reintentos tras perder la respuesta de alta. Nunca devuelve el secreto. UUID y hash se conservan tras baja/caducidad para impedir apropiaciones. Solo se puede cambiar de userId mediante join con la misma credencial cuando la instalación tiene estado `inactive` (leave previo confirmado o baja administrativa); un perfil activo o caducado de otra cuenta exige leave previo, HTTP 409 `community_profile_conflict`.

Sync tras baja manual o leave: HTTP 403 `community_inactive`. Sync/join de un userId bloqueado: HTTP 403 `community_blocked`, aunque llegue desde una instalación nueva. No se reactiva automáticamente una baja manual. Join explícito con credencial válida puede dar de alta de nuevo salvo bloqueo. Desbloquear no da de alta: mantiene el perfil inactivo hasta join o alta administrativa. Cambiar a otra cuenta no desbloquea el userId anterior.

Errores WordPress: `{ "code": "community_inactive", "message": "…", "data": { "status": 403 } }`. Otros códigos: `community_unauthorized` (401), `community_invalid_request` / `community_invalid_profile` (400), `community_content_type` (415), `community_too_large` (413), `community_rate_limit` (429, Retry-After: 60), `community_unavailable` (503). La aplicación actual reconoce blocked/inactive y desactiva; debe presentar capacidad/conflicto como error sin borrar su directorio anterior.

Validación: userId entero positivo de 1–20 dígitos, preferiblemente string para evitar pérdida de precisión JSON; sin ceros iniciales. Nombre UTF-8 no vacío, hasta 120 caracteres (480 bytes), sin controles; se elimina HTML. Avatar opcional vacío, o HTTPS hasta 2048 bytes en `creality.com`, `crealitycloud.com` o subdominios exactos de esos sufijos. Perfil HTTPS en `crealitycloud.com` o `www.crealitycloud.com`, ruta `/(idioma/)?user/<mismo userId>`, sin query/fragment; se devuelve URL canónica `/es/user/ID`. No puertos explícitos ni credenciales URL. No se descargan imágenes en el servidor. Campos desconocidos en JSON se rechazan. Credenciales solo por cabecera. No se añaden reglas CORS; se conserva el comportamiento REST del sitio WordPress.

## Administración y persistencia

Menú lateral CC Tools con logo incluido. `manage_options`, POST con nonce específico por acción/perfil. Tabla paginada de 50 filas: Nombre (avatar a la izquierda, enlace al perfil y el ID debajo), Estado, Patreon, Prioridad, Actividad (dd/mm/aa en la zona horaria de WordPress) y Acciones. El resto de metadatos se conserva en el almacenamiento. Los controles son iconos con descripción y etiqueta accesible: tic verde para dar de alta un perfil de baja, cruz roja para dar de baja un perfil habilitado y candado cerrado rojo para bloquear un perfil desbloqueado. Los perfiles bloqueados muestran solo el candado abierto verde para desbloquear; requieren desbloqueo antes de poder darse de alta. Dar de baja revoca todas las membresías del perfil conservando hashes. Dar de alta habilita y renueva las instalaciones actualmente vinculadas durante 30 días (no inventa instalaciones ni credenciales). Bloquear además conserva una marca permanente por userId; desbloquear conserva la baja. Las instalaciones inactivas de un perfil pueden seguir autenticando leave y join explícito.

Tres tablas con prefijo del sitio: `cc_tools_profiles`, `cc_tools_installations`, `cc_tools_rates`. Escrituras de comunidad/moderación y comprobación de capacidad serializadas con GET_LOCK por sitio y transacciones InnoDB. Índice único por UUID y por userId. Credenciales de instalaciones nunca cambian al reutilizar UUID. Distintas instalaciones del mismo perfil comparten metadatos: prevalece la última actualización autenticada. Retirar/caducar la última instalación lo elimina del directorio, sin borrar historial ni bloqueo.

### Vinculación de Patreon y prioridad

El icono negro de Patreon abre un buscador de los miembros ya vinculados a Patreon en WordPress, incluidos los inactivos. Las sugerencias utilizan nombre de Patreon, alias (`patreon_user`/`vanity`), apodo, nombre visible, usuario y nombres/apellidos actuales y antiguos (`user_firstname`/`user_lastname`). Normaliza tildes, espacios, entidades HTML y el prefijo @; permite escribir las palabras del nombre en distinto orden. Revisa todos los miembros vinculados en lotes, sin descartar antes las coincidencias mediante búsquedas SQL sobre nombres o datos serializados. Muestra hasta 20 coincidencias, prioriza las exactas y avisa si hay más para acotar la búsqueda. La sugerencia incluye el alias cuando existe. Seleccionar una sugerencia no guarda nada hasta pulsar Guardar. Desvincular requiere también Guardar.

La columna Patreon permanece vacía si no hay vinculación. Si existe, muestra el tier activo o Inactivo. Prioridad muestra Sí únicamente para una suscripción activa con el tier exacto Aguacatec Hero. La opción especial Aguacatec tiene la misma prioridad y solo puede asignarse a un perfil en toda la tabla; primero debe desvincularse para asignarla a otro. Un usuario eliminado o sin identidad de Patreon coherente no recibe prioridad.

Las sugerencias muestran el correo de Patreon debajo del nombre para distinguir homónimos. Se obtiene exclusivamente de la identidad de Patreon sincronizada y se conserva en el resumen de selección. Si no está disponible, se indica; no se sustituye por el correo de WordPress. El correo solo se muestra en este selector administrativo, protegido por permisos y nonce, y no se incluye en el directorio comunitario.

Se reutilizan los datos sincronizados por Miembros/Patreon Connect: `patreon_user_id`, `patreon_latest_patron_info` y los tiers de la campaña configurada. La actualización de suscripciones sigue dependiendo de esa sincronización; el panel no realiza nuevas llamadas a Patreon ni interpreta los pagos históricos como una suscripción activa. Una cancelación, un pago rechazado o un cambio de tier reflejado en esos datos cambia la prioridad al recargar el panel. Si falta la definición de un tier activo, se indica que el tier no está disponible y no se concede prioridad.

Los dos contadores incluyen todos los perfiles registrados, aunque estén en otra página o dados de baja en CC Tools. La prioridad refleja exclusivamente la vinculación de Patreon, no el estado de alta/bloqueo comunitario. Desde 0.1.4, el directorio autenticado incorpora únicamente `priority: true/false` por perfil para el distintivo visual de CC Tools. No exporta tiers, nombres de miembros, correos ni identificadores de WordPress/Patreon, y no cambia la planificación de las tareas. Las versiones anteriores del plugin que omitan este campo se interpretan como sin prioridad.

La migración de esquema 2 añade `patreon_wp_user_id` y `patreon_special` a los perfiles, conservando el resto de datos. Un índice único sobre el valor especial (NULL en los demás perfiles), junto al bloqueo transaccional, impide asignar Aguacatec a dos perfiles. Los endpoints AJAX exigen `manage_options` y nonce; no existen versiones públicas de búsqueda o vinculación. No se crean cuentas ni se almacenan tokens de Patreon.

WP-Cron diario marca caducadas las membresías y limpia contadores de rate limit; cada consulta del directorio comprueba `expires > now` aunque cron no corra. Límite persistente por REMOTE_ADDR y ruta/minuto: join 20, sync/leave 120. Solo se guarda HMAC con salt de WP de IP/ruta/ventana, no IP en claro ni Authorization. No se confía en X-Forwarded-For; detrás de proxy el límite puede ser compartido. No hay logs del plugin. Respuestas REST con `Cache-Control: no-store, private`. El alojamiento debe preservar Authorization al llegar a PHP y configurar HTTPS; revisar su propia política de logs y CORS al desplegar.

Activación crea tablas y programa cron; desactivación cancela cron y conserva datos. No hay eliminación automática de hashes/bloqueos, exportación de secretos ni desinstalador destructivo. Las instalaciones y actualizaciones conservan los datos existentes.

## Comprobación local

El icono de Patreon (`assets/patreon.svg`) procede de Font Awesome Free 7.3.1, © 2026 Fonticons, Inc., y se distribuye bajo [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Icono original](https://fontawesome.com/icons/brands/solid/patreon). Se conserva el aviso de licencia del SVG.

En el código fuente, `php -n tests/run.php` ejecuta pruebas con stubs WP y almacenamiento en memoria, incluidos callbacks REST/admin, autorización, reintentos, baja, bloqueo, caducidad y rollback de capacidad. Las pruebas no se incluyen en el ZIP instalable. `php -n -l archivo.php` valida sintaxis. Los stubs no sustituyen una prueba de activación/dbDelta, transacciones y renderizado en una instalación WordPress/MySQL desechable antes de producción.
