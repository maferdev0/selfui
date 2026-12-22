import type { ReactNode } from 'react'
/** Pocos íconos, de línea, dibujados acá. Decorativos: el texto o el `aria-label` del control dice lo que significan. */
const base = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const

/** El logo de selfui (PNG en `public/`): decorativo, el nombre va al lado en texto. */
export function Logo({ size = 24 }: { size?: number }) {
  return <img className="logo" src={size > 32 ? '/logo-192.png' : '/logo-64.png'} width={size} height={size} alt="" aria-hidden="true" decoding="async" />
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

/** Íconos de 16 px sobre una grilla de 16. */
function Icon16({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" {...base}>
      {children}
    </svg>
  )
}

export const ChatIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
  </Icon16>
)
export const VersionsIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="6.5" r="1.5" />
    <path d="M4.5 5v6M11.5 8c0 2-2 2.5-7 3" />
  </Icon16>
)
export const ContentIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
    <path d="M5 6h6M5 8.5h6M5 11h3.5" />
  </Icon16>
)
export const InboxIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M2.5 9.5 4 3.5h8l1.5 6v3h-11z" />
    <path d="M2.5 9.5h3.5l.5 1.5h3l.5-1.5h3.5" />
  </Icon16>
)
export const FilesIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M2.5 4.5v8h11v-6.5h-6l-1.5-1.5z" />
  </Icon16>
)
export const GearIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <circle cx="8" cy="8" r="2" />
    <path d="M8 1.75v1.5M8 12.75v1.5M14.25 8h-1.5M3.25 8h-1.5M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06M12.42 12.42l-1.06-1.06M4.64 4.64 3.58 3.58" />
    <circle cx="8" cy="8" r="4.25" />
  </Icon16>
)
export const SignOutIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M9.5 2.5h-6v11h6M7 8h7M11.5 5.5 14 8l-2.5 2.5" />
  </Icon16>
)
export const MenuIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
  </Icon16>
)
/** Panel lateral: abrir o plegar la barra. */
export const SidebarIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M6 2.5v11" />
  </Icon16>
)
export const PaperclipIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M13 7.5 8 12.5a3 3 0 0 1-4.5-4.5l5.5-5.5a2 2 0 0 1 3 3L6.5 11a1 1 0 0 1-1.5-1.5L10 4.5" />
  </Icon16>
)
export const SendIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
  </Icon16>
)
export const SearchIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3.25 3.25" />
  </Icon16>
)
export const CopyIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
  </Icon16>
)
export const FileIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M4 1.75h5l3 3v9.5H4z" />
    <path d="M9 1.75v3h3" />
  </Icon16>
)
export const ChevronDown = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" {...base}>
    <path d="M3 4.5 6 7.5l3-3" />
  </svg>
)
export const EyeIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="2" />
  </Icon16>
)
export const EyeOffIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M6.2 3.8A6.6 6.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a12 12 0 0 1-1.9 2.4M10.1 10.1A2 2 0 0 1 5.9 5.9M4 4.9C2.4 6 1.5 8 1.5 8s2.5 4.5 6.5 4.5c1 0 2-.3 2.8-.7" />
    <path d="M2 2l12 12" />
  </Icon16>
)
/** Sale a otra pestaña. */
export const ExternalIcon = ({ size }: { size?: number }) => (
  <Icon16 size={size}>
    <path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4" />
  </Icon16>
)
