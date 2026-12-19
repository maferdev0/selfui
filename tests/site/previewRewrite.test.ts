import { describe, it, expect } from 'vitest'
import { rewriteCss, rewriteHtml } from '../../src/server/site/previewRewrite.js'

const P = '/preview/tok/n1'

describe('rewriteCss', () => {
  it('url(/…) sin comillas, con comillas simples o dobles y con espacios', () => {
    expect(rewriteCss('a{background:url(/img/a.jpg)}', P)).toBe(`a{background:url(${P}/img/a.jpg)}`)
    expect(rewriteCss(`a{background:url('/img/a.jpg')}`, P)).toBe(`a{background:url('${P}/img/a.jpg')}`)
    expect(rewriteCss('a{background:url( "/img/a b.jpg" )}', P)).toBe(`a{background:url( "${P}/img/a b.jpg" )}`)
    expect(rewriteCss('@font-face{src:url(/fonts/x.woff2) format("woff2"),URL(/fonts/x.woff)}', P)).toBe(
      `@font-face{src:url(${P}/fonts/x.woff2) format("woff2"),URL(${P}/fonts/x.woff)}`,
    )
  })
  it('@import con ruta absoluta', () => {
    expect(rewriteCss('@import "/css/base.css";', P)).toBe(`@import "${P}/css/base.css";`)
    expect(rewriteCss("@import url('/css/base.css');", P)).toBe(`@import url('${P}/css/base.css');`)
  })
  it('no toca data:, //host, https:, relativas ni lo que ya cuelga del prefijo', () => {
    const untouched = [
      'a{background:url(data:image/png;base64,iVBORw0KGgo=)}',
      "a{background:url('data:image/svg+xml;utf8,<svg xmlns=\"http://www.w3.org/2000/svg\"/>')}",
      'a{background:url(//cdn.example.com/a.jpg)}',
      'a{background:url(https://example.com/a.jpg)}',
      'a{background:url(img/a.jpg)}',
      'a{background:url(../a.jpg)}',
      `a{background:url(${P}/img/a.jpg)}`,
      `a{background:url("${P}/img/a.jpg")}`,
      '@import "https://fonts.googleapis.com/css2?family=Fraunces";',
    ]
    for (const css of untouched) expect(rewriteCss(css, P), css).toBe(css)
  })
  it('es idempotente', () => {
    const once = rewriteCss('a{background:url(/a.jpg)}', P)
    expect(rewriteCss(once, P)).toBe(once)
  })
})

describe('rewriteHtml', () => {
  it('href, src, action y poster absolutos; //host y https no', () => {
    expect(rewriteHtml('<a href="/a">a</a><img src=/b.png><form action=\'/f\'></form><video poster="/p.jpg"></video><a href="//x.com/">x</a><a href="https://x.com/">y</a>', P)).toBe(
      `<a href="${P}/a">a</a><img src=${P}/b.png><form action='${P}/f'></form><video poster="${P}/p.jpg"></video><a href="//x.com/">x</a><a href="https://x.com/">y</a>`,
    )
  })
  it('srcset: cada candidato absoluto, con o sin descriptor', () => {
    expect(rewriteHtml('<img srcset="/a-1x.jpg 1x, /a-2x.jpg 2x,https://x.com/c.jpg 3x" src="/a.jpg">', P)).toBe(
      `<img srcset="${P}/a-1x.jpg 1x, ${P}/a-2x.jpg 2x,https://x.com/c.jpg 3x" src="${P}/a.jpg">`,
    )
    expect(rewriteHtml("<source srcset='/a.webp'>", P)).toBe(`<source srcset='${P}/a.webp'>`)
    expect(rewriteHtml('<link rel="preload" as="image" imagesrcset="/h.jpg 800w, //cdn/h2.jpg 1600w">', P)).toBe(
      `<link rel="preload" as="image" imagesrcset="${P}/h.jpg 800w, //cdn/h2.jpg 1600w">`,
    )
  })
  it('atributo style, también con comillas como entidades', () => {
    expect(rewriteHtml('<div style="background:url(/h.jpg)"></div>', P)).toBe(`<div style="background:url(${P}/h.jpg)"></div>`)
    expect(rewriteHtml('<div style="background:url(&quot;/h.jpg&quot;)"></div>', P)).toBe(`<div style="background:url(&quot;${P}/h.jpg&quot;)"></div>`)
    expect(rewriteHtml(`<div style='background-image:url("/h.jpg")'></div>`, P)).toBe(`<div style='background-image:url("${P}/h.jpg")'></div>`)
    expect(rewriteHtml('<div style="background:url(data:image/gif;base64,R0lGOD)"></div>', P)).toBe('<div style="background:url(data:image/gif;base64,R0lGOD)"></div>')
  })
  it('bloques <style>', () => {
    expect(rewriteHtml('<style media="all">@font-face{src:url("/f.woff2")} .h{background:url(/h.jpg)}</style><p>url(/no)</p>', P)).toBe(
      `<style media="all">@font-face{src:url("${P}/f.woff2")} .h{background:url(${P}/h.jpg)}</style><p>url(/no)</p>`,
    )
  })
  it('lo que ya cuelga del prefijo no se vuelve a prefijar', () => {
    const html = `<a href="${P}/a">a</a><a href="${P}">r</a><img srcset="${P}/a.jpg 1x"><div style="background:url(${P}/h.jpg)"></div>`
    expect(rewriteHtml(html, P)).toBe(html)
  })
})
