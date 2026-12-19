import type { ChatState } from './types'

/**
 * Lugar reservado en la cabecera del chat para deshacer, rehacer y publicar (los arma la tarea
 * del árbol de versiones). Recibe el estado de la conversación y si hay un turno en curso.
 */
export function HeaderActions(_props: { state: ChatState | null; running: boolean }) {
  return null
}
