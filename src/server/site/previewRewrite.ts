/**
 * Reescritura de la vista previa: el sitio usa rutas absolutas desde la raíz (`/img/a.jpg`), que en
 * la vista previa tienen que colgar de `/preview/<token>/<id>` (o `/proposal/…`). Solo se tocan
 * rutas que empiezan con una sola `/`: `//host/…`, `https:`, `data:` y lo relativo quedan igual, y
 * una ruta que ya cuelga del prefijo no se vuelve a prefijar. Nunca se usa en el sitio publicado.
 */

/** `/a` → `<prefix>/a`, salvo que ya cuelgue del prefijo. `path` empieza con una sola `/`. */
function prefixed(path: string, prefix: string): string {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`) || path.startsWith(`${prefix}#`) ? path : prefix + path
}

/** Una ruta a reescribir: `/` sin otra `/` detrás. */
const ROOT = String.raw`\/(?!\/)`
/** Comillas en CSS, también como entidades dentro de un atributo HTML. */
const QUOTE = String.raw`"|'|&quot;|&#34;|&#39;|&#x27;`

const CSS_URL = new RegExp(String.raw`(url\(\s*(?:${QUOTE})?\s*)(${ROOT}[^)"'\s&]*)`, 'gi')
const CSS_IMPORT = new RegExp(String.raw`(@import\s+(?:${QUOTE}))(${ROOT}[^"'&]*)`, 'gi')

/** `url(/…)` y `@import "/…"` en CSS (hoja, bloque `<style>` o atributo `style`). */
export function rewriteCss(css: string, prefix: string): string {
  const fix = (_m: string, head: string, path: string) => head + prefixed(path, prefix)
  return css.replace(CSS_URL, fix).replace(CSS_IMPORT, fix)
}

/** Cada candidato de un `srcset` (`url descriptor, url descriptor`). */
function rewriteSrcset(value: string, prefix: string): string {
  return value.replace(/(^|,)(\s*)(\/(?!\/)[^\s,]*)/g, (_m, sep: string, ws: string, path: string) => sep + ws + prefixed(path, prefix))
}

const ATTR_URL = new RegExp(String.raw`(\s(?:href|src|action|poster)=["']?)(${ROOT}[^"'\s>]*)`, 'gi')
const ATTR_SRCSET = /(\s(?:srcset|imagesrcset)=)(?:"([^"]*)"|'([^']*)')/gi
const ATTR_STYLE = /(\sstyle=)(?:"([^"]*)"|'([^']*)')/gi
const STYLE_BLOCK = /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi

/** HTML de la vista previa: atributos con URL, `srcset`, atributos `style` y bloques `<style>`. */
export function rewriteHtml(html: string, prefix: string): string {
  return html
    .replace(STYLE_BLOCK, (_m, open: string, css: string, close: string) => open + rewriteCss(css, prefix) + close)
    .replace(ATTR_URL, (_m, head: string, path: string) => head + prefixed(path, prefix))
    .replace(ATTR_SRCSET, (_m, head: string, dq: string | undefined, sq: string | undefined) =>
      dq !== undefined ? `${head}"${rewriteSrcset(dq, prefix)}"` : `${head}'${rewriteSrcset(sq!, prefix)}'`,
    )
    .replace(ATTR_STYLE, (_m, head: string, dq: string | undefined, sq: string | undefined) =>
      dq !== undefined ? `${head}"${rewriteCss(dq, prefix)}"` : `${head}'${rewriteCss(sq!, prefix)}'`,
    )
}
