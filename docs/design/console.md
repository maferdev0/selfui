# Consola de selfui — sistema visual

Estado: primera pasada (Tarea 14). Muestras: `console-sample-light.png`, `console-sample-dark.png`
(pantalla de puesta en marcha a 2x; se regeneran con `npx tsx scripts/design-screenshots.ts`).

## Dirección: la mesa de pruebas de una imprenta

La consola es un lugar de trabajo donde se revisa y se aprueba algo que se va a publicar. Eso es
exactamente lo que hace una mesa de pruebas: pliegos sobre papel, filetes, marcas de corte, notas
al margen y un rojo de corrector que solo aparece donde hay que mirar. Se eligió esta dirección
porque:

- **Evita la convergencia** que el proyecto existe para evitar: nada de tarjetas redondeadas con
  sombra, gradientes violetas, grillas de tres columnas con íconos ni Inter. Cada decisión de
  abajo descarta una de esas costumbres en vez de suavizarla.
- **Tiene un vocabulario propio y finito** (filete, pliego, nota al margen, sello, pie de
  imprenta) que las tareas siguientes pueden aplicar sin inventar: el árbol de versiones son
  pruebas sucesivas de un pliego; "publicado" es el sello de aprobado.
- **Es densa por naturaleza.** Una herramienta que se usa todos los días necesita información a la
  vista, alineada a la izquierda, no aire decorativo.

## Estructura de página (`ui/Sheet.tsx`)

- **Cabecera**: marca de registro (⊕ dibujada en SVG) + `selfui` en Archivo ancho y pesado; al lado,
  en mono, `consola · <host>`. Un filete de tinta la separa de la mesa.
- **Mesa de tres columnas**: índice (13.5 rem) · columna principal (40 rem) · notas al margen.
  Los límites son filetes finos, no cajas. La columna principal lleva **marcas de corte** en las
  cuatro esquinas. Bajo todo, una **retícula visible**: renglones de 24 px al 4–5 % de la tinta,
  el pautado de una mesa de armado.
- **Notas al margen**: la ayuda no va en tooltips ni en cajas; va al margen, en mono, con un
  pequeño filete guía, como las anotaciones de un corrector.
- **Pie de imprenta** (slug): versión, fecha y, a la derecha, tema (Auto/Claro/Oscuro) e idioma
  (ES/EN). Son controles de trabajo, no de marketing: van donde un impresor pondría los datos del
  trabajo.
- Por debajo de 1100 px las notas pasan bajo la columna; por debajo de 720 px el índice se vuelve
  una tira horizontal.

## Tipografía

| Uso | Fuente | Detalle |
| --- | --- | --- |
| Texto, títulos, controles | **Archivo** (variable: peso 100–900, ancho 62–125) | Grotesca de Omnibus-Type, con raíz en las grotescas de imprenta del XIX. El eje de ancho es la clave: títulos de pantalla en ancho 108 y peso 750, marca en 118/800, rótulos de campos y cabeceras de tabla en versalitas **condensadas** (72) — los "tags" de un pliego. |
| Metadatos | **IBM Plex Mono** 400/500 | Ids, últimos 4 de una clave, fechas, versiones, sellos, antetítulos ("02 / 03 — PUESTA EN MARCHA"), notas al margen. Todo lo que es dato y no discurso. |

Las dos se instalan desde npm (`@fontsource-variable/archivo`, `@fontsource/ibm-plex-mono`) y Vite
las empaqueta con hash en `dist/web/assets`: nada se pide a un CDN. Se descartaron Inter,
Roboto, Space Grotesk y Poppins (convergencia), y una serif de lectura para la interfaz (pierde a
tamaños de control; queda como opción para el texto largo del chat si hiciera falta).

Escala (rem a 16 px): 11 micro · 12.5 meta · 14 controles · 15 cuerpo · 17 bajada · 20 h3 ·
28 h2 · 40 título. Interlineado 1.08 en títulos, 1.5 en texto.

## Color

Un solo acento, reservado para **estado**. Ningún color decora.

| Token | Claro | Oscuro | Contraste sobre papel |
| --- | --- | --- | --- |
| `--paper` | `#f1ece1` papel cálido | `#0f0f0e` negro cálido (no gris azulado) | — |
| `--paper-raised` (campos) | `#faf7f0` | `#171715` | — |
| `--ink` | `#1c1a16` | `#e8e3d7` | 14.7 / 15.0 |
| `--ink-2` | `#5b5547` | `#a8a294` | 6.3 / 7.5 |
| `--ink-3` (pistas, meta) | `#6b6556` | `#8e897d` | 4.9 / 5.5 |
| `--rule-strong` (borde de controles) | `#878072` | `#6c685f` | ≥ 3:1 (WCAG 1.4.11) |
| `--accent` rojo de corrector | `#c2361c` | `#ff6a47` | 4.6 / 6.8 |

Todo par texto/fondo cumple WCAG AA (4.5:1) en ambos temas; los bordes de controles, 3:1.

## Sellos de estado (`ui/Stamp.tsx`)

Rectángulos en mono versalitas, como un sello de goma. **El texto siempre dice el estado**; la
forma lo refuerza y el color va tercero:

- `draft` — filete **discontinuo**, tinta secundaria (BORRADOR, PRUEBAS).
- `published` — **lleno** de acento, texto en papel (PUBLICADO). El único uso "fuerte" del rojo.
- `error` — texto en acento con **rayado diagonal** de fondo (ERROR).
- `ok` — filete de tinta (GUARDADA).
- `muted` — sin filete, tinta terciaria (SIN CLAVE).

El acento también marca: el paso en curso del índice (barra a la izquierda) y el campo con error
(borde + barra interior + mensaje con ✕). Nunca botones, enlaces ni fondos.

## Controles (`ui/`)

- **Botones**: esquinas a 1 px (el filo de un papel cortado), sin sombra. Primario = bloque de
  tinta; secundario = filete de tinta; discreto = texto subrayado. La flecha (→) solo en acciones
  que avanzan. Al presionar bajan 1 px.
- **Campos**: rótulo arriba en versalitas condensadas, caja con filete de 3:1 sobre papel más
  claro, pista debajo en mono, error encima de la pista. Etiqueta real (`<label for>`), pista y
  error enlazados por `aria-describedby`, `aria-invalid`.
- **Elección** (idioma, tema): radios nativos con aspecto de regleta; la opción elegida va en
  bloque de tinta. Teclado con flechas, como cualquier grupo de radios.
- **Tabla**: cabecera en versalitas sobre filete de tinta; filas separadas por filetes finos;
  datos en mono cuando son datos.
- **Aviso**: filete grueso a la izquierda sobre papel hundido, rótulo en mono. Los errores con
  `role="alert"`.
- **Diálogo**: `<dialog>` nativo (foco atrapado, Esc), filete de tinta, papel atenuado detrás,
  sin sombra.

## Movimiento

Mínimo y funcional: 90 ms en cambios de color de controles, 160 ms al abrir un diálogo, 1 px al
presionar. Con `prefers-reduced-motion` las duraciones van a 0.

## Accesibilidad

Anillo de foco de 2 px en tinta con 2 px de separación en todo lo enfocable; contraste AA en ambos
temas; etiqueta en cada campo; el estado nunca depende solo del color; todo operable con teclado
(formularios, tabla, radios, diálogo); `lang` del documento sigue al idioma elegido.

## Tema e idioma

- Tema: sigue a `prefers-color-scheme` mientras está en Auto; Claro/Oscuro se guardan en
  `localStorage` (`selfui.theme`) y se aplican antes del primer render desde el bundle (la CSP no
  permite script en línea).
- Idioma: el elegido en el navegador (`selfui.locale`); si no hay, `settings.locale`, que llega
  con `/api/auth/state` antes de entrar.

## Chat (Tarea 15)

Muestras a 2x en claro y oscuro: `chat-brief-*.png`, `chat-brief-card-*.png`, `chat-proposals-*.png`,
`chat-build-*.png` (se regeneran con `npx tsx scripts/chat-screenshots.ts`, conversación guionada
en el proveedor simulado).

- **Hoja de altura fija**: cabecera, **boleta de trabajo** (etapa 01–03 con el filete de acento
  bajo la actual, modelo, esfuerzo, búsqueda web, compactar, "nuevas propuestas" en desarrollo y
  el lugar `HeaderActions` para deshacer/rehacer/publicar), mesa y pie de imprenta.
- **Mesa en dos**: la conversación (con la retícula visible) y, tras un separador de tinta que se
  arrastra o se mueve con flechas, el panel de la etapa sobre papel hundido: la ficha del brief,
  la hoja de contactos de propuestas o la vista previa del borrador.
- **Transcripción**, no burbujas: cada turno lleva al margen, en mono, su número (`004`), el
  hablante en versalitas, la hora y el modelo; el texto va en la columna. Lo que escribe la persona
  lleva un filete grueso a la izquierda. Las notas del sistema son anotaciones plegadas.
- **Herramientas como renglones de libro de registro**: ✓/…/✕, nombre en mono, lo esencial de la
  entrada y el estado en versalitas; se despliegan (`<details>`) para ver entrada y resultado.
- **Brief para confirmar**: una prueba sobre papel claro con marcas de corte por fuera, los campos
  como tabla de ficha y "Está bien" / "Corregir".
- **Propuestas como hoja de contactos**: cuadros con la página real reducida a escala (cada iframe
  con su token y `sandbox`), número de cuadro (`01A`) en tinta, razón, los cuatro ejes en mono y
  "Usar esta". Por rondas, la más nueva arriba.
- **Código**: resaltado solo con tinta (peso, cursiva, subrayado fino), nunca colores; el botón
  de copiar vive en una franja propia del bloque.
- **Imágenes remotas**: una imagen `https:` en el Markdown del asistente no se pide al mostrarse
  (sería un canal para sacar datos en la URL): queda un marcador con filete de puntos, el host y
  el texto alternativo, y "Cargar imagen" la trae, una por una y sin recordarlo al recargar; las
  de `/api/attachments/…` se ven enseguida.
- **Errores** siempre en la página: avisos con filete de acento junto al compositor, con la acción
  que corresponde (seguir el turno, elegir modelo, cambiar a un modelo sugerido, reintentar, continuar tras confirmar el brief).

## Versiones (Tarea 16)

Muestras a 2x en claro y oscuro: `versions-linear-*.png` (historial lineal), `versions-forks-*.png`
(una rama desplegada y un brote), `versions-nested-*.png` (rama de una rama) y
`versions-compare-*.png` (se regeneran con `npx tsx scripts/versions-screenshots.ts`).

- **Consola con secciones**: la cabecera es común a todas las pantallas. Después de la marca, las
  secciones (`Chat · Versiones`) en versalitas condensadas separadas por filetes; la actual lleva el
  filete de acento debajo, como la etapa en la boleta. A la derecha, deshacer/rehacer (también
  Ctrl/Cmd+Z y Shift+Ctrl/Cmd+Z fuera de los campos de texto), en el chat el id del borrador como
  enlace al árbol, y **Publicar**, que siempre pasa por un diálogo que nombra la versión que queda en
  línea y la que reemplaza. La conversación vive en la consola: un turno sigue al cambiar de
  pantalla y el árbol se actualiza con cada versión nueva.
- **El árbol son pruebas sucesivas de un pliego**, en cronología vertical (lo más nuevo arriba),
  dibujado en SVG detrás de las filas. El **tronco** (raíz → borrador) es un filete de tinta de
  3.5 px en el carril 0; las **ramas** salen de su versión de origen con un codo curvo en filete
  fino; lo **deshecho** (camino de rehacer) sigue el tronco por encima del borrador en puntos y con
  la fila atenuada y rotulada «deshecho».
- **Brotes**: una rama plegada es una fila corta con filete de trazos, justo encima de su origen,
  unida por un codo punteado y una marca ⊕: «RAMA PLEGADA · N VERSIONES», el resumen de la más
  nueva y su hora. Tocarla la despliega (la rama toma el primer carril libre a la derecha y sus
  propias bifurcaciones son brotes); «− Plegar rama» o la tecla `-` la vuelven a plegar. Lo
  desplegado se recuerda en el navegador. Las filas y los filetes nuevos entran con una animación
  corta (0 con movimiento reducido).
- **Marcas de registro** (círculo con cruz) en lugar de puntos: el borrador en acento con trazo
  grueso, el publicado lleno de acento, con errores con anillo de trazos. El estado siempre va
  además escrito en sellos en la fila: BORRADOR (discontinuo), PUBLICADO (lleno), FIJADO (filete),
  CON ERRORES (rayado), ARCHIVADA.
- **Filas**: miniatura real (iframe aislado con su token, dibujado a 1280 px y reducido), id en
  mono, sellos, resumen, hora relativa y archivos. Una miniatura se monta solo cerca de la vista y
  como mucho 8 a la vez; las demás son un cuadro de prueba tachado con el id. Con la columna
  angosta (comparando) la miniatura se achica y los textos se cortan con elipsis.
- **Panel de la versión**: papel hundido a la derecha, antetítulo `VERSIÓN <id>`, resumen grande,
  fecha, archivos y nivel de bifurcación, acciones (Ir aquí, Publicar, Fijar, Comparar con…,
  Archivar rama), selector de página y la vista grande usable.
- **Comparar**: «Comparar con…» deja un aviso fijo arriba del árbol hasta elegir la otra versión.
  Dos cuadros lado a lado marcados A (la más vieja) y B, un solo selector de página para los dos y
  debajo tres columnas en mono: agregados (+), quitados (−, tachados con filete de acento) y
  cambiados (~).
- **Límites**: al llegar al máximo de ramas vivas (en un turno o en «Usar esta») se abre un diálogo
  con las ramas archivables (resumen, edad, cuántas versiones archiva) y, una vez archivada, un
  «Reintentar». Compactar el historial pide confirmación con el conteo exacto antes de borrar.
- **Teclado**: el árbol es `role="tree"` plano con `aria-level` y foco itinerante: ↑ ↓ recorren la
  línea, ← → saltan entre una rama (o brote) y su origen, Enter elige o despliega, `-` pliega.

## Contenido, envíos, archivos y ajustes (Tarea 17)

Muestras a 2x: `content-light.png`, `content-dark.png`, `submissions-light.png`, `files-light.png`,
`settings-light.png` (se regeneran con `npx tsx scripts/work-screenshots.ts`).

- **Pantallas de trabajo** (`ui/Work.tsx`): la boleta de siempre con el nombre de la sección y los
  datos en mono (borrador, conteos) y una mesa en dos: un **índice** con filete de tinta a la
  derecha (colecciones, formularios, archivos o secciones de ajustes; el renglón actual con la barra
  de acento y `aria-current`) y la **hoja** sobre la retícula.
- **Libros de registro**, no grillas de tarjetas: la tabla de proveedores con id en mono, filetes
  finos entre filas y acciones discretas a la derecha. Una colección vacía es la tabla con su
  cabecera y un renglón «Sin entradas todavía», con «+ Agregar entrada» arriba.
- **Editar una entrada** abre el formulario dentro de la tabla, en papel hundido bajo la fila (que
  queda marcada con la barra de acento): un campo por tipo del esquema — texto, número, fecha,
  imagen y URL en mono, casilla para sí/no, y `richtext` como el código Markdown/HTML tal cual en un
  área de texto. Guardar dice que crea una versión y que Deshacer la revierte; un requerido vacío o
  un valor inválido se marca en su campo; con un turno en curso, un aviso y nada se guarda.
- **Envíos**: lo que escribió un visitante se muestra como texto plano, con saltos de línea, nunca
  como HTML, Markdown ni enlace. NUEVO (sello discontinuo) / LEÍDO (sin filete): el estado se lee,
  no depende del color. Borrar pasa por un diálogo; 50 por página.
- **Archivos**: solo lectura; el código en un `<pre>` con filete, en mono. Las imágenes del sitio se
  muestran por la vista previa aislada (token por versión), sobre un damero de retícula.
- **Ajustes**: secciones numeradas A–E (sitio, claves, modelos, historial, cuenta), cada una guarda
  por su cuenta y confirma con «Guardado» en mono. Los avisos de bifurcación (chat y contenido)
  llevan a «Ajustes → Historial» (`/settings#settings-history`).

## Responsive

De 320 px a pantallas anchas, sin scroll horizontal de la página: lo que es ancho de por sí (la
boleta del chat, la tira de índices, el código de un archivo) se desplaza dentro de su caja o se
reacomoda. Mismo estilo de casa en todos los anchos: filetes, esquinas rectas, nada de tarjetas ni
sombras. Muestras a 2x en 390 × 844: `phone-chat-light.png`, `phone-chat-dark.png`,
`phone-chat-preview-light.png`, `phone-versions-light.png`, `phone-content-light.png`,
`phone-settings-light.png` (se regeneran con `npx tsx scripts/responsive-screenshots.ts`; con
`--all <dir>` saca todas las pantallas en los cuatro anchos e imprime la auditoría).

**Cortes** (constantes en `ui/breakpoints.ts`; los mismos números en `styles/app.css`):

| Corte | Qué cambia |
| --- | --- |
| ≤ 1360 px | La cabecera esconde los datos secundarios. |
| ≤ 1100 px | Las secciones bajan a su propio renglón bajo la cabecera. |
| ≤ 900 px (`NARROW`) | Chat en pestañas; Versiones muestra árbol o versión; índices en tira horizontal; comparar apila A sobre B. |
| ≤ 640 px (`PHONE`) | Secciones en un menú; una columna; libros de registro en renglones rótulo/valor. |
| ≤ 400 px | El logotipo queda solo como signo (el nombre sigue para lectores de pantalla). |
| `pointer: coarse` | Objetivos de 44 × 44 (`--control-h`), nada que solo aparezca con hover. |

- **Un solo árbol.** Los cortes cambian CSS y atributos (`useMedia` solo para `role`, `data-*` y
  foco), nunca montan otro componente: girar o achicar la ventana no desmonta el chat ni pierde el
  texto o los adjuntos del compositor. El chat sigue montado (oculto e `inert`) en las otras
  secciones.
- **Chat angosto:** un `tablist` «Vista del chat» con Conversación (por defecto) y el panel de la
  etapa (Brief, Propuestas o Vista previa), con flechas, Inicio y Fin. El compositor queda siempre
  al pie de la conversación; el sello «En curso» se ve desde cualquiera de las dos pestañas. Buscar
  se abre con su botón. La boleta es un renglón: la etapa y un botón con el modelo actual
  (`aria-expanded`) que despliega modelo, esfuerzo, búsqueda web y acciones; nada se desplaza a lo
  ancho. En el teléfono cada barra arriba de la conversación mide lo que su control (sin relleno
  vertical). La vista previa oculta guarda su último tamaño: volver a ella no la recarga.
- **Versiones angosto:** primero el árbol; elegir una versión muestra su ficha con «← Árbol» para
  volver (el foco va al título y vuelve al renglón). Los diálogos caben en la pantalla
  (`max-height` en `dvh`) y desplazan su cuerpo, con el pie siempre visible.
- **Menú de secciones** (≤ 640 px): un botón con el nombre de la sección actual
  (`aria-expanded`, `aria-controls`), las seis secciones en dos columnas; Escape cierra y devuelve
  el foco.
- **Libros de registro** (`ledger-stack`): en teléfono cada fila es un bloque con el rótulo de la
  columna (`data-label`) a la izquierda y todo lo de la celda a la derecha. Llevan roles explícitos
  (`table`, `rowgroup`, `row`, `columnheader`, `rowheader`, `cell`): `display: block/grid` borra la
  semántica de tabla en WebKit.
- **Borrador con errores:** bajo la cabecera, en todas las pantallas, un aviso «Con errores» con
  cuántos son, el primero en mono (dos renglones en el teléfono), por qué Publicar está apagado y
  dónde arreglarlo («Ir al chat», «Ver en Versiones», que abre esa versión con su lista de errores).
  Publicar apagado nunca se explica solo con un `title`: si ya está publicada, dice «Publicada».
- **Tacto:** campos a 16 px en pantallas chicas o con dedo (iOS no hace zoom); acciones que en
  escritorio aparecen al pasar el mouse están siempre visibles sin hover.
- **Viewport:** `width=device-width, initial-scale=1, viewport-fit=cover,
  interactive-widget=resizes-content`; alturas en `dvh`/`svh`, nunca `100vh`; márgenes con
  `env(safe-area-inset-*)`. El teclado achica el viewport y el compositor queda arriba de él
  (verificado en emulación de Chromium, no en un iPhone real).
- **Vista previa:** Escritorio (1280), Tableta (768) y Móvil (390). Si el dispositivo no entra en
  el panel, se dibuja a su ancho real y se achica, con la escala anotada en mono
  («1280 px · a 49 %»). El mismo selector está en la vista grande de una propuesta.
- **Prueba:** `tests/e2e/responsive.spec.ts` recorre cada pantalla a 320 × 640, 390 × 844,
  768 × 1024 y 1280 × 800 con la auditoría de `tests/e2e/audit.ts`: scroll horizontal de la página
  y de las columnas principales (`.work-main`, `.chat-pane`, la transcripción, las dos columnas de
  Versiones, el cuerpo de un diálogo), elementos fuera de pantalla que no estén dentro de un
  desplazador horizontal pensado como tal (tabla, código, tira de índices, navegación, miniatura,
  vista previa) o de un recorte a propósito, objetivos < 44 px con dedo, cosas solo con hover y
  campos < 16 px. Una prueba ensancha un título a 900 px y confirma que la auditoría lo marca.
