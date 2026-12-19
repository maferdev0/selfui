# selfui — diseño

Fecha: 2026-12-19 · Estado: pendiente de aprobación

## Intención

**selfui** ("Self User Interface") es una plantilla de repositorio. Se clona,
se sube a un GitHub propio y se despliega en Coolify con `docker-compose.yml`.
El dominio público arranca vacío. En `admin.<dominio>` hay una consola con un
chat de IA completo, y todo el sitio (landing, secciones, contenido) se
construye conversando ahí.

El porqué: tener un punto de partida propio y reutilizable para cada sitio
nuevo, cuyo resultado no caiga en el look genérico de "hecho con IA"
(convergencia distribucional). Ni el sitio generado ni la consola deben
parecer de plantilla.

## Objetivos

- Deploy en Coolify sin pasos manuales más allá de: dos dominios, un volumen,
  copiar la clave inicial de los logs.
- Un chat a la altura de los harneses conocidos: streaming, Markdown, URLs,
  imágenes, audio, video, arrastrar y soltar, búsqueda web, selector de
  modelo y de esfuerzo, historial.
- Dos reglas estructurales del chat, garantizadas por el mecanismo y no por
  una instrucción: **brief primero, propuestas de diseño antes de
  desarrollar**.
- Control de versiones propio, visual, en árbol, con deshacer/rehacer y
  ramas. Sin GitHub.
- El visitante del sitio público nunca ve ni alcanza el chat.

## No-objetivos (primera entrega)

- Usuarios adicionales y códigos de acceso para visitantes (segunda etapa;
  el esquema de datos ya los contempla).
- Que la IA escriba código de servidor (posible tercera etapa).
- Varios sitios por instalación, e-commerce, sincronización con GitHub.

## Anti-objetivos

- Un sitio generado o una consola con estética genérica de IA (gradientes
  violetas, tarjetas redondeadas idénticas, tres columnas con íconos, Inter
  por defecto).
- Que un error de la IA pueda tirar el sitio publicado.
- Que se pueda llegar a la consola desde el dominio público.

## Enfoques considerados

1. **Solo archivos estáticos.** Máxima simpleza, pero sin formularios ni
   contenido dinámico.
2. **Estáticos + piezas de servidor provistas por selfui** (formularios,
   colecciones). **Elegido por Martín.** Libertad total de diseño, árbol de
   versiones simple, el sitio publicado no se rompe.
3. **App completa escrita por la IA.** Máximo poder, pero builds que fallan,
   reinicios y versionado de base de datos. Descartado por ahora; se puede
   sumar sin rehacer.

## Decisiones de Martín

- Nombre selfui; TypeScript, Tailwind, SQLite; Docker Compose; Coolify.
- Consola en `admin.<dominio>`; clave inicial en los logs del deploy.
- Claves de OpenAI, Anthropic y Google configurables desde la consola.
- Las dos reglas estructurales del chat.
- Selector de modelo y de esfuerzo; que se sienta "un Claude más".
- Versiones propias con árbol cronológico, profundidad 10 configurable, lo
  más visual posible.
- Enfoque 2.

Todo lo que sigue son decisiones mías (Claude), corregibles.

## Arquitectura

Un solo contenedor Node 22 + TypeScript. Un volumen en `/data`.

```
/data
  selfui.db        SQLite (WAL)
  blobs/           contenido de archivos del sitio, por hash sha256
  uploads/         adjuntos del chat y medios del sitio
  secret.key       clave maestra si no viene por variable de entorno
```

- **Servidor:** Hono sobre Node. SQLite con `better-sqlite3` y migraciones
  SQL planas numeradas (sin ORM).
- **Consola:** React + Vite + Tailwind v4, compilada en la imagen y servida
  por el mismo servidor.
- **IA:** Vercel AI SDK (`ai` + proveedores `@ai-sdk/anthropic`,
  `@ai-sdk/openai`, `@ai-sdk/google`) para streaming, herramientas y
  adjuntos con una sola interfaz. Agregar otro proveedor es sumar un
  adaptador.
- **Ruteo por dominio:** variable `ADMIN_HOST` (por defecto `admin.` +
  `SITE_HOST`). Si el `Host` es el de admin, se sirve la consola y su API;
  cualquier otro host sirve el sitio publicado. Las rutas de consola no
  existen en el host público (404, no redirección). En desarrollo,
  `admin.localhost:3000` y `localhost:3000`.
- **Compose:** un servicio, un puerto, un volumen nombrado, healthcheck.
  Variables: `SITE_HOST`, `ADMIN_HOST` (opcional), `SELFUI_SECRET`
  (opcional).

## Primer arranque y acceso

- Mientras no exista un admin, cada arranque genera una clave de instalación
  nueva y la imprime en los logs en un bloque bien visible. Solo se guarda
  su hash.
- En `admin.<dominio>` se pega la clave, se crea el admin (email +
  contraseña, argon2id) y la clave queda invalidada para siempre.
- Sesión por cookie `HttpOnly`, `Secure`, `SameSite=Strict`, limitada al
  host de admin. Límite de intentos en clave inicial y login.
- Luego, asistente de instalación: claves de proveedores (al menos una),
  nombre del sitio, idioma por defecto.
- Las claves de proveedores se guardan cifradas con AES-256-GCM. La clave
  maestra es `SELFUI_SECRET`; si falta, se genera y se guarda en
  `/data/secret.key` (más cómodo, menos seguro: queda junto a los datos).
- Tabla `users` con rol desde el día uno (`owner`), para que la segunda
  etapa no requiera migrar.

## El chat

Funciones: streaming con detener y regenerar, editar un mensaje anterior,
Markdown con tablas y código resaltado, enlaces, imágenes en línea,
adjuntos por arrastrar/soltar/pegar, historial con títulos automáticos,
selector de modelo y de esfuerzo por conversación, interruptor de búsqueda
web, y las llamadas a herramientas visibles y plegables.

- **Modelos:** la lista se obtiene de cada proveedor con la clave cargada,
  no va fija en el código. El admin puede ocultar modelos.
- **Esfuerzo:** bajo / medio / alto, traducido al parámetro de razonamiento
  de cada proveedor. Si el modelo no lo admite, el control se desactiva.
- **Búsqueda web:** la herramienta nativa de cada proveedor, más una
  herramienta propia `fetch_url` para leer una URL concreta (con bloqueo de
  direcciones internas).
- **Adjuntos:** imágenes, PDF, audio y video se envían al modelo en forma
  nativa cuando el modelo lo admite. Cuando no, la consola lo dice antes de
  enviar y sugiere un modelo que sí. No se promete más de lo que el modelo
  elegido puede hacer.
- **Panel lateral:** vista previa del borrador, redimensionable, con
  conmutador escritorio/móvil.

## Las dos reglas estructurales

Cada conversación tiene una etapa guardada en base de datos. Las
herramientas que el modelo recibe dependen de la etapa, así que no puede
saltearse el orden aunque se lo pidan.

| Etapa | Qué hace el chat | Herramientas disponibles |
|---|---|---|
| **Brief** | Pregunta para quién es, qué debe lograr, referencias, tono. | lectura, web, `save_brief` |
| **Propuestas** | Arma 2–3 direcciones de diseño como páginas reales. | lo anterior + `create_proposal` |
| **Desarrollo** | Construye sobre la dirección elegida. | lo anterior + archivos, colecciones, formularios |

- El paso de Brief a Propuestas ocurre con `save_brief`. El paso a
  Desarrollo solo lo da **el usuario** con un botón sobre una propuesta
  ("Usar esta", o "Mezclar" con una nota).
- Las propuestas se escriben en un espacio aparte, no en el árbol del
  sitio. Se ven lado a lado en la consola. Deben diferir en ejes declarados
  (tipografía, estructura, color, tono) y cada una lleva una línea de
  justificación.
- **Cambios sobre un sitio existente:** el brief puede ser de una línea y la
  propuesta es un `propose_change` (qué se va a tocar y cómo se verá) que el
  usuario aprueba con un clic. Mismo mecanismo, sin fricción.
- El brief del sitio y el **manual de estilo** resultante de la propuesta
  elegida (fuentes, paleta, espaciado, tono, lo que no se hace) se guardan y
  se inyectan en todas las conversaciones.
- El prompt del sistema incluye una lista explícita de patrones genéricos a
  evitar y obliga a partir de las referencias del usuario.

## El sitio

- La IA escribe archivos: HTML, CSS con Tailwind, JS, y recursos. Tailwind
  v4 se compila dentro del contenedor al cerrar cada cambio.
- Las páginas pasan por **LiquidJS** al servirse: permite parciales
  (cabecera, pie) y mostrar colecciones del lado del servidor (bueno para
  SEO), sin dar a la IA ejecución de código en el servidor.
- **Colecciones:** tipos de contenido definidos por la IA (campos con tipo)
  con sus entradas en SQLite. Editables por chat y desde una tabla simple
  en la consola.
- **Formularios:** la IA declara un formulario (campos, validación); el
  servidor expone el endpoint, valida, aplica honeypot y límite por IP, y
  guarda los envíos. Bandeja de envíos en la consola.
- Rutas limpias (`/servicios` → `servicios.html` o `servicios/index.html`),
  404 propia, `sitemap.xml` y `robots.txt` generados.
- **Vista previa:** `admin.<dominio>/preview/<nodo>/…`, solo con sesión.
- **Publicar:** marca un nodo como publicado. El dominio público sirve
  siempre ese nodo y nada más. Antes de la primera publicación muestra una
  página mínima de "en construcción".

## Control de versiones

- Cada turno del asistente que modifica archivos cierra en **un nodo**:
  un manifiesto `ruta → hash` más padre, conversación, mensaje, resumen de
  una línea y fecha. Los contenidos van una sola vez a `blobs/`.
- Un puntero **borrador** indica el nodo actual. **Deshacer** lo mueve al
  padre; **rehacer** al hijo por el que se venía. Un cambio nuevo desde un
  nodo que ya tiene hijos crea una **rama**; nada se pierde.
- **Vista de árbol:** cronológica, vertical, ramas como carriles. Cada nodo
  muestra miniatura (un iframe reducido de su vista previa, sin navegador
  en el servidor), resumen, hora, y marcas de *borrador* y *publicado*.
  Acciones: previsualizar, ir a este punto, publicar, fijar, comparar con
  otro nodo (lado a lado y lista de archivos cambiados).
- **Profundidad (10, configurable):** se conservan los nodos que estén a 10
  niveles o menos de la punta de alguna rama. Los más viejos se podan y sus
  contenidos huérfanos se borran. Nunca se podan el nodo publicado ni los
  fijados. Ajustes configurables: profundidad, y máximo de ramas vivas.
- **Qué no entra al árbol:** entradas de colecciones, envíos de formularios
  y subidas. Volver a una versión vieja cambia el diseño, no borra
  contenido. La definición de colecciones y formularios sí va en archivos y
  por lo tanto se versiona.

## La consola

Secciones: Chat, Versiones, Contenido (colecciones), Envíos, Archivos
(explorador de solo lectura del borrador), Ajustes (claves, modelos,
historial, dominio, cuenta).

Diseño visual propio, a definir en la implementación con una pasada de
diseño dedicada. Restricciones: sin estética genérica de panel, tipografía
con carácter, densidad de herramienta de trabajo, tema claro y oscuro,
interfaz en español e inglés.

## Seguridad

- Las herramientas de archivos solo operan dentro del borrador; rutas
  normalizadas, sin salir del árbol.
- El sitio publicado se sirve con CSP propia y nunca comparte cookies con
  admin (hosts distintos, cookie limitada al host).
- LiquidJS sin acceso a sistema de archivos fuera de los parciales del
  nodo.
- Lo que el modelo lee de la web se trata como dato; ninguna herramienta
  puede publicar: publicar es siempre un clic del usuario.

## Pruebas

Vitest para: almacén de versiones (ramas, deshacer/rehacer, poda),
bloqueo de herramientas por etapa, clave inicial y sesiones, ruteo por
host, formularios. Playwright para el recorrido completo: instalación →
chat con un modelo simulado → propuesta → desarrollo → publicar → ver el
sitio público.

## Orden de construcción sugerido

1. Esqueleto: servidor, ruteo por host, SQLite, Docker, clave inicial, login.
2. Almacén de versiones y servido de vista previa / publicado.
3. Chat básico con proveedores, streaming, modelos, esfuerzo.
4. Etapas y herramientas (brief, propuestas, archivos).
5. Árbol visual de versiones.
6. Adjuntos, búsqueda web, colecciones, formularios.
7. Pasada de diseño de la consola; README con la guía de Coolify.

## Precisiones (decisiones de Claude tras la revisión)

**Alcance de las etapas.** Las reglas son por conversación, tal como las
enunció Martín: brief al comenzar la conversación, propuestas antes de
desarrollar. Una vez en Desarrollo, la conversación sigue ahí.
- `save_brief` muestra el brief como tarjeta y exige confirmación del
  usuario ("Está bien" / corregir) antes de pasar de etapa. El servidor
  rechaza briefs vacíos.
- El brief y el manual de estilo **del sitio** se crean en la primera
  conversación. Las siguientes guardan un brief propio de la conversación y
  no pisan los del sitio.
- En un sitio ya existente, la conversación nueva ofrece dos caminos:
  "Cambio" (brief de una línea + `propose_change`) o "Rediseño" (propuestas
  completas; al elegir una se reemplaza el manual de estilo, y el anterior
  queda en el nodo viejo).
- "Usar esta": los archivos de la propuesta pasan a ser el primer nodo de
  esa rama, y el modelo debe llamar `save_style_guide` (obligatoria, es la
  primera acción de Desarrollo) para dejar escrito el manual. Las
  propuestas usan el mismo formato de blobs y manifiesto que los nodos.
- "Mezclar": genera una propuesta nueva combinada, que también hay que
  aprobar. No saltea el "ver antes de construir".

**Chat y árbol.**
- Un solo borrador y un candado de escritura: solo una conversación
  modifica archivos a la vez; otra que lo intente recibe aviso.
- Durante un turno los cambios van a un área temporal. Si el turno termina
  bien se cierra el nodo; si se detiene o falla, se descarta todo.
- Editar o regenerar un mensaje que produjo un nodo mueve el borrador al
  padre de ese nodo y el resultado nuevo abre una rama.
- Si el usuario se mueve por el árbol, la conversación recibe una nota de
  sistema ("el borrador ahora está en el nodo X; estos archivos
  cambiaron") y el modelo debe releer antes de editar.

**Colecciones y formularios frente a versiones.**
- Las entradas se guardan como JSON sin esquema rígido y se leen con
  tolerancia: campo que falta → vacío; campo que sobra → se ignora. Un
  cambio de definición nunca borra ni reescribe entradas.
- Volver a un nodo sin la definición de una colección la oculta; las
  entradas quedan guardadas y reaparecen si la definición vuelve.
- Los envíos públicos se validan con la definición del nodo **publicado**.
  Los envíos de un formulario que ya no existe quedan en la bandeja.
- Un error de plantilla en una página se detecta al cerrar el nodo (se
  renderizan todas las páginas); un nodo con errores no se puede publicar.

**Subidas.** Dos lugares distintos. Los adjuntos del chat son privados y
solo se sirven en el host de admin con sesión. Cuando el sitio usa una
imagen, se copia al árbol como blob versionado; así las versiones viejas
siempre se ven completas y borrar un adjunto no rompe nada.

**Poda.**
- Una rama vive mientras su punta exista; podar ancestros no la mata. El
  árbol muestra un corte ("historial anterior compactado") donde falta el
  padre; publicados y fijados sueltos se muestran colgando de ese corte.
- Máximo de ramas vivas: 20 por defecto. Al llegar no se borra nada solo:
  la consola pide elegir qué rama archivar.
- Antes de podar por profundidad, la consola avisa cuántos nodos se van.

**Capacidades de los modelos.** La lista de modelos viene del proveedor.
Qué admite cada uno (esfuerzo, imágenes, audio, video, PDF) sale de una
tabla pequeña por familia de modelo incluida en el código, editable en
Ajustes. Para un modelo desconocido se asume lo mínimo, se permite
intentar, y si el proveedor rechaza se muestra su error tal cual.

## Queda a criterio de quien construye

Estructura de carpetas, nombres de tablas, librería de Markdown y de
resaltado, forma exacta de la API interna, textos del prompt del sistema,
detalle visual de la consola dentro de las restricciones dadas.
