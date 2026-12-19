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

function CodeBlock({ code, copyLabel, copiedLabel, children }: { code: string; copyLabel: string; copiedLabel: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className="md-code">
      <button type="button" className="md-copy" onClick={copy} aria-live="polite">
        {copied ? copiedLabel : copyLabel}
      </button>
      <pre>{children}</pre>
    </div>
  )
}

export interface MarkdownProps {
  text: string
  copyLabel: string
  copiedLabel: string
}

/** Markdown del chat: GFM, código resaltado con botón de copiar, enlaces a pestaña nueva sin referrer. */
export const Markdown = memo(function Markdown({ text, copyLabel, copiedLabel }: MarkdownProps) {
  const components: Components = {
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
    img: ({ src, alt }) =>
      allowedImage(src) ? (
        <img src={src} alt={alt ?? ''} referrerPolicy="no-referrer" loading="lazy" />
      ) : (
        <span className="md-img-blocked">[{alt || '—'}]</span>
      ),
    pre: ({ node, children }) => (
      <CodeBlock code={textOf(node as HastNode | undefined)} copyLabel={copyLabel} copiedLabel={copiedLabel}>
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
