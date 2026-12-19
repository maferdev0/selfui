# selfui

selfui es un constructor de sitios que se aloja en tu propio servidor: un solo contenedor sirve el
sitio público en tu dominio y, en `admin.<dominio>`, una consola con una conversación de IA desde la
que se arma el sitio. La conversación pasa siempre por un brief y por propuestas de diseño antes de
desarrollar, y cada cambio queda como versión en un árbol con deshacer, rehacer y ramas. Lo que ve
el público cambia solo cuando vos publicás una versión desde la consola.

## Puesta en marcha en Coolify

1. Cloná este repositorio y subilo a un repositorio propio en GitHub.
2. Creá los registros DNS (ver [DNS](#dns)).
3. En Coolify, creá un recurso desde ese repositorio con el build pack **Docker Compose**
   (archivo `docker-compose.yml` en la raíz).
4. Asigná los dos dominios al servicio `selfui`, puerto 3000 (ver [Coolify](#coolify)).
5. Cargá las variables de entorno: `SITE_HOST` y `SELFUI_SECRET` son obligatorias (ver
   [Variables](#variables)).
6. Desplegá y buscá en los logs del servicio la clave de instalación (ver
   [La clave de instalación](#la-clave-de-instalación)).
7. Abrí `https://admin.<dominio>`, pegá la clave y creá tu usuario y contraseña. Después la
   consola pide al menos una clave de proveedor (OpenAI, Anthropic o Google), el modelo para la
   conversación, el nombre del sitio y el idioma por defecto de la consola.
8. Conversá: el asistente arma el brief, vos lo confirmás, elegís una de las propuestas, seguís
   pidiendo cambios y, cuando una versión te convence, la publicás. Hasta entonces el dominio
   público muestra una página "En construcción".

### DNS

Dos registros `A` hacia la IP del servidor de Coolify:

| Nombre          | Tipo | Valor           |
| --------------- | ---- | --------------- |
| `mafer.dev`       | A    | IP del servidor |
| `admin.mafer.dev` | A    | IP del servidor |

Si usás IPv6, lo mismo con registros `AAAA`. Si definís `ADMIN_HOST` con otro nombre, el segundo
registro es para ese nombre.

### Coolify

- Build pack: **Docker Compose**. Coolify construye la imagen con el `Dockerfile` del repositorio.
- Dominios del servicio `selfui`, los dos en el mismo campo, separados por coma y con el puerto
  interno al final:

  ```
  https://mafer.dev:3000,https://admin.mafer.dev:3000
  ```

  El `:3000` le indica al proxy de Coolify a qué puerto del contenedor ir; los visitantes entran por
  HTTPS normal. El compose no publica puertos en el host (`expose`, no `ports`) a propósito: el
  tráfico entra por el proxy.
- Usá `https://`. En producción la cookie de sesión lleva `Secure`: por HTTP no se puede entrar a
  la consola.
- El volumen `selfui-data` (montado en `/data`) lo crea Coolify a partir del compose.

### Variables

| Variable           | Obligatoria | Qué es |
| ------------------ | ----------- | ------ |
| `SITE_HOST`        | sí          | Dominio público, sin protocolo ni puerto: `mafer.dev`. |
| `SELFUI_SECRET`    | sí          | Clave maestra. Cifra las claves de los proveedores (AES-256-GCM) y firma los enlaces de vista previa. |
| `ADMIN_HOST`       | no          | Dominio de la consola. Vacío: `admin.<SITE_HOST>`. |
| `TRUST_PROXY_HOPS` | no          | Cuántos proxies hay delante del contenedor. Por defecto `1`. |

`SELFUI_SECRET` tiene que ser larga y aleatoria. Generala así:

```sh
openssl rand -hex 32
```

No la cambies nunca después del primer arranque: las claves de proveedores guardadas se cifraron
con ella y con otra ya no se pueden leer: Ajustes las marca como ilegibles y hay que volver a
cargarlas (los modelos de los demás proveedores siguen disponibles mientras tanto). Cambiarla
también invalida los enlaces de vista previa abiertos, y los envíos de formularios que lleguen
después guardan la IP con otro hash, que ya no se puede comparar con el de los envíos anteriores.
Guardala también fuera de Coolify.

`TRUST_PROXY_HOPS` define de dónde sale la IP del visitante para los límites de intentos (acceso,
clave de instalación y envíos de formularios). Cada proxy agrega a la derecha de
`X-Forwarded-For` la dirección de quien le habló; selfui toma la entrada número
`TRUST_PROXY_HOPS` contando desde la derecha, e ignora lo que haya escrito el propio visitante a
la izquierda.

- `1`: el valor recomendado. Con el proxy de Coolify (Traefik) delante es la IP de quien se
  conectó a Traefik.
- `0`: no hay proxy; vale la dirección de la conexión y `X-Forwarded-For` se ignora.
- `2`: solo si hay una CDN delante de Coolify (por ejemplo Cloudflare con el proxy activado)
  **y** configuraste el Traefik de Coolify para confiar en ella.

Por qué `2` necesita esa configuración: tal como lo genera Coolify, Traefik no tiene
`forwardedHeaders.trustedIPs` ni `forwardedHeaders.insecure`, así que descarta el
`X-Forwarded-For` que le llega y manda uno nuevo con una sola entrada: la dirección de quien se le
conectó. Detrás de una CDN esa dirección es la del nodo de la CDN.

- Con `1` y una CDN sin configurar, el cupo de intentos es por nodo de la CDN: grueso (los
  visitantes que entran por el mismo nodo lo comparten), pero nadie lo puede eludir.
- Con `2` y una CDN sin configurar, el encabezado tiene una sola entrada, selfui usa la dirección
  de la conexión (la del propio Traefik) y **todos** los visitantes comparten un cupo: con 5
  intentos fallidos cualquiera te deja sin poder entrar durante 15 minutos. No lo hagas.
- Para usar `2`, agregá en la configuración del proxy de Coolify los rangos de IP de la CDN en
  `--entrypoints.http.forwardedHeaders.trustedIPs` y `--entrypoints.https.forwardedHeaders.trustedIPs`
  (no uses `forwardedHeaders.insecure`). Además, que la CDN sea el único camino al servidor (por
  ejemplo, con un firewall que solo deje entrar sus rangos): los pedidos que llegan directo no
  vienen de una IP de confianza y comparten un mismo cupo.

Va de 0 a 5; un valor fuera de rango hace que el proceso no arranque.

### La clave de instalación

Mientras no haya usuario, cada arranque del contenedor genera una clave nueva y la imprime en los
logs del servicio (en Coolify, los logs del contenedor `selfui`), en un recuadro:

```
+------------------------------------------------------------------+
| CLAVE DE INSTALACIÓN (sirve una sola vez)                        |
|                                                                  |
| XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX |
|                                                                  |
| Abrí https://admin.mafer.dev para crear tu usuario.              |
+------------------------------------------------------------------+
```

- Solo vale la última clave impresa: al reiniciar, la anterior deja de servir.
- Si perdiste los logs antes de instalar, reiniciá o volvé a desplegar el servicio y usá la clave
  nueva.
- Una vez creado el usuario la clave queda invalidada y no se imprime más. No hay recuperación de
  contraseña: la contraseña se cambia desde Ajustes con la sesión abierta.
- El acceso y la instalación admiten 5 intentos cada 15 minutos por IP.

## Copias de seguridad

Todo el estado está en el volumen `selfui-data` (`/data` dentro del contenedor):

- `selfui.db` (más `selfui.db-wal` y `selfui.db-shm`): usuario, sesiones, conversación, árbol de
  versiones, propuestas, ajustes, claves de proveedores cifradas y envíos de formularios.
- `blobs/`: el contenido de los archivos del sitio de todas las versiones, por hash.
- `uploads/`: los adjuntos del chat.
- `secret.key`: solo si arrancó alguna vez sin `SELFUI_SECRET`.

La copia de seguridad es copiar el volumen entero. Para que la base quede consistente, detené el
servicio antes de copiar. Por ejemplo, en el servidor:

```sh
docker volume ls | grep selfui-data     # el nombre real puede llevar un prefijo de Coolify
docker run --rm -v <volumen>:/data:ro -v "$PWD":/backup busybox tar czf /backup/selfui-data.tgz -C /data .
```

Guardá `SELFUI_SECRET` junto con la copia: sin ella las claves de proveedores no se pueden leer.

## Actualizar

Traé los cambios de este repositorio al tuyo y volvé a desplegar en Coolify. Las migraciones de la
base corren solas al arrancar. El volumen no se toca.

## Desarrollo local

Requiere Node 22.

```sh
npm install
npm run dev
```

`npm run dev` levanta Vite (consola, con recarga en caliente) y el servidor en el puerto 3000. La
consola queda en `http://admin.localhost:3000` y el sitio en `http://localhost:3000`. Sin
variables usa `SITE_HOST=localhost`, guarda los datos en `./data` y, si no hay `SELFUI_SECRET`,
genera `./data/secret.key`. La clave de instalación sale en la terminal.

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
3100 a 3104, cada uno con datos temporales. Ninguna prueba llama a un proveedor real.

## Límites conocidos

- La v1 tiene un solo usuario y una sola conversación.
- La herramienta `fetch_url` (leer una URL desde el chat) se conecta directo: no usa `HTTP_PROXY`
  ni `HTTPS_PROXY`. Rechaza direcciones internas.
- Los PDF pueden no verse dentro de la vista previa, que corre en un iframe aislado (sandbox).
- Publicar es siempre una acción tuya desde la consola; el modelo no tiene ninguna herramienta
  para publicar.
- Si la red de Docker de Coolify no tiene IPv6, los visitantes que llegan por IPv6 aparecen con
  una IP interna (`172.x.0.1`) y comparten el cupo de intentos. La documentación de Coolify
  explica cómo recrear esa red con IPv6.
