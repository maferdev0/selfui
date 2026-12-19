import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../../src/web/chat/Markdown'

const html = (md: string) => renderToStaticMarkup(<Markdown text={md} copyLabel="Copiar" copiedLabel="Copiado" loadImageLabel="Cargar imagen" />)

describe('Markdown', () => {
  it('Markdown no ejecuta HTML crudo', () => {
    const out = html('Hola <script>alert(1)</script> y <img src=x onerror="alert(2)"> fin')
    // Ni elementos ni atributos: el HTML queda como texto escapado.
    expect(out).not.toContain('<script')
    expect(out).not.toMatch(/<img[^>]*onerror/i)
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(out).toContain('onerror=')
    const block = html('<div onclick="x()">bloque</div>')
    expect(block).not.toContain('<div onclick')
    expect(block).toContain('&lt;div onclick=')
  })

  it('Markdown renderiza tabla, código con resaltado y enlaces con rel=noopener target=_blank', () => {
    const out = html(['| a | b |', '| - | - |', '| 1 | 2 |', '', '```js', 'const x = 1', '```', '', '[sitio](https://example.com)'].join('\n'))
    expect(out).toContain('<table>')
    expect(out).toContain('<td>1</td>')
    expect(out).toMatch(/<code class="[^"]*hljs[^"]*language-js/)
    expect(out).toContain('<span class="hljs-keyword">const</span>')
    expect(out).toMatch(/<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">sitio<\/a>/)
  })

  it('los bloques de código llevan botón de copiar', () => {
    expect(html('```\nnpm i\n```')).toMatch(/<button[^>]*>Copiar<\/button>/)
  })

  it('los adjuntos se ven enseguida; una imagen https no se pide hasta que se active', () => {
    const ok = html('![a](/api/attachments/abc) ![plano del taller](https://img.example/x.png?d=secreto)')
    expect(ok).toMatch(/<img[^>]*src="\/api\/attachments\/abc"[^>]*referrerPolicy="no-referrer"|<img[^>]*referrerPolicy="no-referrer"[^>]*src="\/api\/attachments\/abc"/i)
    // Una imagen remota pedida al mostrarse sería un canal para sacar datos: queda un marcador.
    expect(ok).not.toContain('img.example/x.png')
    expect(ok).toContain('img.example')
    expect(ok).toContain('plano del taller')
    expect(ok).toMatch(/<button[^>]*>Cargar imagen<\/button>/)
  })

  it('imágenes solo de adjuntos o https', () => {
    const blocked = html('![rastreo](http://tracker.example/p.gif) ![otra](/preview/t/n/x.png)')
    expect(blocked).not.toContain('<img')
    expect(blocked).toContain('rastreo')
  })

  it('enlaces peligrosos no quedan como javascript:', () => {
    expect(html('[x](javascript:alert(1))')).not.toContain('javascript:')
  })
})
