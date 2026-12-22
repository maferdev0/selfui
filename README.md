# selfui

selfui es un constructor de sitios que se aloja en tu propio servidor: un solo contenedor sirve el
sitio público en tu dominio y, en `admin.<dominio>`, una consola con una conversación de IA desde la
que se arma el sitio. La conversación pasa siempre por un brief y por propuestas de diseño antes de
desarrollar, y cada cambio queda como versión en un árbol con deshacer, rehacer y ramas. Lo que ve
el público cambia solo cuando vos publicás una versión desde la consola.

## Probarlo en tu máquina en unos minutos

Solo hace falta Docker (Docker Desktop en Windows o macOS) y una clave de OpenAI, Anthropic o
Google para el chat. Sin dominio, sin proxy y sin HTTPS:

```sh
git clone https://github.com/maferdev0/selfui.git
cd selfui
cp .env.example .env
```

En `.env` dejá estas tres líneas (la clave puede ser cualquier texto largo y aleatorio):

```
SITE_HOST=localhost
SELFUI_SECRET=pegá-acá-una-clave-larga-y-aleatoria
TRUST_PROXY_HOPS=0
```

```sh
docker compose -f docker-compose.yml -f docker-compose.ports.yml up -d --build
docker compose logs selfui     # acá sale la clave de instalación
```

Abrí `http://admin.localhost:3000` en Chrome, Edge o Chromium, pegá la clave de instalación, creá
tu usuario y cargá la clave del proveedor. El sitio se ve en `http://localhost:3000`.

- La primera construcción de la imagen tarda unos minutos; las siguientes, segundos.
- Usá un navegador basado en Chromium: la sesión viaja en una cookie `Secure` y esos navegadores
  la aceptan en `http://*.localhost`. Safari no, y ahí la consola vuelve a pedir la contraseña.
- Los datos quedan en el volumen `selfui_selfui-data`. Para empezar de cero:
  `docker compose down -v`.
- Para apagarlo: `docker compose down`.
- El usuario no distingue mayúsculas al entrar (`Martin` y `martin` son el mismo); la contraseña sí.
- Si no podés entrar, generá una clave de recuperación y, en la pantalla de acceso, elegí
  «Olvidé mi contraseña» (ver [Recuperar el acceso](#recuperar-el-acceso)):

  ```sh
  docker compose exec selfui node dist/src/server/cli.js recovery-key
  ```

## Puesta en marcha

selfui no depende de ningún proveedor de hosting: es una imagen de Docker con un volumen. Corre
igual en un VPS con Linux, en Windows o macOS con Docker Desktop, o en cualquier plataforma que
construya un `Dockerfile` o despliegue un `docker-compose.yml` (Coolify, Portainer, Dokploy,
CapRover y similares). Lo que necesita, esté donde esté:

- Docker (con Compose, si usás el `docker-compose.yml`).
- Dos nombres de dominio que apunten al mismo contenedor: el del sitio y el de la consola.
- Un proxy inverso con HTTPS delante que reenvíe los dos dominios al puerto 3000 del contenedor
  **sin cambiar el encabezado `Host`**: selfui decide si muestra el sitio o la consola según ese
  encabezado. Puede ser el proxy de tu plataforma o uno tuyo (Caddy, nginx, Traefik, un túnel).
- Un volumen persistente montado en `/data`.

Los pasos:

1. Cloná este repositorio y subilo a un repositorio propio.
2. Creá los registros DNS (ver [DNS](#dns)).
3. Desplegá el contenedor con el método que prefieras (ver [Formas de desplegar](#formas-de-desplegar)).
4. Hacé que el proxy mande los dos dominios al puerto 3000 del contenedor, con HTTPS.
5. Cargá las variables de entorno: `SITE_HOST` y `SELFUI_SECRET` son obligatorias (ver
   [Variables](#variables)).
6. Arrancá y buscá en los logs del contenedor la clave de instalación (ver
   [La clave de instalación](#la-clave-de-instalación)).
7. Abrí `https://admin.<dominio>`, pegá la clave y creá tu usuario y contraseña. Después la
   consola pide al menos una clave de proveedor (OpenAI, Anthropic o Google), el modelo para la
   conversación, el nombre del sitio y el idioma por defecto de la consola.
8. Conversá: el asistente arma el brief, vos lo confirmás, elegís una de las propuestas, seguís
   pidiendo cambios y, cuando una versión te convence, la publicás. Hasta entonces el dominio
   público muestra la página «Sitio en construcción» (ver [Sitio en construcción](#sitio-en-construcción)).

Cómo se comporta el chat (la consola no lo explica en pantalla):

- El modelo y el esfuerzo se eligen en el propio compositor. Tema e idioma están en Ajustes →
  Apariencia; Ajustes se abre con el engranaje al pie de la barra lateral.
- La búsqueda web va siempre que el modelo elegido la tenga; no hay opción para apagarla.
- La conversación se resume sola cuando se acerca al límite de contexto del modelo, para no
  mandar el historial entero en cada turno; no hay botón para hacerlo a mano. Además, la parte fija
  de las instrucciones se marca para la caché del proveedor (Anthropic y OpenAI; Google la cachea
  sola) y los resultados largos de herramientas viejas se recortan.
- Buscar en la conversación: clic derecho → Buscar, Ctrl/Cmd + F con el foco en el chat o, en el
  teléfono, mantener apretado.

Usá siempre `https://` para la consola. La imagen corre en modo producción y ahí la cookie de
sesión lleva `Secure`: por HTTP no se puede mantener la sesión (la única excepción práctica es
`http://admin.localhost` en Chrome, ver [Desarrollo local](#desarrollo-local)).

### Sitio en construcción

Viene encendido en una instalación nueva (al actualizar una que ya había publicado, queda apagado).
Se cambia en **Ajustes → Sitio** o en el propio diálogo de **Publicar**; el texto (de
fábrica, en el idioma por defecto de la consola) y un segundo renglón opcional se editan en Ajustes.

- **Visitantes y buscadores**: cualquier dirección del dominio público responde la página con estado
  503, `Retry-After: 3600`, `X-Robots-Tag: noindex, nofollow, noarchive` y sin caché. `robots.txt`
  prohíbe todo; no hay sitemap, archivos ni formularios. Es un pedido a los buscadores y un cierre
  para todos: el contenido no sale del servidor.
- **Vos**: **Ver el sitio**, al pie de la barra lateral, abre el sitio en otra pestaña con tu acceso
  (12 horas en ese navegador). Muestra la versión publicada o, si no hay, el borrador. Cerrar sesión,
  cambiar la contraseña o recuperar el acceso lo cortan.
- Los formularios que mandes mientras ves el sitio así llegan a **Envíos** como cualquier otro.
- Si delante hay una CDN que guardó archivos del sitio mientras estaba a la vista, puede seguir
  entregándolos hasta que venzan: vaciá su caché al encender el modo.
- Un monitor que mire el dominio público va a ver el 503; usá `/_health`, que responde 200 siempre.

### DNS

Dos registros `A` hacia la IP del servidor:

| Nombre          | Tipo | Valor           |
| --------------- | ---- | --------------- |
| `mafer.dev`       | A    | IP del servidor |
| `admin.mafer.dev` | A    | IP del servidor |

Si usás IPv6, lo mismo con registros `AAAA`. Si definís `ADMIN_HOST` con otro nombre, el segundo
registro es para ese nombre.

### Formas de desplegar

**Docker Compose, con un proxy en la misma red de Docker.** Es el `docker-compose.yml` tal cual:
no publica puertos en el host y deja el 3000 a la vista de los demás contenedores. Sirve cuando el
proxy también es un contenedor (el de la plataforma, o un Traefik o Caddy tuyos).

```sh
cp .env.example .env      # completá SITE_HOST y SELFUI_SECRET
docker compose up -d --build
docker compose logs selfui   # acá sale la clave de instalación
```

**Docker Compose, publicando el puerto en el host.** Para cuando el proxy está instalado fuera de
Docker (Caddy o nginx en el servidor) o para probar en tu máquina. `docker-compose.ports.yml`
publica el contenedor en `127.0.0.1:3000`; se cambia con `SELFUI_BIND` y `SELFUI_PORT`.

```sh
docker compose -f docker-compose.yml -f docker-compose.ports.yml up -d --build
```

**Solo con el Dockerfile.** Sin Compose, o en una plataforma que construye la imagen y nada más:

```sh
docker build -t selfui .
docker run -d --name selfui --restart unless-stopped \
  -e SITE_HOST=mafer.dev -e SELFUI_SECRET=... -e TRUST_PROXY_HOPS=1 \
  -v selfui-data:/data -p 127.0.0.1:3000:3000 selfui
```

En PowerShell, escribí el comando en una sola línea (sin las `\`).

**Plataformas con panel.** Indicales el repositorio y el `docker-compose.yml` (o el `Dockerfile`),
cargá las variables en su pantalla de variables de entorno, asigná los dos dominios al servicio
`selfui` en el puerto 3000 y asegurate de que el volumen de `/data` sea persistente. Hay notas
puntuales para [Coolify](#coolify) más abajo.

La imagen corre como usuario sin privilegios, trae un `HEALTHCHECK` contra `/_health` y solo
escribe en `/data`.

### El proxy inverso

Dos ejemplos mínimos con el puerto publicado en `127.0.0.1:3000`. Cualquier otro proxy sirve si
cumple lo mismo: HTTPS, el `Host` original y `X-Forwarded-For` con la IP de quien se conectó.

Caddy (pide los certificados solo):

```
mafer.dev, admin.mafer.dev {
    reverse_proxy 127.0.0.1:3000
}
```

nginx (los certificados van aparte, por ejemplo con certbot):

```nginx
server {
    listen 443 ssl;
    server_name mafer.dev admin.mafer.dev;
    # ssl_certificate / ssl_certificate_key ...
    client_max_body_size 50m;          # adjuntos del chat
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_http_version 1.1;
        proxy_buffering off;           # la respuesta del chat llega en streaming
        proxy_read_timeout 1h;
    }
}
```

Estos dos ejemplos no se probaron en un servidor real; siguen la documentación de cada proxy.

### Variables

| Variable           | Obligatoria | Qué es |
| ------------------ | ----------- | ------ |
| `SITE_HOST`        | sí          | Dominio público, sin protocolo ni puerto: `mafer.dev`. |
| `SELFUI_SECRET`    | sí          | Clave maestra. Cifra las claves de los proveedores (AES-256-GCM) y firma los enlaces de vista previa. |
| `ADMIN_HOST`       | no          | Dominio de la consola. Vacío: `admin.<SITE_HOST>`. |
| `TRUST_PROXY_HOPS` | no          | Cuántos proxies inversos hay delante del contenedor. Por defecto `1`. |
| `SELFUI_RECOVERY`  | no          | `1`: al arrancar imprime en los logs una clave de recuperación del acceso. Solo para recuperar el acceso sin terminal en el contenedor; sacala después (ver [Recuperar el acceso](#recuperar-el-acceso)). |
| `SELFUI_BIND`, `SELFUI_PORT` | no | Solo con `docker-compose.ports.yml`: dónde se publica el puerto en el host. Por defecto `127.0.0.1` y `3000`. |

`SELFUI_SECRET` tiene que ser larga y aleatoria. Generala con cualquiera de estas:

```sh
openssl rand -hex 32
```

```sh
docker run --rm node:22-bookworm-slim node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

No la cambies nunca después del primer arranque: las claves de proveedores guardadas se cifraron
con ella y con otra ya no se pueden leer: Ajustes las marca como ilegibles y hay que volver a
cargarlas (los modelos de los demás proveedores siguen disponibles mientras tanto). Cambiarla
también invalida los enlaces de vista previa abiertos, y los envíos de formularios que lleguen
después guardan la IP con otro hash, que ya no se puede comparar con el de los envíos anteriores.
Guardala también fuera del servidor.

`TRUST_PROXY_HOPS` define de dónde sale la IP del visitante para los límites de intentos (acceso,
clave de instalación, recuperación del acceso y envíos de formularios). Cada proxy agrega a la derecha de
`X-Forwarded-For` la dirección de quien le habló; selfui toma la entrada número
`TRUST_PROXY_HOPS` contando desde la derecha, e ignora lo que haya escrito el propio visitante a
la izquierda.

- `1`: un proxy inverso delante (lo habitual). Es la IP de quien se conectó a ese proxy.
- `0`: no hay proxy; vale la dirección de la conexión y `X-Forwarded-For` se ignora.
- `2` o más: solo si hay otro salto delante de tu proxy (por ejemplo una CDN como Cloudflare con
  el proxy activado) **y** tu proxy está configurado para confiar en ese salto y conservar su
  `X-Forwarded-For`.

Por qué `2` necesita esa configuración: muchos proxies, si no se les dice en quién confiar,
descartan el `X-Forwarded-For` que reciben y mandan uno nuevo con una sola entrada (Traefik y
Caddy lo hacen así por defecto). Detrás de una CDN, esa entrada es la dirección del nodo de la CDN.

- Con `1` y una CDN sin configurar, el cupo de intentos es por nodo de la CDN: grueso (los
  visitantes que entran por el mismo nodo lo comparten), pero nadie lo puede eludir.
- Con `2` y un encabezado de una sola entrada, selfui usa la dirección de la conexión (la del
  propio proxy) y **todos** los visitantes comparten un cupo: con 5 intentos fallidos cualquiera
  te deja sin poder entrar durante 15 minutos. No lo hagas.
- Para usar `2`, configurá en tu proxy los rangos de IP de la CDN como de confianza (en Traefik,
  `forwardedHeaders.trustedIPs` en cada entrypoint, nunca `forwardedHeaders.insecure`; en Caddy,
  `trusted_proxies`; en nginx, `set_real_ip_from`). Además, que la CDN sea el único camino al
  servidor (por ejemplo, con un firewall que solo deje entrar sus rangos).

Va de 0 a 5; un valor fuera de rango hace que el proceso no arranque.

### La clave de instalación

Mientras no haya usuario, cada arranque del contenedor genera una clave nueva y la imprime en sus
logs (`docker compose logs selfui`, `docker logs selfui` o la pantalla de logs de tu plataforma),
en un recuadro:

```
+------------------------------------------------------------------+
| CLAVE DE INSTALACIÓN (sirve una sola vez)                        |
|                                                                  |
| XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX |
|                                                                  |
| Abrí la consola (admin.mafer.dev) para crear tu usuario.         |
+------------------------------------------------------------------+
```

- Solo vale la última clave impresa: al reiniciar, la anterior deja de servir.
- Si perdiste los logs antes de instalar, reiniciá el contenedor y usá la clave nueva.
- Una vez creado el usuario la clave queda invalidada y no se imprime más. Si después perdés la
  contraseña, ver [Recuperar el acceso](#recuperar-el-acceso).
- El acceso, la instalación y la recuperación admiten 5 intentos fallidos cada 15 minutos por IP,
  cada uno con su cupo. La ventana es deslizante y los intentos rechazados no cuentan: por **tus
  propios** intentos el bloqueo nunca dura más de 15 minutos, y la consola dice en cuántos minutos
  se puede volver a probar. Si alguien comparte tu IP (una red compartida, CGNAT, o un
  `TRUST_PROXY_HOPS` mal puesto) puede mantener lleno el cupo del acceso; la clave de recuperación
  entra igual (ver abajo). Los límites viven en memoria: reiniciar el contenedor los borra.

### Recuperar el acceso

No hay correo ni preguntas de seguridad: recupera el acceso quien tiene el servidor, igual que con
la clave de instalación. Se genera una **clave de recuperación** de un solo uso, que vence a los 30
minutos; en la consola (`admin.<dominio>`), «Olvidé mi contraseña» pide esa clave y una contraseña nueva,
y entra a la consola mostrando el nombre de usuario.

Con una terminal en el servidor (lo habitual), con el contenedor en marcha:

```sh
docker compose exec selfui node dist/src/server/cli.js recovery-key
# o, sin Compose:
docker exec <contenedor> node dist/src/server/cli.js recovery-key
```

Imprime la clave en un recuadro como el de instalación. Es seguro correrlo con el servidor andando.
Si todavía no hay usuario se niega: para eso está la clave de instalación.

En plataformas sin terminal en el contenedor: agregá la variable `SELFUI_RECOVERY=1`, reiniciá y
buscá en los logs el recuadro «CLAVE DE RECUPERACIÓN». **Cualquiera que pueda leer los logs del
servicio** (el visor de logs de la plataforma, un agregador de logs, otra persona con acceso al
panel) puede usar esa clave durante 30 minutos y quedarse con la consola. **Sacá la variable apenas
vuelvas a entrar**: mientras esté puesta, cada reinicio genera otra clave (y la anterior deja de
servir). Sin usuario la variable se ignora.

- Solo vale la última clave generada, por cualquiera de los dos caminos.
- Al usarla se cierran **todas** las sesiones abiertas, en cualquier navegador, y queda abierta
  solo la nueva.
- La contraseña nueva sigue las mismas reglas que al instalar (al menos 10 caracteres).
- Entrar con la contraseña, o cambiarla en Ajustes, borra una clave pendiente.
- Quien tiene la clave nunca recibe «demasiados intentos»: solo las claves equivocadas cuentan
  para el límite. Aunque alguien en tu misma red llene los cupos del acceso y de la recuperación,
  la clave correcta entra. Si igual quedaste bloqueado sin clave, reiniciar el contenedor borra los
  límites (viven en memoria).

### Coolify

Notas propias de Coolify; nada de selfui depende de él.

- Build pack: **Docker Compose**, con el `docker-compose.yml` de la raíz.
- Dominios del servicio `selfui`, los dos en el mismo campo, separados por coma y con el puerto
  interno al final:

  ```
  https://mafer.dev:3000,https://admin.mafer.dev:3000
  ```

  El `:3000` le indica al proxy de Coolify a qué puerto del contenedor ir; los visitantes entran por
  HTTPS normal.
- Las variables obligatorias van como `${VAR:?}` sin texto después de `:?` a propósito: Coolify
  tomaría ese texto como valor inicial.
- `TRUST_PROXY_HOPS=1`. Tal como lo genera Coolify, su Traefik no tiene
  `forwardedHeaders.trustedIPs`, así que para usar `2` detrás de una CDN hay que agregar los rangos
  de la CDN en `--entrypoints.http.forwardedHeaders.trustedIPs` y
  `--entrypoints.https.forwardedHeaders.trustedIPs` en la configuración del proxy.
- El volumen puede quedar con un prefijo en el nombre (`docker volume ls | grep selfui-data`).
- Si la red de Docker de Coolify no tiene IPv6, los visitantes que llegan por IPv6 aparecen con
  una IP interna (`172.x.0.1`) y comparten el cupo de intentos. La documentación de Coolify
  explica cómo recrear esa red con IPv6.

Esto sale de la documentación y del código de Coolify; no se probó en una instalación real.

## Copias de seguridad

Todo el estado está en el volumen `selfui-data` (`/data` dentro del contenedor):

- `selfui.db` (más `selfui.db-wal` y `selfui.db-shm`): usuario, sesiones, conversación, árbol de
  versiones, propuestas, ajustes, claves de proveedores cifradas y envíos de formularios.
- `blobs/`: el contenido de los archivos del sitio de todas las versiones, por hash.
- `uploads/`: los adjuntos del chat.
- `secret.key`: solo si arrancó alguna vez sin `SELFUI_SECRET`.

La copia de seguridad es copiar el volumen entero. Para que la base quede consistente, detené el
contenedor antes de copiar. Por ejemplo:

```sh
docker volume ls     # buscá el volumen: Compose y algunas plataformas le agregan un prefijo
docker run --rm -v <volumen>:/data:ro -v "$PWD":/backup busybox tar czf /backup/selfui-data.tgz -C /data .
```

En PowerShell, `"$PWD"` se escribe `"${PWD}"`. Guardá `SELFUI_SECRET` junto con la copia: sin ella
las claves de proveedores no se pueden leer.

## Actualizar

Traé los cambios de este repositorio al tuyo y volvé a construir y arrancar (`docker compose up -d
--build`, o el botón de redesplegar de tu plataforma). Las migraciones de la base corren solas al
arrancar. El volumen no se toca.

## Desarrollo local

Requiere Node 22.

```sh
npm install
npm run dev
```

`npm run dev` levanta Vite (consola, con recarga en caliente) y el servidor en el puerto 3000. La
consola queda en `http://admin.localhost:3000` y el sitio en `http://localhost:3000`. Sin
variables usa `SITE_HOST=localhost`, guarda los datos en `./data` y, si no hay `SELFUI_SECRET`,
genera `./data/secret.key`. La clave de instalación sale en la terminal. Para una clave de
recuperación del acceso, en otra terminal: `npm run recovery-key`.

`SELFUI_FAKE_LLM=1` activa un modelo simulado que solo responde los guiones que le cargan las
pruebas de punta a punta (`POST /api/_test/fake-script`); sin guion, cada turno termina en error.
En producción se ignora.

Compilar y arrancar como en producción:

```sh
npm run build
NODE_ENV=production SITE_HOST=localhost TRUST_PROXY_HOPS=0 SELFUI_SECRET=... npm start
```

Con Docker:

```sh
docker build -t selfui .
docker run --rm -e SITE_HOST=localhost -e TRUST_PROXY_HOPS=0 -p 3000:3000 selfui
```

La consola queda en `http://admin.localhost:3000` y la clave de instalación sale en la salida del
contenedor. Sin `-v` los datos se pierden al detenerlo. Dos cosas de correr así, sin proxy ni HTTPS:

- `TRUST_PROXY_HOPS=0`: no hay proxy delante, así que la IP de los límites de intentos es la de la
  conexión. Con el valor por defecto (`1`) se tomaría de `X-Forwarded-For`, que escribe el propio
  cliente.
- La imagen corre con `NODE_ENV=production`, y en producción la cookie de sesión es
  `__Host-selfui_session` con `Secure`, también sobre http. Chrome y Chromium tratan
  `http://*.localhost` como origen seguro y la guardan (probado con Chromium); otros navegadores
  dependen de que hagan lo mismo. Safari no lo hace: ahí el acceso no queda guardado y la consola
  vuelve a pedir la contraseña. En ese caso usá `npm run dev` (sin `Secure`) o poné HTTPS delante.

## Pruebas

```sh
npx vitest run            # unitarias y de integración
npm run typecheck
npx playwright install chromium   # la primera vez
npm run test:e2e          # de punta a punta, con el modelo simulado
```

Las pruebas de punta a punta compilan la consola y levantan sus propios servidores en los puertos
3100 a 3106, cada uno con datos temporales. Ninguna prueba llama a un proveedor real.

## Límites conocidos

- La v1 tiene un solo usuario y una sola conversación.
- La herramienta `fetch_url` (leer una URL desde el chat) se conecta directo: no usa `HTTP_PROXY`
  ni `HTTPS_PROXY`. Rechaza direcciones internas.
- Los PDF pueden no verse dentro de la vista previa, que corre en un iframe aislado (sandbox).
- Publicar es siempre una acción tuya desde la consola; el modelo no tiene ninguna herramienta
  para publicar.
