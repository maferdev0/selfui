import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { audit, contextFor, inViewport, SCROLL_SIZES, SIZES, verticalScroll, type Size } from './audit.js'

/**
 * La consola es responsiva: cada pantalla a 320, 390, 768 y 1280 px de ancho, sin desplazamiento
 * horizontal, con su control principal a la vista y, en táctil, objetivos de 44 px. Servidor propio
 * (ver global-setup), así la instalación y la puesta en marcha se ven antes de que existan.
 */
const PORT = process.env.TEST_RESPONSIVE_PORT ?? '3105'
const ADMIN = `http://admin.localhost:${PORT}`
const SITE = `http://localhost:${PORT}`
const VP = '<meta name="viewport" content="width=device-width, initial-scale=1">'

type FakeStep = { text: string } | { tool: string; input: unknown }

test.describe.configure({ mode: 'serial' })
let base: BrowserContext
let page: Page

async function ok(method: string, path: string, body?: unknown): Promise<string> {
  const r = await page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
      return `${res.status} ${await res.text()}`
    },
    [method, path, body] as const,
  )
  expect(r.slice(0, 3), `${method} ${path}: ${r.slice(0, 200)}`).toBe('200')
  return r.slice(4)
}
const script = (steps: FakeStep[], delayMs?: number) => ok('POST', '/api/_test/fake-script', { steps, ...(delayMs ? { delayMs } : {}) })

/** Una pestaña nueva al tamaño pedido; con `session`, con la cookie de la pestaña base. */
async function open(browser: Browser, size: Size, session: boolean): Promise<[BrowserContext, Page]> {
  const ctx = await browser.newContext({ ...contextFor(size), ...(session ? { storageState: await base.storageState() } : {}) })
  return [ctx, await ctx.newPage()]
}

/** Revisa una pantalla ya abierta: lo que `audit` encuentra y el control principal en el viewport. */
async function check(p: Page, size: Size, label: string, primary: Locator) {
  await expect(primary, `${label} @ ${size.name}`).toBeVisible()
  const problems = await audit(p, size)
  const where = await inViewport(p, primary)
  // Blando: una corrida junta todo lo que falla en todas las pantallas y anchos.
  expect.soft([...problems, ...(where ? [`control principal ${where}`] : [])], `${label} @ ${size.name}`).toEqual([])
}

/** Pestañas del chat (solo en angosto): pasar a la conversación o al panel de la etapa. */
const chatTab = (p: Page, name: RegExp) => p.getByRole('tablist', { name: 'Vista del chat' }).getByRole('tab', { name })
async function showPane(p: Page, name: RegExp) {
  if (p.viewportSize()!.width <= 900) await chatTab(p, name).click()
}

const page_ = (title: string, body: string) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8">${VP}<title>${title}</title><link rel="stylesheet" href="/assets/site.css"></head><body><h1>${title}</h1>${body}</body></html>`
const proposal = (title: string) => ({
  tool: 'create_proposal',
  input: {
    title,
    rationale: `Porque el brief pide ${title.toLowerCase()}`,
    axes: { typography: `Tipo ${title}`, structure: 'Una columna', color: 'Tinta y papel', tone: 'Directo' },
    files: [
      { path: 'index.html', content: page_(title, '<ul>{% for o in collections.obras.entries %}<li>{{ o.titulo }} · {{ o.lugar }}</li>{% endfor %}</ul>') },
      { path: 'contacto.html', content: page_('Contacto', '<form method="post" action="/_forms/contacto"><input name="nombre"><input type="hidden" name="_hp"></form>') },
      { path: 'styles.css', content: '@import "tailwindcss";\n' },
      { path: '_collections/obras/schema.json', content: JSON.stringify({ label: 'Obras', fields: [{ name: 'titulo', type: 'text', required: true }, { name: 'lugar', type: 'text' }, { name: 'anio', type: 'number' }, { name: 'descripcion', type: 'richtext' }] }) },
      { path: '_collections/obras/entries/casa-patio.json', content: JSON.stringify({ titulo: 'Casa patio con una higuera en el centro', lugar: 'Montevideo', anio: 2021, descripcion: 'Una casa alrededor de un **patio**.' }) },
      { path: '_collections/obras/entries/galpon-la-paz.json', content: JSON.stringify({ titulo: 'Galpón La Paz', lugar: 'Canelones', anio: 2019 }) },
      { path: '_forms/contacto.json', content: JSON.stringify({ fields: [{ name: 'nombre', type: 'text', required: true }, { name: 'mensaje', type: 'textarea' }] }) },
    ],
  },
})

interface Screen {
  name: string
  path: string
  /** Lo que hay que tocar antes (abrir el panel, un diálogo…). */
  before?: (p: Page) => Promise<void>
  primary: (p: Page) => Locator
}

const composer = (p: Page) => p.getByRole('textbox', { name: 'Mensaje' })
const firstNode = (p: Page) => p.getByRole('tree').getByRole('treeitem').first()

/** Las pantallas de la consola con el sitio ya armado (etapa de desarrollo). */
const SCREENS: Screen[] = [
  { name: 'chat', path: '/', primary: composer },
  { name: 'chat: vista previa', path: '/', before: (p) => showPane(p, /Vista previa/), primary: (p) => p.locator('iframe[title="Vista previa del borrador"]') },
  {
    name: 'chat: vista previa en tableta',
    path: '/',
    before: async (p) => {
      await showPane(p, /Vista previa/)
      await p.getByRole('radio', { name: 'Tableta' }).check()
    },
    primary: (p) => p.locator('iframe[title="Vista previa del borrador"]'),
  },
  {
    name: 'chat: búsqueda',
    path: '/',
    before: async (p) => {
      await p.getByRole('log').click({ button: 'right', position: { x: 40, y: 40 } })
      await p.getByRole('menuitem', { name: 'Buscar' }).click()
    },
    primary: (p) => p.getByRole('button', { name: 'Cerrar la búsqueda' }),
  },
  {
    name: 'chat: imagen adjunta',
    path: '/',
    before: (p) => p.locator('#composer-files').setInputFiles('src/web/public/logo-192.png'),
    primary: (p) => p.getByRole('button', { name: /Quitar logo-192\.png/ }),
  },
  { name: 'versiones', path: '/versions', primary: firstNode },
  { name: 'versiones: panel', path: '/versions', before: (p) => firstNode(p).click(), primary: (p) => p.getByRole('button', { name: 'Comparar con…' }) },
  {
    name: 'versiones: comparar',
    path: '/versions',
    before: async (p) => {
      await firstNode(p).click()
      await p.getByRole('button', { name: 'Comparar con…' }).click()
      await p.getByRole('tree').locator('[role="treeitem"][aria-selected]').nth(1).click()
    },
    primary: (p) => p.getByRole('region', { name: /Comparación/ }).locator('iframe').first(),
  },
  {
    name: 'versiones: compactar',
    path: '/versions',
    before: (p) => p.getByRole('button', { name: 'Compactar historial' }).click(),
    primary: (p) => p.getByRole('dialog').getByRole('button').last(),
  },
  { name: 'publicar (diálogo)', path: '/', before: (p) => p.getByRole('button', { name: 'Publicar', exact: true }).click(), primary: (p) => p.getByRole('dialog').getByRole('button', { name: 'Publicar ahora' }) },
  { name: 'contenido', path: '/content', primary: (p) => p.getByRole('button', { name: '+ Agregar entrada' }) },
  {
    name: 'contenido: editar',
    path: '/content',
    before: (p) => p.getByRole('button', { name: /Editar casa-patio/ }).click(),
    primary: (p) => p.getByRole('form', { name: /casa-patio/ }).getByRole('button', { name: 'Guardar' }),
  },
  { name: 'envíos', path: '/submissions', primary: (p) => p.getByRole('button', { name: 'Marcar leído' }).first() },
  { name: 'archivos', path: '/files', before: (p) => p.getByRole('navigation', { name: 'Archivos' }).getByRole('button', { name: /index\.html/ }).click(), primary: (p) => p.getByLabel('Contenido de index.html') },
  { name: 'ajustes', path: '/settings', primary: (p) => p.getByLabel('Nombre del sitio') },
]

test.beforeAll(async ({ browser }) => {
  base = await browser.newContext({ locale: 'es-UY', viewport: { width: 1280, height: 800 } })
  page = await base.newPage()
})
test.afterAll(async () => {
  await base.close()
})

test('instalación, entrada y puesta en marcha caben en los cuatro anchos', async ({ browser }) => {
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, false)
    await p.goto(`${ADMIN}/`)
    await check(p, size, 'instalación', p.getByRole('button', { name: 'Crear usuario' }))
    await ctx.close()
  }
  await page.goto(`${ADMIN}/api/health`)
  await ok('POST', '/api/auth/install', { token: process.env.TEST_RESPONSIVE_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })
  await page.context().clearCookies()
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, false)
    await p.goto(`${ADMIN}/`)
    await check(p, size, 'entrada', p.getByRole('button', { name: 'Entrar' }))
    await p.getByRole('button', { name: 'Olvidé mi contraseña' }).click()
    await check(p, size, 'recuperar el acceso', p.getByRole('button', { name: 'Guardar y entrar' }))
    await ctx.close()
  }
  await ok('POST', '/api/auth/login', { username: 'martin', password: 'una-clave-larga' })
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, true)
    await p.goto(`${ADMIN}/`)
    await check(p, size, 'puesta en marcha', p.getByRole('button', { name: 'Terminar' }))
    await ctx.close()
  }
})

/**
 * Todavía sin versiones: la barra de arriba no tiene acciones, así que no existe y la pantalla
 * empieza arriba de todo (en un teléfono lleva el menú y el nombre). Y a cualquier alto la consola mide
 * justo el viewport: la última fila de la barra lateral y la del mensaje se ven enteras.
 */
async function shellFits(browser: Browser, stage: string) {
  const problems: string[] = []
  const sizes = [[1880, 880], [1440, 900], [1366, 768], [1280, 600], [768, 700], [390, 600]] as const
  for (const [width, height] of sizes) {
    const ctx = await browser.newContext({ viewport: { width, height }, locale: 'es-UY', storageState: await base.storageState() })
    const p = await ctx.newPage()
    for (const path of ['/', '/versions', '/content', '/submissions', '/files', '/settings']) {
      await p.goto(`${ADMIN}${path}`)
      await expect(p.locator('.console-main')).toBeVisible()
      await expect(p.getByRole('status').filter({ hasText: /Cargando/ })).toHaveCount(0)
      const where = `${stage} ${path} @ ${width}×${height}`
      problems.push(...(await verticalScroll(p)).map((x) => `${where}: ${x}`))
      const phone = width <= 640
      const bars = await p.locator('.console-top').count()
      if (bars !== (phone ? 1 : 0)) problems.push(`${where}: ${bars} barras de arriba`)
      const y = (await p.locator('.console-screen').boundingBox())!.y
      if (!phone && y > 0.5) problems.push(`${where}: la pantalla empieza en ${y}`)
      if (phone && !(await p.locator('.console-top').getByRole('button', { name: 'Abrir menú' }).isVisible())) problems.push(`${where}: barra sin menú`)
    }
    await ctx.close()
  }
  expect(problems).toEqual([])
}

test('la página en construcción cabe en los cuatro anchos', async ({ browser }) => {
  await ok('PATCH', '/api/settings', { construction: true, constructionNote: 'Volvemos en marzo.' })
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, false)
    await p.goto(`${SITE}/`)
    await check(p, size, 'en construcción', p.getByRole('heading', { name: 'Sitio en construcción' }))
    expect(await verticalScroll(p), size.name).toEqual([])
    await ctx.close()
  }
})

test('chat en brief y en propuestas, con la conversación primero en angosto', async ({ browser }) => {
  test.setTimeout(90_000)
  await ok('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await ok('PATCH', '/api/settings', { siteName: 'Estudio Barrios, arquitectura y paisaje', locale: 'es', construction: false })
  await script([{ text: 'Hola, soy el asistente de este sitio. ¿Para quién es?' }])
  await ok('POST', '/api/chat/start')
  await script([{ tool: 'save_brief', input: { audience: 'Clientes del estudio', goal: 'Mostrar las obras con fotos grandes', references: ['estudio.example', 'otra-referencia-con-un-nombre-largo.example'], tone: 'Sobrio' } }, { text: 'Armé el brief, revisalo.' }])
  await ok('POST', '/api/chat/send', { text: 'Un estudio de arquitectura en Montevideo', attachmentIds: [] })
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, true)
    await p.goto(`${ADMIN}/`)
    await check(p, size, 'chat: brief', p.getByRole('button', { name: 'Está bien' }))
    await ctx.close()
  }
  await shellFits(browser, 'brief')
  await ok('POST', '/api/chat/brief/confirm')
  await script([proposal('Obras'), proposal('Taller'), { text: 'Dos direcciones.' }])
  await ok('POST', '/api/chat/send', { text: 'Propuestas', attachmentIds: [] })
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, true)
    await p.goto(`${ADMIN}/`)
    await check(p, size, 'chat: conversación en propuestas', composer(p))
    await showPane(p, /Propuestas/)
    await check(p, size, 'chat: propuestas', p.getByRole('button', { name: 'Usar esta' }).first())
    await ctx.close()
  }
  await shellFits(browser, 'propuestas')
})

test('cada pantalla de la consola cabe en los cuatro anchos', async ({ browser }) => {
  test.setTimeout(240_000)
  const proposals = JSON.parse(await ok('GET', '/api/proposals')) as { rounds: { proposals: { id: string }[] }[] }
  await script([{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'Seguimos.' }])
  await ok('POST', `/api/proposals/${proposals.rounds[0]!.proposals[0]!.id}/use`)
  const tree = JSON.parse(await ok('GET', '/api/versions')) as { draftId: string }
  await ok('POST', `/api/versions/${tree.draftId}/publish`)
  // Más versiones y una rama, así el árbol tiene carriles.
  await ok('PUT', '/api/content/obras/galpon-la-paz', { data: { anio: 2020 } })
  await ok('PUT', '/api/content/obras/galpon-la-paz', { data: { anio: 2018 } })
  await ok('POST', '/api/versions/undo')
  await ok('PUT', '/api/content/obras/casa-patio', { data: { lugar: 'Malvín' } })
  for (const [i, data] of [{ nombre: 'Lucía Ferreira', mensaje: 'Hola, queremos ampliar una casa en Malvín. ¿Hacen visitas los sábados? https://un-enlace-muy-largo-sin-espacios.example/ruta/larga' }, { nombre: 'Martín', mensaje: 'Consulta' }].entries()) {
    const res = await page.request.post(`${SITE}/_forms/contacto`, { headers: { 'content-type': 'application/json', accept: 'application/json', 'x-forwarded-for': `10.2.0.${i}` }, data })
    expect(res.status()).toBe(200)
  }
  for (const size of SIZES) {
    const [ctx, p] = await open(browser, size, true)
    for (const s of SCREENS) {
      await p.goto(`${ADMIN}${s.path}`)
      await s.before?.(p)
      await check(p, size, s.name, s.primary(p))
    }
    // La navegación: las cinco secciones de la barra lateral (en un teléfono, en el cajón que abre el
    // menú) y, al pie, «Cerrar sesión» con el engranaje de Ajustes en la misma fila. No hay barra de abajo.
    await p.goto(`${ADMIN}/`)
    await expect(p.locator('footer')).toHaveCount(0)
    if (size.phone) await p.getByRole('button', { name: 'Abrir menú' }).click()
    const sidebar = p.locator('#console-sidebar')
    const gear = sidebar.getByRole('link', { name: 'Ajustes' })
    expect(await inViewport(p, gear), `engranaje @ ${size.name}`).toBeNull()
    const g = (await gear.boundingBox())!
    const so = (await sidebar.getByRole('button', { name: 'Cerrar sesión' }).boundingBox())!
    expect(Math.abs(g.y + g.height / 2 - (so.y + so.height / 2)), `engranaje en la fila de Cerrar sesión @ ${size.name}`).toBeLessThan(4)
    expect(g.x, `engranaje a la derecha de Cerrar sesión @ ${size.name}`).toBeGreaterThan(so.x)
    const links = p.getByRole('navigation', { name: 'Secciones' }).getByRole('link')
    await expect(links).toHaveCount(5)
    for (const link of await links.all()) expect(await inViewport(p, link), `${await link.textContent()} @ ${size.name}`).toBeNull()
    expect(await inViewport(p, p.getByRole('button', { name: 'Cerrar sesión' })), `cerrar sesión @ ${size.name}`).toBeNull()
    await check(p, size, 'navegación abierta', links.last())
    await links.nth(2).click()
    await expect(p).toHaveURL(`${ADMIN}/content`)
    if (size.phone) await expect(p.getByRole('navigation', { name: 'Secciones' })).toBeHidden()
    await ctx.close()
  }
})

test('un solo desplazador vertical y la página quieta, en cada pantalla, con la barra lateral abierta y plegada', async ({ browser }) => {
  test.setTimeout(240_000)
  const screens = ['/', '/versions', '/content', '/submissions', '/files', '/settings']
  const problems: string[] = []
  for (const size of SCROLL_SIZES) {
    for (const collapsed of size.phone ? [false] : [false, true]) {
      const ctx = await browser.newContext({ ...contextFor(size as Size), storageState: await base.storageState() })
      if (collapsed) await ctx.addInitScript(() => localStorage.setItem('selfui.sidebar', 'collapsed'))
      const p = await ctx.newPage()
      if (collapsed) {
        await p.goto(`${ADMIN}/settings`)
        const rail = (await p.locator('#console-sidebar').boundingBox())!
        const gear = p.locator('#console-sidebar').getByRole('link', { name: 'Ajustes' })
        await expect(gear).toHaveAttribute('aria-current', 'page')
        await expect(gear).toHaveAttribute('title', 'Ajustes')
        for (const b of [(await gear.boundingBox())!, (await p.getByRole('button', { name: 'Cerrar sesión' }).boundingBox())!]) {
          expect(b.x >= rail.x && b.x + b.width <= rail.x + rail.width + 0.5, `${size.name}: el pie entra en la barra plegada`).toBe(true)
        }
      }
      for (const path of screens) {
        await p.goto(`${ADMIN}${path}`)
        await expect(p.locator('.console-main')).toBeVisible()
        await expect(p.getByRole('status').filter({ hasText: /Cargando/ })).toHaveCount(0)
        await p.waitForTimeout(150)
        const where = `${path} @ ${size.name}${collapsed ? ' plegada' : ''}`
        problems.push(...(await verticalScroll(p)).map((x) => `${where}: ${x}`))
        // Llegar al final del contenido y seguir girando la rueda: nada más se mueve.
        const main = p.locator('.work-main:visible, div.transcript:visible').first()
        if (await main.count()) {
          await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
          const b = (await main.boundingBox())!
          await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
          for (let i = 0; i < 4; i++) await p.mouse.wheel(0, 800)
          await p.waitForTimeout(100)
          problems.push(...(await verticalScroll(p)).map((x) => `${where} (al final): ${x}`))
        }
      }
      await ctx.close()
    }
  }
  expect(problems).toEqual([])
})

test('la auditoría muerde: algo demasiado ancho dentro de una columna con scroll se marca', async ({ browser }) => {
  // Las columnas principales (`.work-main`, `.transcript`…) tienen scroll propio y la `.console-shell`
  // recorta: sin esta revisión, un título de 900 px haría desplazar la columna entera a lo ancho y
  // nadie lo notaría.
  const size = SIZES[1]
  const [ctx, p] = await open(browser, size, true)
  await p.goto(`${ADMIN}/content`)
  await expect(p.getByRole('button', { name: '+ Agregar entrada' })).toBeVisible()
  expect(await audit(p, size)).toEqual([])
  await p.locator('.work-title').first().evaluate((el) => {
    ;(el as HTMLElement).style.minWidth = '900px'
  })
  const problems = await audit(p, size)
  expect(problems.some((x) => x.startsWith('se sale del ancho:'))).toBe(true)
  expect(problems.some((x) => x.startsWith('la columna se desplaza a lo ancho: div.work-main'))).toBe(true)
  await p.goto(`${ADMIN}/`)
  await expect(composer(p)).toBeVisible()
  await p.locator('.transcript .msg').last().evaluate((el) => {
    ;(el as HTMLElement).style.width = '900px'
  })
  expect((await audit(p, size)).some((x) => x.startsWith('la columna se desplaza a lo ancho: '))).toBe(true)
  // Una barra de arriba sin nada a la vista, y una consola más alta que la ventana.
  await p.locator('.console-top > *').evaluateAll((els) => els.forEach((el) => ((el as HTMLElement).style.display = 'none')))
  expect(await audit(p, size)).toContain('la barra de arriba está vacía')
  await p.locator('.console-shell').evaluate((el) => ((el as HTMLElement).style.height = 'calc(100dvh + 40px)'))
  const tall = await verticalScroll(p)
  expect(tall.some((x) => x.startsWith('la .console-shell no mide el viewport'))).toBe(true)
  expect(tall.some((x) => x.includes('queda cortada abajo'))).toBe(true)
  // Lo vertical también: ir a una sección de Ajustes desde el índice no corre la página…
  await p.goto(`${ADMIN}/settings`)
  await p.getByRole('button', { name: 'Cuenta' }).click()
  await p.waitForTimeout(300)
  expect(await verticalScroll(p)).toEqual([])
  // …y algo absoluto sin ancestro posicionado (lo que estiraba el documento) se marca.
  await p.evaluate(() => {
    const el = document.createElement('span')
    el.style.cssText = 'position:absolute;top:3000px;left:0;width:1px;height:1px'
    document.body.appendChild(el)
  })
  expect((await verticalScroll(p)).some((x) => x.startsWith('la página se desplaza a lo alto'))).toBe(true)
  await ctx.close()
})

test('versiones en el teléfono: cerrar la comparación devuelve el foco al título de la versión', async ({ browser }) => {
  const size = SIZES[1]
  const [ctx, p] = await open(browser, size, true)
  await p.goto(`${ADMIN}/versions`)
  await firstNode(p).click()
  await p.getByRole('button', { name: 'Comparar con…' }).click()
  await p.getByRole('tree').locator('[role="treeitem"][aria-selected]').nth(1).click()
  const region = p.getByRole('region', { name: /Comparación/ })
  await expect(region).toBeVisible()
  await region.getByRole('button', { name: 'Cerrar' }).click()
  await expect(region).toBeHidden()
  await expect(p.locator('.versions-side h2').first()).toBeFocused()
  await ctx.close()
})

for (const size of SIZES.filter((s) => s.phone)) {
  test(`teléfono ${size.name}: la conversación va primero, se cambia a la vista previa y se ve el turno en curso desde las dos`, async ({ browser }) => {
    const [ctx, p] = await open(browser, size, true)
    await p.goto(`${ADMIN}/`)
    const tabs = p.getByRole('tablist', { name: 'Vista del chat' })
    await expect(tabs).toBeVisible()
    await expect(chatTab(p, /Conversación/)).toHaveAttribute('aria-selected', 'true')
    await expect(composer(p)).toBeInViewport()
    const frame = p.locator('iframe[title="Vista previa del borrador"]')
    await expect(frame).toBeHidden()
    // Con el teclado: flecha a la derecha pasa a la vista previa.
    await chatTab(p, /Conversación/).focus()
    await p.keyboard.press('ArrowRight')
    await expect(chatTab(p, /Vista previa/)).toHaveAttribute('aria-selected', 'true')
    await expect(chatTab(p, /Vista previa/)).toBeFocused()
    await expect(frame).toBeVisible()
    await expect(composer(p)).toBeHidden()
    await chatTab(p, /Conversación/).click()
    await expect(composer(p)).toBeInViewport()
    // Volver a la vista previa no la recarga (el iframe sigue montado mientras está oculto).
    let loads = 0
    p.on('framenavigated', (f) => {
      if (f !== p.mainFrame()) loads++
    })
    await chatTab(p, /Vista previa/).click()
    await expect(frame).toBeVisible()
    await p.waitForTimeout(500)
    await chatTab(p, /Conversación/).click()
    expect(loads).toBe(0)

    // Enviar desde el teléfono; mientras corre, el estado se ve también desde la vista previa.
    await p.evaluate(async () => {
      await fetch('/api/_test/fake-script', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ steps: [{ text: 'Recibido desde el teléfono.' }], delayMs: 400 }) })
    })
    await composer(p).fill(`Hola desde ${size.name}`)
    await p.getByRole('button', { name: 'Enviar' }).click()
    const running = p.getByRole('status').filter({ hasText: 'En curso' })
    await expect(running).toBeVisible()
    await chatTab(p, /Vista previa/).click()
    await expect(running).toBeVisible()
    await expect(running).toBeInViewport()
    await chatTab(p, /Conversación/).click()
    await expect(p.getByRole('log', { name: /conversación/i })).toContainText('Recibido desde el teléfono.', { timeout: 15_000 })
    await expect(running).toBeHidden()
    expect(await audit(p, size)).toEqual([])
    await ctx.close()
  })
}

test('pasar de 1280 a 390 con un mensaje escrito y un adjunto no pierde nada', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: await base.storageState() })
  const p = await ctx.newPage()
  await p.goto(`${ADMIN}/`)
  await composer(p).fill('Un mensaje a medio escribir')
  await p.locator('#composer-files').setInputFiles({ name: 'plano.txt', mimeType: 'text/plain', buffer: Buffer.from('planta baja') })
  const chip = p.getByRole('list', { name: 'Adjuntos' }).getByRole('listitem')
  await expect(chip).toContainText('plano.txt')
  await expect(chip).toContainText('Listo')
  await p.setViewportSize({ width: 390, height: 844 })
  await expect(composer(p)).toHaveValue('Un mensaje a medio escribir')
  await expect(chip).toContainText('plano.txt')
  await chatTab(p, /Vista previa/).click()
  await p.setViewportSize({ width: 844, height: 390 }) // girado
  await p.setViewportSize({ width: 1280, height: 800 })
  await expect(composer(p)).toBeVisible()
  await expect(composer(p)).toHaveValue('Un mensaje a medio escribir')
  await expect(chip).toContainText('plano.txt')
  await ctx.close()
})

test('un borrador con errores se avisa a la vista en todas las pantallas, con el motivo y dónde arreglarlo', async ({ browser }) => {
  // Un sitio de antes de la regla del viewport: la página queda sin meta y el borrador, con errores.
  await script([{ tool: 'write_file', input: { path: 'index.html', content: '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Viejo</title></head><body><h1>Viejo</h1></body></html>' } }, { text: 'Cambié la portada.' }])
  await ok('POST', '/api/chat/send', { text: 'Cambiá la portada', attachmentIds: [] })
  await expect
    .poll(async () => {
      const tree = JSON.parse(await ok('GET', '/api/versions')) as { nodes: { id: string; hasErrors: boolean }[]; draftId: string }
      return tree.nodes.find((n) => n.id === tree.draftId)?.hasErrors
    }, { timeout: 15_000 })
    .toBe(true)
  for (const size of [SIZES[1], SIZES[3]]) {
    const [ctx, p] = await open(browser, size, true)
    for (const path of ['/', '/content', '/settings']) {
      await p.goto(`${ADMIN}${path}`)
      const notice = p.locator('#draft-errors')
      await expect(notice, `${path} @ ${size.name}`).toContainText('no se puede publicar')
      await expect(notice).toContainText('index.html')
      await expect(notice).toContainText('viewport')
      expect(await inViewport(p, notice)).toBeNull()
      await expect(p.getByRole('button', { name: 'Publicar', exact: true })).toBeDisabled()
      await expect(notice.getByRole('link', { name: 'Ir al chat' })).toHaveCount(path === '/' ? 0 : 1)
      expect.soft(await audit(p, size), `${path} @ ${size.name}`).toEqual([])
    }
    await p.locator('#draft-errors').getByRole('link', { name: 'Ver en Versiones' }).click()
    await expect(p).toHaveURL(`${ADMIN}/versions`)
    await expect(p.locator('.vpanel-errors')).toContainText('viewport')
    await expect(p.locator('.vpanel-errors')).toBeVisible()
    await ctx.close()
  }
})

test('los libros de registro apilados en el teléfono llevan roles de tabla explícitos y cada valor en su columna', async ({ browser }) => {
  const size = SIZES[1]
  const [ctx, p] = await open(browser, size, true)
  for (const path of ['/content', '/submissions', '/settings']) {
    await p.goto(`${ADMIN}${path}`)
    await expect(p.locator('table.ledger-stack').first()).toBeVisible()
    for (const table of await p.locator('table.ledger-stack').all()) {
      // `display: block/grid` borra la semántica de tabla en WebKit; los roles explícitos la sostienen.
      expect(await table.getAttribute('role'), path).toBe('table')
      for (const [sel, role] of [['thead, tbody', 'rowgroup'], ['tr', 'row'], ['th[scope=col]', 'columnheader'], ['th[scope=row]', 'rowheader'], ['td', 'cell']] as const) {
        await expect(table.locator(sel).and(p.locator(`:not([role="${role}"])`)), `${path} ${sel}`).toHaveCount(0)
      }
      // El rótulo a la izquierda, todo lo de la celda a la derecha (p. ej. nombre y ref de un modelo).
      const misplaced = await table.evaluate((t) =>
        [...t.querySelectorAll('[data-label] > *')].filter((el) => {
          const cell = el.parentElement!.getBoundingClientRect()
          return el.getBoundingClientRect().left < cell.left + 80 && el.getBoundingClientRect().width > 0
        }).length,
      )
      expect(misplaced, path).toBe(0)
    }
  }
  await ctx.close()
})
