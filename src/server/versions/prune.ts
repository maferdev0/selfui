import type { Manifest, VersionStore } from './store.js'

/**
 * Ids que se podarían con `depth`: se conserva un nodo si está a `depth` niveles o menos
 * de alguna punta no archivada, o está fijado, o es el publicado, o es el borrador.
 */
export function prunePreview(store: VersionStore, depth: number): string[] {
  const { nodes, draftId, publishedId } = store.tree()
  const byId = new Map(nodes.map((v) => [v.id, v]))
  const keep = new Set<string>()
  for (const tip of store.tips()) {
    let cur: string | null = tip.id
    for (let d = 0; d <= depth && cur; d++) {
      keep.add(cur)
      cur = byId.get(cur)?.parentId ?? null
    }
  }
  for (const v of nodes) if (v.pinned) keep.add(v.id)
  if (draftId) keep.add(draftId)
  if (publishedId) keep.add(publishedId)
  return nodes.filter((v) => !keep.has(v.id)).map((v) => v.id)
}

/**
 * Poda nodos según `prunePreview` y borra los blobs que no referencia ningún manifiesto
 * de nodo sobreviviente ni de `extraManifests` (p. ej. propuestas de diseño).
 */
export function prune(
  store: VersionStore,
  depth: number,
  extraManifests: () => Manifest[] = () => [],
): { removedNodes: number; removedBlobs: number } {
  const ids = prunePreview(store, depth)
  store.removeNodes(ids)
  const live = new Set<string>()
  for (const v of store.tree().nodes) for (const h of Object.values(v.manifest)) live.add(h)
  for (const m of extraManifests()) for (const h of Object.values(m)) live.add(h)
  let removedBlobs = 0
  for (const h of store.listBlobs()) {
    if (live.has(h)) continue
    store.deleteBlob(h)
    removedBlobs++
  }
  return { removedNodes: ids.length, removedBlobs }
}
