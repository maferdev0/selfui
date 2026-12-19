import type { VersionStore, VNode } from '../../src/server/versions/store.js'
import { finalizeManifest } from '../../src/server/site/validate.js'

export const SITE = { name: 'Mafer', url: 'https://mafer.dev' }

/** Guarda los archivos como blobs, corre `finalizeManifest` y confirma el nodo. */
export async function commitSite(store: VersionStore, files: Record<string, string>, parentId: string | null = store.draft()?.id ?? null): Promise<VNode> {
  const manifest: Record<string, string> = {}
  for (const [path, content] of Object.entries(files)) manifest[path] = store.putBlob(Buffer.from(content))
  const fin = await finalizeManifest(store, manifest, SITE)
  return store.commit({ parentId, manifest: fin.manifest, errors: fin.errors, summary: 'test' })
}
