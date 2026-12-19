import type { Deps } from '../app.js'
import { pendingProposalManifests, ProposalStore } from '../proposals/store.js'
import { activeStagings } from '../tree/staging.js'
import type { Manifest, VersionStore } from './store.js'

function checkDepth(depth: number): void {
  if (!Number.isInteger(depth) || depth < 0) throw new Error(`profundidad inválida: ${depth}`)
}

/**
 * Ids que se podarían con `depth`. Se conserva un nodo si está a `depth` niveles o menos
 * de alguna punta no archivada o del borrador, si está en el camino de rehacer del
 * borrador, o si está fijado o es el publicado. `extraManifests` no influye en qué nodos
 * se van (solo en los blobs); se acepta para que la firma coincida con `prune`.
 */
export function prunePreview(store: VersionStore, depth: number, _extraManifests?: () => Manifest[]): string[] {
  checkDepth(depth)
  const { nodes, draftId, publishedId } = store.tree()
  const byId = new Map(nodes.map((v) => [v.id, v]))
  const keep = new Set<string>()
  const keepAncestors = (from: string) => {
    let cur: string | null = from
    for (let d = 0; d <= depth && cur; d++) {
      keep.add(cur)
      cur = byId.get(cur)?.parentId ?? null
    }
  }
  for (const tip of store.tips()) keepAncestors(tip.id)
  if (draftId) keepAncestors(draftId)
  for (const id of store.redoPath()) keep.add(id)
  for (const v of nodes) if (v.pinned) keep.add(v.id)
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
  const ids = prunePreview(store, depth, extraManifests)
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

/**
 * Manifiestos que no son nodos pero cuyos blobs están vivos: propuestas guardadas, propuestas
 * que se están armando y áreas temporales de turnos en curso. Es lo que la ruta de poda pasa
 * como `extraManifests`.
 */
export function liveExtraManifests(deps: Pick<Deps, 'db'>): () => Manifest[] {
  const proposals = new ProposalStore(deps.db)
  return () => [...proposals.manifests(), ...pendingProposalManifests(), ...activeStagings().map((s) => s.pendingManifest())]
}
