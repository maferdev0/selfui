/**
 * Capturas de las pantallas de trabajo (docs/design/{content,submissions,files,settings}-light.png y
 * content-dark.png), a 2x, con un sitio armado por la API sobre el proveedor simulado; y Ajustes
 * desplazado hasta el final a 1920 y 1280 px, con la barra abierta y plegada
 * (docs/design/settings-bottom-{1920,1280}-{expanded,collapsed}-dark.png, a 1x).
 * También Ajustes → Sitio (settings-site-light.png) y la página pública en construcción
 * (construction-{320,1280}-{light,dark}.png).
 * Uso: npx tsx scripts/work-screenshots.ts
 */
import { chromium, type Page } from '@playwright/test'
import globalSetup from '../tests/e2e/global-setup.js'

const PORT = 3103
const ADMIN = `http://admin.localhost:${PORT}`
const SITE = `http://localhost:${PORT}`

type Step = { text: string } | { tool: string; input: unknown }

async function ok(page: Page, method: string, path: string, body?: unknown): Promise<string> {
  const r = await page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
      return `${res.status} ${await res.text()}`
    },
    [method, path, body] as const,
  )
  if (!/^20\d/.test(r)) throw new Error(`${method} ${path}: ${r.slice(0, 200)}`)
  return r.slice(4)
}
const script = (page: Page, steps: Step[]) => ok(page, 'POST', '/api/_test/fake-script', { steps })

const SCHEMA = {
  label: 'Obras',
  fields: [
    { name: 'titulo', type: 'text', required: true },
    { name: 'lugar', type: 'text' },
    { name: 'anio', type: 'number' },
    { name: 'foto', type: 'image' },
    { name: 'destacada', type: 'boolean' },
    { name: 'descripcion', type: 'richtext' },
  ],
}
const ENTRIES: Record<string, Record<string, unknown>> = {
  'casa-patio': { titulo: 'Casa patio', lugar: 'Montevideo', anio: 2021, foto: '/img/casa-patio.jpg', destacada: true, descripcion: 'Una casa alrededor de un **patio** con higuera.' },
  'galpon-la-paz': { titulo: 'Galpón La Paz', lugar: 'Canelones', anio: 2019, foto: '/img/galpon.jpg', destacada: false, descripcion: 'Reciclaje de un galpón ferroviario.' },
  'escuela-rural-12': { titulo: 'Escuela rural n.º 12', lugar: 'Florida', anio: 2023, foto: '', destacada: true, descripcion: 'Aulas abiertas al monte.' },
  'vivienda-cooperativa': { titulo: 'Vivienda cooperativa Covimt', lugar: 'Montevideo', anio: 2017, foto: '', destacada: false, descripcion: '' },
}
const INDEX = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{{ site.name }}</title><link rel="stylesheet" href="/assets/site.css"></head>
<body class="bg-stone-100 text-stone-900">
  <header class="px-10 py-6 border-b border-stone-900">{{ site.name }}</header>
  <main class="px-10 py-12">
    <h1 class="text-6xl font-bold">Obras</h1>
    <ul>
      {% for o in collections.obras.entries %}<li><h2>{{ o.titulo }}</h2><p>{{ o.lugar }} · {{ o.anio }}</p></li>{% endfor %}
    </ul>
  </main>
</body></html>
`
const FORM = { fields: [{ name: 'nombre', type: 'text', required: true }, { name: 'email', type: 'email', required: true }, { name: 'mensaje', type: 'textarea' }] }
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160" viewBox="0 0 240 160"><rect width="240" height="160" fill="#e9e1cf"/><path d="M20 140 L120 40 L220 140 Z" fill="none" stroke="#1c1a16" stroke-width="4"/><rect x="95" y="95" width="50" height="45" fill="#c2361c"/></svg>'

async function capture(p: Page, name: string, themes: ('light' | 'dark')[]) {
  await p.evaluate(() => document.fonts.ready)
  for (const theme of themes) {
    await p.evaluate((t) => { localStorage.setItem('selfui.theme', t); document.documentElement.dataset.theme = t }, theme)
    await p.mouse.move(0, 0)
    await p.waitForTimeout(600)
    await p.screenshot({ path: `docs/design/${name}-${theme}.png` })
  }
  await p.evaluate(() => { localStorage.setItem('selfui.theme', 'light'); document.documentElement.dataset.theme = 'light' })
}

const teardown = await globalSetup()
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--no-proxy-server'] })
try {
  const context = await browser.newContext({ locale: 'es-UY', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const p = await context.newPage()
  await p.goto(`${ADMIN}/api/health`)
  await ok(p, 'POST', '/api/auth/install', { token: process.env.TEST_CONTENT_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })
  await ok(p, 'PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await ok(p, 'PATCH', '/api/settings', { siteName: 'Estudio Barrios', locale: 'es', construction: false })
  await script(p, [{ text: 'Hola.' }])
  await ok(p, 'POST', '/api/chat/start')
  await script(p, [{ tool: 'save_brief', input: { audience: 'Clientes del estudio', goal: 'Mostrar las obras', references: ['estudio.example'], tone: 'Sobrio' } }, { text: 'Brief.' }])
  await ok(p, 'POST', '/api/chat/send', { text: 'Un estudio de arquitectura', attachmentIds: [] })
  await ok(p, 'POST', '/api/chat/brief/confirm')
  await script(p, [
    {
      tool: 'create_proposal',
      input: {
        title: 'Obras',
        rationale: 'Lista',
        axes: { typography: 'Sans', structure: 'Lista', color: 'Papel', tone: 'Sobrio' },
        files: [
          { path: 'index.html', content: INDEX },
          { path: 'styles.css', content: '@import "tailwindcss";\n' },
          { path: 'img/logo.svg', content: SVG },
          { path: '_collections/obras/schema.json', content: JSON.stringify(SCHEMA, null, 2) },
          ...Object.entries(ENTRIES).map(([id, e]) => ({ path: `_collections/obras/entries/${id}.json`, content: JSON.stringify(e, null, 2) })),
          { path: '_forms/contacto.json', content: JSON.stringify(FORM, null, 2) },
        ],
      },
    },
    { text: 'Una.' },
  ])
  await ok(p, 'POST', '/api/chat/send', { text: 'Propuestas', attachmentIds: [] })
  const proposals = JSON.parse(await ok(p, 'GET', '/api/proposals')) as { rounds: { proposals: { id: string }[] }[] }
  await script(p, [{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'Seguimos.' }])
  await ok(p, 'POST', `/api/proposals/${proposals.rounds[0]!.proposals[0]!.id}/use`)
  const tree = JSON.parse(await ok(p, 'GET', '/api/versions')) as { draftId: string }
  await ok(p, 'POST', `/api/versions/${tree.draftId}/publish`)
  await ok(p, 'PUT', '/api/content/obras/galpon-la-paz', { data: { anio: 2020 } })
  const people = [
    { nombre: 'Lucía Ferreira', email: 'lucia@correo.example', mensaje: 'Hola, queremos ampliar una casa en Malvín. ¿Hacen visitas los sábados?' },
    { nombre: 'Martín Suárez', email: 'msuarez@correo.example', mensaje: 'Vi el galpón de La Paz <3. ¿Cuánto lleva un proyecto así?' },
    { nombre: 'Cooperativa Las Acacias', email: 'acacias@correo.example', mensaje: 'Somos 24 familias buscando estudio para el proyecto ejecutivo.' },
  ]
  for (const [i, data] of people.entries()) {
    const res = await p.request.post(`${SITE}/_forms/contacto`, { headers: { 'content-type': 'application/json', accept: 'application/json', 'x-forwarded-for': `10.1.0.${i}` }, data })
    if (res.status() !== 200) throw new Error(`envío: ${res.status()}`)
  }
  const inbox = JSON.parse(await ok(p, 'GET', '/api/submissions?form=contacto')) as { items: { id: number }[] }
  await ok(p, 'PATCH', `/api/submissions/${inbox.items[inbox.items.length - 1]!.id}`, { read: true })

  await p.goto(`${ADMIN}/content`)
  await p.getByRole('row').filter({ hasText: 'galpon-la-paz' }).getByRole('button', { name: /Editar/ }).click()
  await capture(p, 'content', ['light', 'dark'])

  await p.goto(`${ADMIN}/submissions`)
  await p.getByRole('table').waitFor()
  await capture(p, 'submissions', ['light'])

  await p.goto(`${ADMIN}/files`)
  await p.getByRole('button', { name: /index\.html/ }).click()
  await p.getByLabel('Contenido de index.html').waitFor()
  await capture(p, 'files', ['light'])

  await p.goto(`${ADMIN}/settings`)
  await p.getByRole('heading', { name: 'Historial' }).waitFor()
  await p.getByRole('navigation', { name: 'Secciones de ajustes' }).getByRole('button', { name: /Modelos/ }).click()
  await capture(p, 'settings', ['light'])
  await p.getByRole('navigation', { name: 'Secciones de ajustes' }).getByRole('button', { name: 'Sitio' }).click()
  await capture(p, 'settings-site', ['light'])
  await ok(p, 'PATCH', '/api/settings', { construction: true })
  for (const [w, h] of [[320, 640], [1280, 800]] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme })
      const q = await ctx.newPage()
      await q.goto(`${SITE}/`)
      await q.screenshot({ path: `docs/design/construction-${w}-${colorScheme}.png` })
      await ctx.close()
    }
  }
  const storage = await context.storageState()
  await context.close()

  // Ajustes hasta el final, en oscuro, a 1920×1080 y 1280×800, con la barra lateral abierta y plegada:
  // una sola barra de desplazamiento y el engranaje al pie de la barra lateral.
  for (const [w, h] of [[1920, 1080], [1280, 800]] as const) {
    for (const collapsed of [false, true]) {
      const ctx = await browser.newContext({ locale: 'es-UY', viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: 'dark', storageState: storage })
      await ctx.addInitScript((c) => {
        localStorage.setItem('selfui.theme', 'dark')
        if (c) localStorage.setItem('selfui.sidebar', 'collapsed')
        else localStorage.removeItem('selfui.sidebar')
      }, collapsed)
      const q = await ctx.newPage()
      await q.goto(`${ADMIN}/settings`)
      await q.getByRole('heading', { name: 'Cuenta' }).waitFor()
      await q.evaluate(() => document.fonts.ready)
      await q.locator('.work-main').evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await q.mouse.move(w / 2, h / 2)
      await q.mouse.wheel(0, 2000)
      await q.waitForTimeout(400)
      await q.screenshot({ path: `docs/design/settings-bottom-${w}-${collapsed ? 'collapsed' : 'expanded'}-dark.png` })
      await ctx.close()
    }
  }
} finally {
  await browser.close()
  await teardown()
}
