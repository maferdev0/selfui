# Consola de selfui — sistema visual

Referencia: el lenguaje de diseño **Geist** (tipografía Geist, escala de grises neutra, filetes de
1 px, esquinas suaves). La consola es una herramienta de trabajo diario: blanco o negro puros,
información densa y alineada, color solo donde hay un estado que leer. Todo sale de
`src/web/styles/tokens.css`; `styles/app.css` solo arma componentes con esos tokens.

Muestras (2x, se regeneran con los scripts de `scripts/`, ver cada sección):
`install-light.png`, `login-light.png`, `recover-light.png`, `recover-dark.png`,
`console-sample-{light,dark}.png` (`npx tsx scripts/design-screenshots.ts`).

## Estructura

- **Páginas de entrada** (`ui/Sheet.tsx`: instalar, acceso, puesta en marcha): barra superior de
  56 px con el logo y `selfui`; debajo, tres columnas centradas (pasos · columna principal de
  40 rem · notas en gris). Por debajo de 1100 px las notas pasan bajo la columna; por debajo de
  720 px los pasos son una fila. Instalar y entrar siguen el idioma y el tema del navegador, sin
  selector; la puesta en marcha ya usa lo elegido en Ajustes.
- **Acceso y recuperación** (`routes/Login.tsx`): usuario y contraseña; debajo de **Entrar**, la
  acción de texto «Olvidé mi contraseña» cambia en la misma pantalla al formulario **Recuperar el
  acceso**: el comando que genera la clave en mono con botón de copiar (toast «Texto copiado»),
  clave de recuperación, contraseña nueva, **Guardar y entrar** y «Volver a entrar». Al cambiar de
  formulario el foco va al primer campo. El usuario nunca se completa ni se muestra antes de entrar
  (la única pista es el toast tras recuperar: «Tu usuario es …»). Los errores del acceso son
  distintos y en texto: credenciales incorrectas (el foco vuelve a la contraseña, seleccionada),
  demasiados intentos con los minutos que faltan (del `Retry-After` del servidor) y servidor
  inalcanzable. La instalación pide repetir la contraseña.
- **Consola** (`routes/Console.tsx`, `ui/Sidebar.tsx`): una **barra lateral** a la izquierda (logo y
  nombre del sitio, que es el `h1`; las cinco secciones con ícono y rótulo: Chat, Versiones,
  Contenido, Envíos, Archivos; y al pie, **Ver el sitio** (otra pestaña; aparece con la primera
  versión) y debajo, en una fila, **Cerrar sesión** a la izquierda y el
  **engranaje de Ajustes** a la derecha: `aria-label` y `title` «Ajustes», y con Ajustes abierto
  `aria-current` con fondo y filete, no solo color). La actual: fondo del color de la
  página, filete y peso 500, con `aria-current`. Se **pliega** a una columna de íconos (botón con
  `aria-expanded`; cada sección con `aria-label` y `title`) y se recuerda en `localStorage`
  (`selfui.sidebar`); plegada, «Cerrar sesión» y el engranaje quedan apilados como íconos con
  `title`. A la derecha, el área principal: una **barra de arriba** de 48 px con deshacer/rehacer,
  el borrador y **Publicar** (botón primario); los avisos; y la pantalla. La barra de arriba nunca se
  dibuja vacía: sin versiones (brief, propuestas) no existe y la pantalla empieza arriba de todo; en
  un teléfono está siempre, con el botón del menú y el nombre. No hay barra de abajo.
- **Un solo desplazador.** La consola mide exactamente el viewport (`100dvh`, con `100vh` de
  respaldo), `html` y `body` no se desplazan y cada pantalla tiene una sola columna con scroll (más
  lo que se desplaza de por sí: transcripción, código, árbol, tablas, diálogos). La consola, el área
  principal, las columnas y `.table-scroll` son `position: relative`: un `position: absolute` sin
  ancestro posicionado (los `.sr-only` de una tabla) se ubicaba contra el documento y lo estiraba;
  era la segunda barra de Ajustes que, al llegar al final, corría todo hacia arriba. En Ajustes el
  índice es una columna fija al lado de la hoja; no tiene scroll propio mientras entra. Muestras:
  `settings-bottom-{1920,1280}-{expanded,collapsed}-dark.png` (`npx tsx scripts/work-screenshots.ts`).
- **Sin explicaciones en la interfaz.** Rótulos, valores, acciones, estado real, errores y
  validación; una frase de consecuencia solo en confirmaciones destructivas y un renglón en los
  estados vacíos. Lo que explica por qué la interfaz hace algo vive en este documento y en el
  README, no en pantalla.

## Tipografía

| Uso | Fuente | Detalle |
| --- | --- | --- |
| Interfaz, títulos, texto | **Geist** (variable, 100–900) | Base 14 px. Pesos 400 / 500 / 600. Títulos con tracking negativo: −0.02 em (h3, títulos de fila) y −0.035 em (h1, h2). |
| Código, ids, metadatos | **Geist Mono** (variable) | Ids de versión, horas, tamaños, rutas, nombres de herramientas, código. Todo lo que es dato. |

Las dos son SIL OFL y se instalan desde npm (`@fontsource-variable/geist`,
`@fontsource-variable/geist-mono`); Vite las empaqueta con hash en `dist/web/assets`, sin CDN.

Escala (`--text-*`, rem a 16 px): 12 xs · 13 sm (mono) · **14 base** · 16 md · 20 lg · 24 xl ·
32 2xl. Interlineado 1.2 en títulos, 1.43 en la interfaz, 1.6 en texto corrido y código.

## Color

Escala de grises de Geist, en espejo entre claro y oscuro. **Los grises claros nunca son texto.**

| Token | Claro | Oscuro | Uso · contraste sobre el fondo |
| --- | --- | --- | --- |
| `--bg` | `#fff` | `#000` | fondo |
| `--bg-subtle` | `#fafafa` | `#111` | paneles laterales, código, pie de diálogos, cabecera de tabla |
| `--bg-hover` | `#f2f2f2` | `#1a1a1a` | fila o control bajo el puntero, segmento elegido, globo de la persona |
| `--fg` | `#000` | `#fff` | texto · 21:1 |
| `--fg-2` | `#444` | `#999` | texto secundario · 9.7 / 7.4 |
| `--fg-3` | `#666` | `#888` | metadatos, ayudas, rótulos · 5.7 / 5.9 (5.1 / 4.9 sobre `--bg-hover`) |
| `--gray-4` | `#888` | `#666` | **solo no-texto**: borde de campos (3.5 / 3.7, WCAG 1.4.11), deshabilitado |
| `--gray-5` | `#999` | `#444` | **solo decoración**: líneas del árbol, puntos neutros |
| `--border` | `#eaeaea` | `#333` | filetes de 1 px |
| `--blue` / `--blue-text` | `#0070f3` / `#0060d1` | `#3291ff` / `#52a8ff` | foco, puntos, nodo publicado / enlaces y texto azul (5.2 sobre su tinte; 7.0 en oscuro) |
| `--red` / `--red-text` | `#e00` / `#c50000` | `#f33` / `#ff5c5c` | punto y borde de error / texto de error (5.5 sobre su tinte; 6.1 en oscuro) |
| `--amber` | `#f5a623` | `#f5a623` | **solo puntos**: en curso, borrador, nuevo |
| `--green` | `#0cce6b` | `#0cce6b` | **solo puntos**: guardado, listo, herramienta hecha |

Todo texto cumple AA (4.5:1) en los dos temas, también sobre los tintes azul y rojo; los bordes de
los campos, 3:1. El azul y el rojo puros (`#0070f3`, `#e00`) dan 4.5 sobre blanco pero no sobre
`#fafafa`: por eso el texto usa las variantes `-text`.

## Forma

- **Esquinas**: 4 px en piezas chicas (código en línea, segmentos), **6 px** en botones y campos,
  **8 px** en paneles, tablas, tarjetas y menús, **12 px** en diálogos, el compositor y las
  tarjetas grandes (brief, propuestas); **pills** totalmente redondeadas para los estados.
- **Sombras**: solo en lo que flota (diálogos, menús) y una sombra de 1 px en la vista previa, el
  brief y el compositor. Lo demás es plano, separado por filetes.

## Componentes (`ui/` y `styles/app.css`)

- **Botones**: 32 px de alto (44 con dedo), peso 500, radio 6. *Primario*: tinta llena con el
  texto del color del fondo (negro en claro, blanco en oscuro). *Secundario*: fondo con borde de
  1 px; al pasar, gris y borde más oscuro. *Terciario* (`quiet`): solo texto gris, con fondo gris
  al pasar. Deshabilitado: fondo `--bg-subtle`, texto `--gray-4`. En el compositor, botones en pill.
- **Campos**: 40 px, borde `--gray-4`, radio 6; al enfocar, borde de tinta y anillo azul de 2 px.
  Rótulo arriba (13 px, 500), ayuda abajo en gris, error en rojo con ✕ y borde rojo. Etiqueta real,
  `aria-describedby`, `aria-invalid`.
- **Contraseña** (`PasswordField` en `ui/Field.tsx`, en instalar, entrar, recuperar y Ajustes):
  el campo con un botón de ojo pegado a la derecha, un cuadrado del alto del campo (44 px con
  dedo). Es un botón de alternar: nombre fijo «Mostrar contraseña» y `aria-pressed`; el `title`
  dice «Ocultar contraseña» mientras se ve; `type="button"`, nunca envía. Mientras Bloq Mayús está
  activado, debajo del campo el texto «Bloq Mayús está activado.» (en `--fg-2`, enlazado con
  `aria-describedby`); desaparece al soltarlo o al salir del campo.
- **Comando** (`.command`): caja `--bg-subtle` con borde, el comando en Geist Mono que se corta en
  cualquier punto antes que desbordar (320 px) y el botón de copiar a la derecha.
- **Control segmentado** (idioma, tema, dispositivo): grupo con borde y 2 px de aire; el
  segmento elegido lleno de gris con un borde interior de 3:1 y peso 500. Son radios nativos:
  flechas del teclado.
- **Pills de estado** (`ui/Stamp.tsx`): punto de color + **el estado escrito**. Borrador, en curso,
  nuevo y pruebas en ámbar; guardada, fijado y visible en verde; **Publicado** en azul con tinte;
  **Con errores** en rojo con tinte; sin clave, leído y archivada con el punto hueco. El color nunca
  es la única señal.
- **Tabla**: borde de 1 px redondeado a 8, cabecera en `--bg-subtle` con rótulos grises de 13 px,
  filas de 52 px separadas por filetes, acciones terciarias a la derecha. La fila en edición queda
  en gris con una barra de tinta a la izquierda y el formulario abierto debajo.
- **Avisos**: caja de radio 8 con borde; los errores con tinte rojo, borde rojo suave y el rótulo
  con punto rojo («Con errores», «Problema»). Los errores con `role="alert"`.
- **Diálogo**: `<dialog>` nativo centrado, radio 12, sombra y velo; título de 20 px; las acciones en
  una franja al pie sobre `--bg-subtle`. El cuerpo se desplaza y el pie queda a la vista.
- **Vacío**: panel con borde y el texto centrado en gris.
- **Código y archivos**: bloque en `--bg-subtle` con borde, radio 8 y Geist Mono; resaltado sobrio
  (palabras clave en azul, cadenas y atributos en gris, comentarios en itálica).
- **Logo**: el cuadrado redondeado de selfui (`src/web/public/logo-*.png`, `favicon.ico`,
  `apple-touch-icon.png`), como `<img>` decorativo (`Logo` en `ui/icons.tsx`); el nombre va al lado
  en texto. Fuera del cuadrado es transparente, sin halo sobre fondo oscuro.
- **Íconos**: trazos de 1.5 px a 16 px en `currentColor` (`ui/icons.tsx`); un botón de solo ícono
  (`.icon-btn`) lleva siempre `aria-label` y `title`.
- **Números en círculo** (pasos de la instalación, etapas del chat): `inline-flex` centrado,
  `line-height: 1` y cifras tabulares; `--digit-nudge` (1 px) baja la cifra porque Geist la dibuja
  apenas alta. Medido a 2x en claro y oscuro: el mismo aire arriba y abajo.
- **Menú contextual** (`ui/ContextMenu.tsx`): caja de radio 8 con la sombra de menú, renglones de
  32 px (44 con dedo) con ícono gris. `role="menu"`, el primer ítem con foco, flechas, Inicio/Fin,
  Enter; Escape, tocar afuera, desplazar o cambiar el tamaño lo cierran; siempre dentro del
  viewport.
- **Aviso breve** (`ui/Toast.tsx`): una pill en tinta llena arriba al centro, bajo la barra de
  arriba, ≈ 2 s; los errores en rojo. La región (`role="status"`, `aria-live="polite"`) existe
  siempre y nunca toma el foco. Lo usan copiar un mensaje, copiar un bloque de código y «Copiar»
  del menú contextual.

## Movimiento

100 ms en colores de controles, 180 ms al abrir un diálogo (aparece con una escala de 0.98), filas
nuevas del árbol que entran 8 px y líneas que se dibujan. Con `prefers-reduced-motion`, todo a 0
(también el pulso del punto de una herramienta en curso y el cursor del texto en vivo).

## Accesibilidad

Anillo de foco azul de 2 px con 2 px de separación en todo lo enfocable (en campos, el anillo va
pegado al borde); contraste AA en ambos temas; el estado siempre escrito; todo operable con
teclado; `lang` del documento sigue al idioma elegido.

## Tema e idioma

Se eligen en **Ajustes → Apariencia** (Auto/Claro/Oscuro; Español/English), no en una barra.

- Tema: sigue a `prefers-color-scheme` mientras está en Auto; Claro/Oscuro se guardan en
  `localStorage` (`selfui.theme`) y se aplican antes del primer render desde el bundle (la CSP no
  permite script en línea).
- Idioma: el elegido en Ajustes (`selfui.locale`, en este navegador); si no hay, `settings.locale`.
  Antes de entrar (instalar, acceso), el del navegador (`navigator.languages`: español si lo pide,
  si no inglés) y el tema del sistema, ignorando lo guardado.

## Chat

Muestras a 2x en claro y oscuro: `chat-brief-*.png`, `chat-brief-card-*.png`, `chat-proposals-*.png`,
`chat-build-*.png`, `chat-context-menu-*.png`, `chat-search-*.png`, `chat-toast-*.png`,
`chat-composer-image-*.png`, `chat-sidebar-collapsed-*.png` (`npx tsx scripts/chat-screenshots.ts`,
conversación guionada en el proveedor simulado).

- **Etapa**: arriba de la conversación, un renglón fino con las etapas en círculos (el actual lleno
  de tinta, los hechos con ✓) y, en desarrollo, «Nuevas propuestas» como botón terciario. No hay
  otra barra: las opciones del turno viven en el compositor.
- **Búsqueda web**: siempre activa cuando el modelo la tiene; no hay opción.
- **Resumen del historial**: automático, sin botón (ver el README).
- **Dos columnas**: la conversación (fondo blanco/negro) y, tras un separador de 1 px que se
  arrastra o se mueve con flechas (azul al tomarlo), el panel de la etapa sobre `--bg-subtle`: el
  brief, la galería de propuestas o la vista previa.
- **Transcripción**: una columna centrada de 46 rem. Arriba de cada turno, en una línea, el número
  en mono, quién habla (600), la hora y el modelo en mono gris. **Lo que escribe la persona** va en
  un globo gris de radio 12 alineado a la derecha; **el asistente**, texto plano. Las notas del
  sistema, plegadas. Las acciones de cada mensaje aparecen al pasar (siempre con el dedo).
- **Herramientas**: renglones compactos con borde y radio 8: punto de estado (ámbar con pulso en
  curso, verde hecho, rojo error), el nombre en mono, lo esencial de la entrada en gris y el estado
  escrito a la derecha. Se despliegan (`<details>`) para ver entrada y resultado.
- **Brief para confirmar**: tarjeta de radio 12 con sombra mínima, los campos como lista de rótulo
  y valor, «Está bien» (primario) y «Corregir».
- **Propuestas**: tarjetas con la página real reducida (cada iframe con su token y `sandbox`), su
  número en una pill sobre la miniatura, título, razón, los cuatro ejes en mono y «Usar esta». La
  usada lleva el borde en tinta y la pill «Usada». Por rondas, la más nueva arriba.
- **Compositor**: una caja de radio 12: los adjuntos arriba, el texto, y una fila con el clip
  (Adjuntar archivos), el **modelo** y el **esfuerzo** como selectores compactos (píldora sin
  borde con flecha; el nombre largo se corta con «…») y, a la derecha, **Enviar** (círculo de tinta
  con la flecha) o **Detener** (cuadrado). Al enfocar, la caja toma el anillo azul.
- **Adjuntos**: una imagen es una miniatura de 56 px (URL `blob:` que se revoca al quitarla, al
  enviar o al desmontar) con el progreso encima; otro archivo, un renglón con ícono, nombre y
  tamaño. La × arriba a la derecha (44 × 44 con dedo) se usa con teclado. Subiendo: barra azul al
  pie y el porcentaje; si falla: borde rojo de trazos y el motivo escrito.
- **Buscar**: no hay botón ni campo a la vista. Clic derecho en la conversación abre un menú propio
  con «Buscar» (y «Copiar» si hay texto elegido); Shift + clic derecho, los campos, el compositor y
  la vista previa conservan el menú del navegador. «Buscar» baja una barra desde arriba de la
  conversación (lupa, campo, ×); también la abren Ctrl/Cmd + F con el foco en el chat y, con el
  dedo, mantener apretado 500 ms. Escape o la × la esconden.
- **Imágenes remotas**: una imagen `https:` del Markdown no se pide al mostrarse: queda un marcador
  con borde de trazos, el host y el alt, y «Cargar imagen» la trae; las de `/api/attachments/…` se
  ven enseguida.
- **Errores** siempre en la página: avisos rojos junto al compositor con la acción que corresponde.

## Versiones

Muestras a 2x en claro y oscuro: `versions-linear-*.png`, `versions-forks-*.png`,
`versions-nested-*.png`, `versions-compare-*.png`, `versions-publish-*.png` (el diálogo de
publicar) y `versions-errors-*.png` (borrador con errores) (`npx tsx scripts/versions-screenshots.ts`).

- **El árbol** se dibuja en SVG detrás de las filas, en cronología vertical (lo más nuevo arriba).
  El **tronco** (raíz → borrador) es una línea gris de 2 px en el carril 0; las **ramas** salen de
  su versión de origen con un codo curvo de 1.25 px; lo **deshecho** sigue el tronco en puntos, con
  la fila atenuada y rotulada «deshecho».
- **Nodos**: círculos chicos. El borrador lleno de tinta; el publicado lleno de azul; con errores,
  anillo rojo; los demás huecos con borde gris; el elegido con un anillo exterior. El estado va
  además escrito en pills en la fila (Borrador, Publicado, Fijado, Con errores, Archivada).
- **Filas**: tarjetas con borde y radio 8: miniatura real (iframe aislado, dibujado a 1280 px y
  reducido; las que no están montadas, un cuadro gris con el id), id en mono, pills, resumen,
  hora y archivos. Al pasar, fondo gris; la elegida con borde de tinta.
- **Brotes**: una rama plegada es una fila corta con borde de trazos, unida por un codo punteado y
  una marca ⊕: «Rama plegada · N versiones», el resumen de la más nueva y «Desplegar». «− Plegar
  rama» o la tecla `-` la vuelven a plegar.
- **Panel de la versión**: sobre `--bg-subtle`: «Versión <id>», resumen grande, fecha, archivos y
  nivel de bifurcación, acciones (Ir aquí primario, Publicar, Fijar, Comparar con…, Archivar rama),
  selector de página y la vista grande en una caja redondeada.
- **Comparar**: aviso azul fijo arriba del árbol hasta elegir la otra versión; dos cuadros lado a
  lado marcados A y B en círculos llenos, un selector de página para los dos y debajo tres columnas
  en mono: agregados (+), quitados (−, tachados en rojo) y cambiados (~).
- **Límites y compactar**: diálogos con la lista de ramas archivables en una caja con borde y la
  elegida en gris; compactar pide confirmación con el conteo exacto.
- **Teclado**: `role="tree"` plano con `aria-level` y foco itinerante: ↑ ↓ recorren la línea, ← →
  saltan entre una rama (o brote) y su origen, Enter elige o despliega, `-` pliega.

## Contenido, envíos, archivos y ajustes

Muestras a 2x: `content-light.png`, `content-dark.png`, `submissions-light.png`, `files-light.png`,
`settings-light.png` (`npx tsx scripts/work-screenshots.ts`).

- **Pantallas de trabajo** (`ui/Work.tsx`): la barra de herramientas con el nombre de la sección y
  los datos en mono, y dos columnas: una **lista lateral** (colecciones, formularios, archivos o
  secciones de ajustes; el renglón actual con fondo gris, peso 600 y `aria-current`) y la hoja.
- **Tablas** con borde redondeado: id en mono, acciones terciarias a la derecha. Una colección
  vacía es la tabla con su cabecera y «Sin entradas todavía» centrado.
- **Editar una entrada** abre el formulario dentro de la tabla, sobre `--bg-subtle`, en una grilla
  de dos o tres columnas; un campo por tipo del esquema (texto, número, fecha, imagen y URL en mono,
  casilla para sí/no, `richtext` como código tal cual).
- **Envíos**: lo que escribió un visitante, como texto plano. Nuevo (punto ámbar) / Leído (punto
  hueco). Borrar pasa por un diálogo; 50 por página.
- **Archivos**: solo lectura; el código en un bloque de código. Las imágenes del sitio, sobre un
  damero gris.
- **Ajustes**: secciones con su título (apariencia, sitio, claves, modelos, historial, cuenta);
  apariencia se aplica al instante y el resto guarda cada una por su cuenta. En **Sitio**, «Sitio en
  construcción» es un control Encendido / Apagado con su texto y segundo renglón
  (`settings-site-light.png`); el mismo control está en el diálogo de publicar.

## Responsive

De 320 px a pantallas anchas, sin scroll horizontal de la página: lo que es ancho de por sí (la tira de la lista lateral, una tabla, el código) se desplaza dentro de su
caja o se reacomoda. Muestras a 2x en 390 × 844: `phone-chat-light.png`, `phone-chat-dark.png`,
`phone-chat-preview-light.png`, `phone-chat-menu-light.png` (el cajón abierto), `phone-versions-light.png`, `phone-content-light.png`,
`phone-settings-light.png` (`npx tsx scripts/responsive-screenshots.ts`; con `--all <dir>` saca
todas las pantallas en los cuatro anchos e imprime la auditoría).

**Cortes** (constantes en `ui/breakpoints.ts`; los mismos números en `styles/app.css`):

| Corte | Qué cambia |
| --- | --- |
| ≤ 900 px (`NARROW`) | Chat en pestañas; Versiones muestra árbol o versión; la lista lateral es una tira de pestañas; comparar apila A sobre B. |
| ≤ 640 px (`PHONE`) | La barra lateral es un cajón; la barra de arriba suma el botón de menú y el sitio; deshacer y rehacer, solo flecha; una columna; tablas en renglones rótulo/valor. |
| ≤ 400 px | La barra de arriba esconde el id del borrador. |
| `pointer: coarse` | Objetivos de 44 × 44 (`--control-h`), nada que solo aparezca con hover. |

- **Un solo árbol.** Los cortes cambian CSS y atributos (`useMedia` solo para `role`, `data-*` y
  foco), nunca montan otro componente: girar o achicar la ventana no desmonta el chat ni pierde el
  texto o los adjuntos del compositor. El chat sigue montado (oculto e `inert`) en las otras
  secciones.
- **Chat angosto:** un `tablist` «Vista del chat» con Conversación (por defecto) y el panel de la
  etapa (Brief, Propuestas o Vista previa), pestañas subrayadas como las de las secciones. El
  compositor queda siempre al pie de la conversación; la pill «En curso» se ve desde las dos
  pestañas. Las etapas muestran solo el número (o ✓) de las que no están en curso. El modelo y el
  esfuerzo siguen en el compositor. La vista previa oculta guarda su último tamaño.
- **Versiones angosto:** primero el árbol; elegir una versión muestra su ficha con «← Árbol» para
  volver (el foco va al título y vuelve al renglón). Los diálogos caben en la pantalla
  (`max-height` en `dvh`) y desplazan su cuerpo, con el pie siempre visible.
- **Cajón** (≤ 640 px): el botón de menú (`aria-label` «Abrir menú») saca la barra lateral desde la
  izquierda (`min(18rem, 85vw)`) sobre un velo; es un diálogo modal: el foco entra y queda adentro,
  Escape, la × o el velo lo cierran y devuelven el foco al botón, y la página no se desplaza
  detrás. Cerrado, queda `inert` y fuera de la vista.
- **Tablas apiladas** (`ledger-stack`): en teléfono cada fila es un bloque con el rótulo de la
  columna (`data-label`) a la izquierda y lo de la celda a la derecha. Llevan roles explícitos
  (`table`, `rowgroup`, `row`, `columnheader`, `rowheader`, `cell`): `display: block/grid` borra la
  semántica de tabla en WebKit.
- **Borrador con errores:** bajo la barra superior, en todas las pantallas, un aviso «Con errores»
  con cuántos son, el primero en mono (dos renglones en el teléfono), por qué Publicar está apagado
  y dónde arreglarlo («Ir al chat», «Ver en Versiones»). Publicar apagado nunca se explica solo con
  un `title`: si ya está publicada, dice «Publicada».
- **Tacto:** campos a 16 px en pantallas chicas o con dedo (iOS no hace zoom); acciones que en
  escritorio aparecen al pasar el mouse están siempre visibles sin hover.
- **Viewport:** `width=device-width, initial-scale=1, viewport-fit=cover,
  interactive-widget=resizes-content`; alturas en `dvh`/`svh`, nunca `100vh` solo; márgenes con
  `env(safe-area-inset-*)`. El teclado achica el viewport y el compositor queda arriba de él
  (verificado en emulación de Chromium, no en un iPhone real).
- **Vista previa:** Escritorio (1280), Tableta (768) y Móvil (390). Si el dispositivo no entra en
  el panel, se dibuja a su ancho real y se achica, con la escala anotada en mono
  («1280 px · a 49 %»).
- **Prueba:** `tests/e2e/responsive.spec.ts` recorre cada pantalla a 320 × 640, 390 × 844,
  768 × 1024 y 1280 × 800 con la auditoría de `tests/e2e/audit.ts`: scroll horizontal de la página
  y de las columnas principales, elementos fuera de pantalla que no estén dentro de un desplazador
  pensado como tal, objetivos < 44 px con dedo, cosas solo con hover y campos < 16 px. Además,
  `verticalScroll` revisa cada pantalla de la consola a 1920 × 1080 y los cuatro anchos, con la
  barra abierta y plegada, también después de llegar al final y seguir girando la rueda: el
  documento no se desplaza nada y hay un solo desplazador vertical no previsto.

## Página pública «Sitio en construcción»

`src/server/site/placeholder.html`: solo el texto de Ajustes (y el segundo renglón, si hay),
centrado a lo ancho y a lo alto; sin insignia, estado ni adornos. No usa el estilo de la consola:
pila de fuentes del sistema, claro u oscuro según `prefers-color-scheme`, ningún pedido externo,
desde 320 px. Muestras: `construction-{320,1280}-{light,dark}.png`.
