/** Pocos íconos, de línea, dibujados acá. Decorativos: el texto al lado dice lo que significan. */
const base = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true, focusable: false } as const

/** Marca de registro de imprenta: el signo de la consola. */
export function RegMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" {...base} strokeWidth={1.25}>
      <circle cx="10" cy="10" r="5.5" />
      <path d="M10 1v18M1 10h18" />
    </svg>
  )
}

export function Check({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" {...base}>
      <path d="M2 6.5 4.8 9 10 3" />
    </svg>
  )
}

export function Arrow({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" {...base}>
      <path d="M1 7h11M8 3l4 4-4 4" />
    </svg>
  )
}

export function Cross({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" {...base}>
      <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
    </svg>
  )
}
