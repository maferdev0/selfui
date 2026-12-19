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

## Para las pantallas siguientes

- Versiones: el tronco es un filete grueso de tinta, las ramas filetes finos; nodos como sellos;
  el publicado lleva el sello lleno de acento.
- Contenido, envíos, archivos: tablas como la de proveedores.
