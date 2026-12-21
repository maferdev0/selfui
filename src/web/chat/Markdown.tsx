import { useCopy } from '../ui/Toast'
import { memo, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'

interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
}

/**
 * Sin `rehype-raw`: el HTML que escriba el modelo se muestra como texto, no se interpreta ni se
 * descarta en silencio (así se ve qué escribió).
 */
function remarkHtmlAsText() {
  const walk = (node: MdNode) => {
    if (node.type === 'html') node.type = 'text'
    node.children?.forEach(walk)
  }
  return (tree: MdNode) => walk(tree)
}

interface HastNode {
  type: string
  value?: string
  children?: HastNode[]
}
const textOf = (n: HastNode | undefined): string => (!n ? '' : n.type === 'text' ? (n.value ?? '') : (n.children ?? []).map(textOf).join(''))

/** Imágenes del Markdown del asistente: solo adjuntos propios o https. */
export const allowedImage = (src: unknown): src is string => typeof src === 'string' && (src.startsWith('/api/attachments/') || src.startsWith('https:'))

const hostOf = (src: string): string => {
  try {
    return new URL(src).host
  } catch {
    return src
  }
}

/**
 * Imagen https del asistente: no se pide al mostrarse (sería un canal para sacar datos de la
 * conversación en la URL si al modelo le inyectaran instrucciones). Queda un marcador con el host
 * y el texto alternativo; se carga solo cuando el usuario la activa, una por una y sin recordarlo.
 */
function RemoteImage({ src, alt, loadLabel }: { src: string; alt: string; loadLabel: string }) {
  const [load, setLoad] = useState(false)
  if (load) return <img src={src} alt={alt} referrerPolicy="no-referrer" />
  return (
    <span className="md-img-remote">
      <span className="md-img-host">{hostOf(src)}</span>
      {alt ? <span className="md-img-alt">{alt}</span> : null}
      <button type="button" className="md-img-load" onClick={() => setLoad(true)}>
        {loadLabel}
      </button>
    </span>
  )
}

function CodeBlock({ code, copyLabel, copiedLabel, failedLabel, children }: { code: string; copyLabel: string; copiedLabel: string; failedLabel: string; children: ReactNode }) {
  const copy = useCopy({ ok: copiedLabel, failed: failedLabel })
  return (
    <div className="md-code">
      <button type="button" className="md-copy" onClick={() => void copy(code)}>
        {copyLabel}
      </button>
      <pre>{children}</pre>
    </div>
  )
}

export interface MarkdownProps {
  text: string
  copyLabel: string
  /** Toast al copiar un bloque de código, y el de error si no se pudo. */
  copiedLabel: string
  copyFailedLabel?: string
  /** Botón de las imágenes https, que no se cargan solas. */
  loadImageLabel: string
}

/** Markdown del chat: GFM, código resaltado con botón de copiar, enlaces a pestaña nueva sin referrer. */
export const Markdown = memo(function Markdown({ text, copyLabel, copiedLabel, copyFailedLabel = copiedLabel, loadImageLabel }: MarkdownProps) {
  const components: Components = {
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
    img: ({ src, alt }) =>
      !allowedImage(src) ? (
        <span className="md-img-blocked">[{alt || '—'}]</span>
      ) : src.startsWith('/api/attachments/') ? (
        <img src={src} alt={alt ?? ''} referrerPolicy="no-referrer" loading="lazy" />
      ) : (
        <RemoteImage src={src} alt={alt ?? ''} loadLabel={loadImageLabel} />
      ),
    pre: ({ node, children }) => (
      <CodeBlock code={textOf(node as HastNode | undefined)} copyLabel={copyLabel} copiedLabel={copiedLabel} failedLabel={copyFailedLabel}>
        {children}
      </CodeBlock>
    ),
  }
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkHtmlAsText]} rehypePlugins={[rehypeHighlight]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
})
