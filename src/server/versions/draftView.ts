import { isPage, pageUrl } from '../site/render.js'
import type { VNode } from './store.js'

/** Lo que la consola necesita del borrador: qué mostrar en la vista previa y si tiene errores. */
export function draftView(node: VNode | null) {
  if (!node) return null
  const pages = [...new Set(Object.keys(node.manifest).filter(isPage).map(pageUrl))].sort()
  return { id: node.id, summary: node.summary, createdAt: node.createdAt, hasErrors: node.hasErrors, errors: node.errors, pages }
}
