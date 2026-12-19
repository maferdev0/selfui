/**
 * Capturas de la consola en un teléfono (390×844, a 2x): docs/design/phone-{chat,chat-preview,versions,
 * content,settings}-light.png y phone-chat-dark.png, con un sitio armado por la API sobre el proveedor
 * simulado. Con `--all <carpeta>` además guarda cada pantalla a 320, 390, 768 y 1280 px (a 1x) en esa
 * carpeta, para revisar a mano lo que la prueba responsiva mide.
 * Uso: npx tsx scripts/responsive-screenshots.ts [--all /tmp/capturas]
 */
import { mkdirSync } from 'node:fs'
import { chromium, type Browser, type Page } from '@playwright/test'
import globalSetup from '../tests/e2e/global-setup.js'
import { audit, contextFor, SIZES, type Size } from '../tests/e2e/audit.js'

const PORT = 3105
const ADMIN = `http://admin.localhost:${PORT}`
const SITE = `http://localhost:${PORT}`
const VP = '<meta name="viewport" content="width=device-width, initial-scale=1">'
const allAt = process.argv.includes('--all') ? process.argv[process.argv.indexOf('--all') + 1] : null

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

/** Un sitio responsivo de verdad (lo que el prompt pide): una columna en el teléfono, dos desde md. */
const CSS = `@import "tailwindcss";
@theme { --font-display: Georgia, serif; }
`
const doc = (title: string, body: string) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8">${VP}<title>${title}</title><link rel="stylesheet" href="/assets/site.css"></head>
<body class="bg-[#f4efe4] text-[#1d1a15] font-sans">
<header class="flex flex-wrap items-baseline justify-between gap-3 border-b border-current px-5 py-4 md:px-12"><a href="/" class="font-display text-xl">Estudio Barrios</a>
<nav class="flex gap-1 text-sm"><a class="px-3 py-3" href="/">Obras</a><a class="px-3 py-3" href="/contacto">Contacto</a></nav></header>
<main class="px-5 py-10 md:px-12 md:py-16">${body}</main></body></html>`
const INDEX = doc(
  'Obras',
  `<h1 class="font-display text-[clamp(2.25rem,8vw,5rem)] leading-none">Casas que miran al patio.</h1>
<ul class="mt-10 grid gap-8 md:grid-cols-2">{% for o in collections.obras.entries %}<li class="border-t border-current pt-3"><h2 class="text-lg font-semibold">{{ o.titulo }}</h2><p class="text-sm">{{ o.lugar }} · {{ o.anio }}</p></li>{% endfor %}</ul>`,
)
const proposal = (title: string) => ({
  tool: 'create_proposal',
  input: {
    title,
    rationale: `Porque el brief pide ${title.toLowerCase()}`,
    axes: { typography: `Serif de títulos, ${title}`, structure: 'Una columna que se abre en dos', color: 'Papel y tinta', tone: 'Sobrio' },
    files: [
      { path: 'index.html', content: INDEX },
      { path: 'contacto.html', content: doc('Contacto', '<h1 class="font-display text-4xl">Contacto</h1><form method="post" action="/_forms/contacto" class="mt-6 grid max-w-md gap-3"><input class="border p-3" name="nombre"><input type="hidden" name="_hp"><button class="min-h-11 bg-black px-4 text-white">Enviar</button></form>') },
      { path: 'styles.css', content: CSS },
      { path: '_collections/obras/schema.json', content: JSON.stringify({ label: 'Obras', fields: [{ name: 'titulo', type: 'text', required: true }, { name: 'lugar', type: 'text' }, { name: 'anio', type: 'number' }, { name: 'descripcion', type: 'richtext' }] }) },
      { path: '_collections/obras/entries/casa-patio.json', content: JSON.stringify({ titulo: 'Casa patio', lugar: 'Montevideo', anio: 2021, descripcion: 'Una casa alrededor de un **patio** con higuera.' }) },
      { path: '_collections/obras/entries/galpon-la-paz.json', content: JSON.stringify({ titulo: 'Galpón La Paz', lugar: 'Canelones', anio: 2019 }) },
      { path: '_collections/obras/entries/escuela-rural-12.json', content: JSON.stringify({ titulo: 'Escuela rural n.º 12', lugar: 'Florida', anio: 2023 }) },
      { path: '_forms/contacto.json', content: JSON.stringify({ fields: [{ name: 'nombre', type: 'text', required: true }, { name: 'mensaje', type: 'textarea' }] }) },
    ],
  },
})

interface Shot {
  name: string
  path: string
  before?: (p: Page) => Promise<void>
}
const narrowTab = async (p: Page, name: RegExp) => {
  if (p.viewportSize()!.width <= 900) await p.getByRole('tablist', { name: 'Vista del chat' }).getByRole('tab', { name }).click()
}
const firstNode = (p: Page) => p.getByRole('tree').getByRole('treeitem').first()
const SHOTS: Shot[] = [
  { name: 'chat', path: '/' },
  { name: 'chat-preview', path: '/', before: (p) => narrowTab(p, /Vista previa/) },
  { name: 'chat-menu', path: '/', before: async (p) => { if (p.viewportSize()!.width <= 640) await p.getByRole('button', { name: /Secciones/ }).click() } },
  { name: 'versions', path: '/versions' },
  { name: 'versions-panel', path: '/versions', before: (p) => firstNode(p).click() },
  {
    name: 'versions-compare',
    path: '/versions',
    before: async (p) => {
      await firstNode(p).click()
      await p.getByRole('button', { name: 'Comparar con…' }).click()
      await p.getByRole('tree').locator('[role="treeitem"][aria-selected]').nth(1).click()
    },
  },
  {
    name: 'chat-model',
    path: '/',
    before: async (p) => {
      const toggle = p.locator('.ticket-more-toggle')
      if (await toggle.isVisible()) await toggle.click()
    },
  },
  { name: 'versions-prune', path: '/versions', before: (p) => p.getByRole('button', { name: 'Compactar historial' }).click() },
  { name: 'publish', path: '/', before: (p) => p.getByRole('button', { name: 'Publicar', exact: true }).click() },
  {
    name: 'content',
    path: '/content',
    // La primera entrada abierta y la hoja arriba de todo: el título de la colección y el formulario a la vista.
    before: async (p) => {
      await p.getByRole('button', { name: /Editar casa-patio/ }).click()
      await p.locator('.work-main').evaluate((el) => el.scrollTo(0, 0))
    },
  },
  { name: 'content-table', path: '/content' },
  { name: 'submissions', path: '/submissions' },
  { name: 'files', path: '/files', before: (p) => p.getByRole('navigation', { name: 'Archivos' }).getByRole('button', { name: /index\.html/ }).click() },
  { name: 'settings', path: '/settings' },
  { name: 'settings-models', path: '/settings', before: (p) => p.locator('table.ledger-stack').nth(1).scrollIntoViewIfNeeded() },
]
/** Las cinco del documento de diseño, a 390×844. */
const DOCS = ['chat', 'chat-preview', 'versions', 'content', 'settings']

async function settle(p: Page) {
  await p.evaluate(() => document.fonts.ready)
  await p.mouse.move(0, 0).catch(() => {})
  await p.waitForTimeout(700)
}

async function shoot(browser: Browser, storage: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>, size: Size, shots: Shot[], dir: string, scale: number, theme: 'light' | 'dark', prefix: string) {
  const ctx = await browser.newContext({ ...contextFor(size), deviceScaleFactor: scale, storageState: storage, colorScheme: theme })
  const p = await ctx.newPage()
  for (const s of shots) {
    await p.goto(`${ADMIN}${s.path}`)
    await p.getByRole('heading', { level: 1 }).first().waitFor()
    await s.before?.(p)
    await settle(p)
    const file = `${dir}/${prefix}${s.name}${allAt && dir === allAt ? `-${size.width}` : ''}-${theme}.png`
    await p.screenshot({ path: file })
    const problems = await audit(p, size)
    console.log(`${file}${problems.length ? `\n  ${problems.join('\n  ')}` : ''}`)
  }
  await ctx.close()
}

const teardown = await globalSetup()
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--no-proxy-server'] })
try {
  const base = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const p = await base.newPage()
  await p.goto(`${ADMIN}/api/health`)
  await ok(p, 'POST', '/api/auth/install', { token: process.env.TEST_RESPONSIVE_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })
  await ok(p, 'PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await ok(p, 'PATCH', '/api/settings', { siteName: 'Estudio Barrios', locale: 'es' })
  await script(p, [{ text: 'Hola. Contame para quién es el sitio y qué tiene que lograr.' }])
  await ok(p, 'POST', '/api/chat/start')
  await script(p, [{ tool: 'save_brief', input: { audience: 'Familias y cooperativas que quieren construir', goal: 'Mostrar las obras y conseguir consultas', references: ['estudio.example'], tone: 'Sobrio, cercano' } }, { text: 'Armé el brief. Revisalo y confirmalo.' }])
  await ok(p, 'POST', '/api/chat/send', { text: 'Un estudio de arquitectura en Montevideo. Queremos mostrar obras y recibir consultas.', attachmentIds: [] })
  const storage = await base.storageState()
  if (allAt) {
    mkdirSync(allAt, { recursive: true })
    for (const size of SIZES) await shoot(browser, storage, size, [{ name: 'chat-brief', path: '/' }, { name: 'chat-brief-pane', path: '/', before: (q) => narrowTab(q, /Brief/) }], allAt, 1, 'light', '')
  }
  await ok(p, 'POST', '/api/chat/brief/confirm')
  await script(p, [proposal('Patio'), proposal('Taller'), { text: 'Dos direcciones: Patio y Taller.' }])
  await ok(p, 'POST', '/api/chat/send', { text: 'Dale', attachmentIds: [] })
  if (allAt) for (const size of SIZES) await shoot(browser, storage, size, [{ name: 'chat-proposals', path: '/', before: (q) => narrowTab(q, /Propuestas/) }], allAt, 1, 'light', '')
  const proposals = JSON.parse(await ok(p, 'GET', '/api/proposals')) as { rounds: { proposals: { id: string }[] }[] }
  await script(p, [{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'Seguimos con Patio: armé la portada y la página de contacto.' }])
  await ok(p, 'POST', `/api/proposals/${proposals.rounds[0]!.proposals[0]!.id}/use`)
  const tree = JSON.parse(await ok(p, 'GET', '/api/versions')) as { draftId: string }
  await ok(p, 'POST', `/api/versions/${tree.draftId}/publish`)
  await ok(p, 'PUT', '/api/content/obras/galpon-la-paz', { data: { anio: 2020 } })
  await ok(p, 'PUT', '/api/content/obras/galpon-la-paz', { data: { anio: 2018 } })
  await ok(p, 'POST', '/api/versions/undo')
  await ok(p, 'PUT', '/api/content/obras/casa-patio', { data: { lugar: 'Malvín' } })
  for (const [i, data] of [
    { nombre: 'Lucía Ferreira', mensaje: 'Hola, queremos ampliar una casa en Malvín. ¿Hacen visitas los sábados?' },
    { nombre: 'Cooperativa Las Acacias', mensaje: 'Somos 24 familias buscando estudio para el proyecto ejecutivo.' },
  ].entries()) {
    const res = await p.request.post(`${SITE}/_forms/contacto`, { headers: { 'content-type': 'application/json', accept: 'application/json', 'x-forwarded-for': `10.3.0.${i}` }, data })
    if (res.status() !== 200) throw new Error(`envío: ${res.status()}`)
  }
  const phone = SIZES.find((s) => s.width === 390)!
  const docs = SHOTS.filter((s) => DOCS.includes(s.name))
  await shoot(browser, storage, phone, docs, 'docs/design', 2, 'light', 'phone-')
  await shoot(browser, storage, phone, docs.filter((s) => s.name === 'chat'), 'docs/design', 2, 'dark', 'phone-')
  if (allAt) {
    for (const size of SIZES) await shoot(browser, storage, size, SHOTS, allAt, 1, 'light', '')
    // Al final (rompe el borrador): una página sin meta viewport y el aviso en la cabecera.
    await script(p, [{ tool: 'write_file', input: { path: 'index.html', content: '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Viejo</title></head><body><h1>Viejo</h1></body></html>' } }, { text: 'Cambié la portada.' }])
    await ok(p, 'POST', '/api/chat/send', { text: 'Cambiá la portada', attachmentIds: [] })
    await new Promise((r) => setTimeout(r, 1500))
    const broken: Shot[] = [
      { name: 'draft-errors-content', path: '/content' },
      { name: 'draft-errors-chat', path: '/' },
    ]
    for (const size of SIZES) await shoot(browser, storage, size, broken, allAt, 1, 'light', '')
  }
} finally {
  await browser.close()
  await teardown()
}
