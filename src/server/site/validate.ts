import type { Manifest, VersionStore } from '../versions/store.js'
import { FORM_NAME, FORMS_DIR, parseFormDef } from './formDef.js'
import { compileTailwind } from './tailwind.js'
import { isPage, pageUrl, renderContext, renderTemplate, SITE_CSS, type SiteInfo } from './render.js'

/** Archivos que genera selfui (`_derived/…`), no la persona ni el modelo. */
export const isDerived = (p: string) => p === '_derived' || p.startsWith('_derived/')

/**
 * Prepara un manifiesto para `store.commit`: regenera `_derived/site.css` y renderiza
 * todas las páginas. No lanza: los fallos quedan en `errors` (el nodo se marca con errores
 * y no se puede publicar); las colecciones mal formadas quedan en `warnings`.
 */
export async function finalizeManifest(
  store: VersionStore,
  manifest: Manifest,
  site: SiteInfo,
): Promise<{ manifest: Manifest; errors: string[]; warnings: string[] }> {
  const errors: string[] = []
  const warnings: string[] = []
  const out: Manifest = {}
  for (const [p, h] of Object.entries(manifest)) if (!isDerived(p)) out[p] = h

  const files = new Map(Object.entries(out).map(([p, h]) => [p, store.getBlob(h)]))
  try {
    out[SITE_CSS] = store.putBlob(Buffer.from(await compileTailwind(files)))
  } catch (e) {
    errors.push(`styles.css: ${message(e)}`)
  }

  for (const [p, h] of Object.entries(out)) {
    if (!p.startsWith(FORMS_DIR)) continue
    const m = /^_forms\/([^/]+)\.json$/.exec(p)
    if (!m || !FORM_NAME.test(m[1]!)) {
      errors.push(`${p}: nombre de formulario inválido`)
      continue
    }
    const r = parseFormDef(store.getBlob(h).toString('utf8'))
    if ('error' in r) errors.push(`${p}: ${r.error}`)
  }

  const ctx = renderContext(out, store, site, (w) => warnings.push(w))
  for (const path of Object.keys(out).filter(isPage).sort()) {
    try {
      const html = await renderTemplate(ctx, out, store, path, pageUrl(path))
      if (!hasViewport(html)) errors.push(`${path}: ${NO_VIEWPORT}`)
    } catch (e) {
      errors.push(`${path}: ${message(e)}`)
    }
  }
  const sorted: Manifest = {}
  for (const p of Object.keys(out).sort()) sorted[p] = out[p]!
  return { manifest: sorted, errors, warnings }
}

export const NO_VIEWPORT =
  'falta <meta name="viewport" content="width=device-width, initial-scale=1"> en el <head>: sin eso la página no es responsiva (el teléfono la dibuja a 980 px y la achica)'

/**
 * Una página que es un documento completo (`<!doctype html>` o `<html>`) tiene que llevar un meta
 * viewport con `width=device-width`. Se mira el HTML ya renderizado, así cuenta el que llega desde un
 * layout o un parcial; un fragmento (sin doctype ni `<html>`) no es un documento y no se marca. Nada
 * más se revisa del CSS: que el sitio sea responsivo de verdad depende de la regla del prompt.
 */
export function hasViewport(html: string): boolean {
  // Primero los scripts y estilos en línea (su texto no es HTML: un `<!--` o una `<meta>` ahí adentro
  // no cuentan), después los comentarios.
  const text = html.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  if (!/<!doctype\s+html|<html[\s>]/i.test(text)) return true
  for (const tag of text.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag)
    if (attrs.get('name')?.toLowerCase() !== 'viewport') continue
    const content = (attrs.get('content') ?? '').toLowerCase().replace(/\s+/g, '')
    if (content.split(/[,;]/).includes('width=device-width')) return true
  }
  return false
}

/** Atributos de una etiqueta: `a="x"`, `a='x'` o `a=x`, con el nombre en minúsculas. */
function attributes(tag: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of tag.slice(5).matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = m[1]!.toLowerCase()
    if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
