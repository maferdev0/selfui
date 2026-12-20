/** Pocos íconos, de línea, dibujados acá. Decorativos: el texto al lado dice lo que significan. */
const base = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true, focusable: false } as const

/** El signo de selfui: un disco lleno con la cruz de registro calada. */
export function RegMark({ size = 22 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="10" fill="currentColor" />
      <circle cx="10" cy="10" r="4" fill="none" stroke="var(--bg)" strokeWidth="1.5" />
      <path d="M10 3.5v13M3.5 10h13" stroke="var(--bg)" strokeWidth="1.5" />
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
