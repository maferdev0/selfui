import type { Manifest, VersionStore } from '../versions/store.js'
import { compileTailwind } from './tailwind.js'
import { isPage, renderContext, renderTemplate, SITE_CSS, type SiteInfo } from './render.js'

const isDerived = (p: string) => p === '_derived' || p.startsWith('_derived/')

/**
 * Prepara un manifiesto para `store.commit`: regenera `_derived/site.css` y renderiza
 * todas las páginas. No lanza: los fallos quedan en `errors` (el nodo se marca con errores
 * y no se puede publicar); las colecciones mal formadas quedan en `warnings`.
 */
export async function finalizeManifest(
  store: VersionStore,
  manifest: Manifest,
  site: SiteInfo = { name: '', url: '' },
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

  const ctx = renderContext(out, store, site, (w) => warnings.push(w))
  for (const path of Object.keys(out).filter(isPage).sort()) {
    try {
      await renderTemplate(ctx, out, store, path, `/${path}`)
    } catch (e) {
      errors.push(`${path}: ${message(e)}`)
    }
  }
  const sorted: Manifest = {}
  for (const p of Object.keys(out).sort()) sorted[p] = out[p]!
  return { manifest: sorted, errors, warnings }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
