import { useEffect, useState } from 'react'

/**
 * Cortes de la consola. Los mismos números están escritos en `styles/app.css` (las media queries no
 * leen variables); si cambia uno, cambia en los dos lados. Ver «Responsive» en docs/design/console.md.
 *
 * - `PHONE` (≤ 640 px): teléfono. Cabecera en dos renglones, secciones en un menú, una sola columna.
 * - `NARROW` (≤ 900 px): teléfono o tableta en vertical. El chat pasa a pestañas (conversación o
 *   panel), Versiones muestra el árbol o la versión elegida, los índices se vuelven una tira.
 * - `COARSE`: puntero grueso (dedo). Objetivos de 44 × 44 y nada que dependa del hover.
 */
export const PHONE = '(max-width: 640px)'
export const NARROW = '(max-width: 900px)'
export const COARSE = '(pointer: coarse)'

/**
 * Si la media query se cumple ahora, y se actualiza al girar o cambiar el tamaño. Solo para atributos
 * y foco: nunca para montar un árbol distinto (un cambio de ancho no puede desmontar el chat).
 */
export function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const list = matchMedia(query)
    const update = () => setMatch(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return match
}
