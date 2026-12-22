import { test, expect, type Page, type BrowserContext } from '@playwright/test'
import { readFileSync } from 'node:fs'

/** Servidor propio del árbol (ver global-setup): arranca sin usuario ni versiones. */
const PORT = process.env.TEST_VERSIONS_PORT ?? '3102'
const ADMIN = `http://admin.localhost:${PORT}`
const SITE = `http://localhost:${PORT}`

type FakeStep = { text: string } | { tool: string; input: unknown }

test.describe.configure({ mode: 'serial' })
let context: BrowserContext
let page: Page

async function call(method: string, path: string, body?: unknown): Promise<number> {
  return page.evaluate(
    async ([m, p, b]) => (await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })).status,
    [method, path, body] as const,
  )
}

/** Abre un turno por la API y lee su stream hasta el final (para llegar a la etapa de desarrollo). */
async function turn(path: string, body?: unknown): Promise<string> {
  return page.evaluate(
    async ([p, b]) => {
      const res = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
      return `${res.status} ${await res.text()}`
    },
    [path, body] as const,
  )
}

async function script(steps: FakeStep[]) {
  expect(await call('POST', '/api/_test/fake-script', { steps })).toBe(200)
}

const composer = () => page.getByRole('textbox', { name: 'Mensaje' })
const transcript = () => page.getByRole('log', { name: /conversación/i })
const tree = () => page.getByRole('tree', { name: 'Árbol de versiones' })

const html = (heading: string) => `<!doctype html><html lang="es"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Taller</title><h1>${heading}</h1></html>`

/** Un turno de desarrollo que reescribe la portada y deja `summary` como resumen del nodo. */
async function change(heading: string, summary: string) {
  await script([{ tool: 'write_file', input: { path: 'index.html', content: html(heading) } }, { text: `Listo: ${heading}.` }])
  // El resumen de una línea es otra llamada al modelo: el turno siguiente del guion.
  await script([{ text: summary }])
  await composer().fill(`Poné de título "${heading}"`)
  await composer().press('Enter')
  await expect(transcript()).toContainText(`Listo: ${heading}.`)
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeVisible()
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  page = await context.newPage()
  await page.goto(`${ADMIN}/api/health`)
  expect(await call('POST', '/api/auth/install', { token: process.env.TEST_VERSIONS_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })).toBe(200)
  expect(await call('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })).toBe(200)
  expect(await call('PATCH', '/api/settings', { siteName: 'Taller de prueba', locale: 'es' })).toBe(200)
  // Brief → propuestas → "Usar esta" por la API: el chat ya tiene sus propias pruebas.
  await script([{ text: 'Hola.' }])
  expect(await turn('/api/chat/start')).toMatch(/^200 /)
  await script([{ tool: 'save_brief', input: { audience: 'Vecinos del barrio', goal: 'Que pidan turno', references: ['taller-norte.example'], tone: 'Cercano' } }, { text: 'Brief listo.' }])
  expect(await turn('/api/chat/send', { text: 'Un taller', attachmentIds: [] })).toMatch(/^200 /)
  expect(await call('POST', '/api/chat/brief/confirm')).toBe(200)
  await script([
    {
      tool: 'create_proposal',
      input: { title: 'Editorial', rationale: 'Sobria', axes: { typography: 'Serif', structure: 'Una columna', color: 'Tinta', tone: 'Directo' }, files: [{ path: 'index.html', content: html('Portada inicial') }] },
    },
    { text: 'Una propuesta.' },
  ])
  expect(await turn('/api/chat/send', { text: 'Propuestas', attachmentIds: [] })).toMatch(/^200 /)
  const proposals = await page.evaluate(async () => (await (await fetch('/api/proposals')).json()) as { rounds: { proposals: { id: string }[] }[] })
  await script([{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'Seguimos.' }])
  expect(await turn(`/api/proposals/${proposals.rounds[0]!.proposals[0]!.id}/use`)).toMatch(/^200 /)
})
test.afterAll(async () => {
  await context.close()
})

test('dos cambios → deshacer → otro cambio: el árbol muestra la rama en un segundo carril', async () => {
  await page.goto(`${ADMIN}/`)
  await change('Título uno', 'Título uno en la portada')
  await change('Título dos', 'Título dos en la portada')
  const preview = page.frameLocator('iframe[title="Vista previa del borrador"]')
  await expect(preview.getByRole('heading', { name: 'Título dos' })).toBeVisible()

  // Deshacer desde la cabecera del chat: la vista previa sigue al borrador.
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(preview.getByRole('heading', { name: 'Título uno' })).toBeVisible()
  await change('Título tres', 'Título tres en la portada')

  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Versiones' }).click()
  await expect(page).toHaveURL(`${ADMIN}/versions`)
  const items = tree().getByRole('treeitem')
  // Tronco: propuesta → uno → tres; "dos" quedó como brote junto a "uno".
  await expect(items.filter({ hasText: 'Título tres en la portada' })).toHaveAttribute('data-lane', '0')
  await expect(items.filter({ hasText: 'Título uno en la portada' })).toHaveAttribute('data-lane', '0')
  const bud = items.filter({ hasText: /rama plegada/i })
  await expect(bud).toHaveCount(1)
  await expect(bud).toHaveAttribute('data-lane', '1')
  await expect(bud).toContainText('1 versión')
  await expect(bud).toContainText('Título dos en la portada')
  await expect(tree().locator('[data-kind="node"]')).toHaveCount(3)

  // Desplegarlo: el nodo de la rama aparece en el carril 1 y se recuerda al recargar.
  await bud.click()
  const branchNode = items.filter({ hasText: 'Título dos en la portada' }).and(tree().locator('[data-kind="node"]'))
  await expect(branchNode).toHaveAttribute('data-lane', '1')
  await page.reload()
  await expect(items.filter({ hasText: 'Título dos en la portada' }).and(tree().locator('[data-kind="node"]'))).toHaveAttribute('data-lane', '1')

  // El borrador lleva su marca escrita, no solo el color.
  await expect(items.filter({ hasText: 'Título tres en la portada' })).toContainText('Borrador')
})

test('teclado: flechas recorren un carril y Ctrl+Z deshace fuera de los campos de texto', async () => {
  const items = tree().getByRole('treeitem')
  const draft = items.filter({ hasText: 'Título tres en la portada' })
  await draft.focus()
  await page.keyboard.press('ArrowDown')
  await expect(items.filter({ hasText: 'Título uno en la portada' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(items.filter({ hasText: 'Título dos en la portada' }).and(tree().locator('[data-kind="node"]'))).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(items.filter({ hasText: 'Título uno en la portada' })).toBeFocused()

  await page.keyboard.press('Control+z')
  await expect(items.filter({ hasText: 'Título uno en la portada' })).toContainText('Borrador')
  // Lo deshecho queda arriba del borrador en el tronco, atenuado.
  await expect(items.filter({ hasText: 'Título tres en la portada' })).toHaveAttribute('data-dimmed', 'true')
  await page.keyboard.press('Control+Shift+z')
  await expect(items.filter({ hasText: 'Título tres en la portada' })).toContainText('Borrador')
})

test('publicar un nodo desde el árbol lo pone en el sitio público', async () => {
  const items = tree().getByRole('treeitem')
  await items.filter({ hasText: 'Título uno en la portada' }).click()
  const panel = page.getByRole('region', { name: /^Versión / })
  await expect(panel.frameLocator('iframe').getByRole('heading', { name: 'Título uno' })).toBeVisible()
  await panel.getByRole('button', { name: 'Publicar' }).click()
  const dialog = page.getByRole('dialog', { name: 'Publicar esta versión' })
  await expect(dialog).toContainText('Título uno en la portada')
  await dialog.getByRole('radio', { name: 'Apagado' }).check()
  await dialog.getByRole('button', { name: 'Publicar ahora' }).click()
  await expect(dialog).toBeHidden()
  await expect(items.filter({ hasText: 'Título uno en la portada' })).toContainText('Publicado')

  const site = await context.newPage()
  await site.goto(`${SITE}/`)
  await expect(site.getByRole('heading', { name: 'Título uno' })).toBeVisible()
  await site.close()
})

test('comparar dos nodos muestra las dos vistas y los archivos cambiados', async () => {
  const items = tree().getByRole('treeitem')
  await items.filter({ hasText: 'Título tres en la portada' }).click()
  const panel = page.getByRole('region', { name: /^Versión / })
  await panel.getByRole('button', { name: 'Comparar con…' }).click()
  await expect(page.getByRole('status').filter({ hasText: /elegí otra versión/i })).toBeVisible()
  await items.filter({ hasText: 'Editorial' }).click()
  const compare = page.getByRole('region', { name: 'Comparación' })
  await expect(compare.frameLocator('iframe').first().getByRole('heading', { name: 'Portada inicial' })).toBeVisible()
  await expect(compare.frameLocator('iframe').last().getByRole('heading', { name: 'Título tres' })).toBeVisible()
  await expect(compare.getByRole('list', { name: 'Cambiados' })).toContainText('index.html')
})

test('antes de compactar el historial avisa cuántas versiones se borran', async () => {
  await page.getByRole('button', { name: 'Compactar historial' }).click()
  const dialog = page.getByRole('dialog', { name: 'Compactar historial' })
  await expect(dialog).toContainText(/no se borra ninguna versión|se borran 0/i)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
})

test('ir a Versiones y volver no pierde el mensaje a medio escribir ni los adjuntos', async () => {
  const nav = page.getByRole('navigation', { name: 'Secciones' })
  await nav.getByRole('link', { name: 'Chat' }).click()
  await composer().fill('Esto lo sigo después')
  await page.locator('#composer-files').setInputFiles({ name: 'notas.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notas') })
  const chip = page.getByRole('list', { name: 'Adjuntos' }).getByRole('listitem').filter({ hasText: 'notas.md' })
  await expect(chip).toContainText(/listo/i)

  await nav.getByRole('link', { name: 'Versiones' }).click()
  await expect(tree()).toBeVisible()
  // La conversación queda montada pero fuera de la vista y del teclado.
  await expect(composer()).toBeHidden()
  await expect(page.locator('.chat-screen')).toHaveAttribute('inert', '')
  await expect(page.locator('.chat-screen iframe')).toHaveCount(0)

  await nav.getByRole('link', { name: 'Chat' }).click()
  await expect(composer()).toHaveValue('Esto lo sigo después')
  await expect(chip).toContainText(/listo/i)
})

/** PNG de 1×1 (rojo). */
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

async function upload(name: string, mime: string, bytes: Buffer): Promise<string> {
  return page.evaluate(
    async ([n, m, b64]) => {
      const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))
      const form = new FormData()
      form.append('file', new File([bin], n, { type: m }))
      const res = await fetch('/api/attachments', { method: 'POST', body: form })
      return ((await res.json()) as { id: string }).id
    },
    [name, mime, bytes.toString('base64')] as const,
  )
}

test('la vista previa carga una imagen de fondo y una fuente propia pedidas con url(/…) en el CSS', async () => {
  const font = readFileSync('node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2')
  const fontId = await upload('plex.woff2', 'font/woff2', font)
  const imageId = await upload('hero.png', 'image/png', Buffer.from(PNG_1PX, 'base64'))
  const css = [
    '@import "tailwindcss";',
    '@font-face { font-family: "Plex propia"; src: url("/fonts/plex.woff2") format("woff2"); }',
    '.hero { width: 40px; height: 40px; background-image: url(/img/hero.png); }',
    'h1 { font-family: "Plex propia", monospace; }',
  ].join('\n')
  const page_ = '<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Taller</title><link rel="stylesheet" href="/assets/site.css"></head><body><h1>Con fuente propia</h1><div class="hero"></div></body></html>'
  await script([
    { tool: 'use_attachment', input: { attachmentId: fontId, path: 'fonts/plex.woff2' } },
    { tool: 'use_attachment', input: { attachmentId: imageId, path: 'img/hero.png' } },
    { tool: 'write_file', input: { path: 'styles.css', content: css } },
    { tool: 'write_file', input: { path: 'index.html', content: page_ } },
    { text: 'Listo: fuente y fondo.' },
  ])
  await script([{ text: 'Fuente propia y fondo' }])
  expect(await turn('/api/chat/send', { text: 'Poné la fuente y el fondo', attachmentIds: [] })).toMatch(/^200 /)

  const statuses = new Map<string, number>()
  const failed: string[] = []
  page.on('response', (r) => {
    const m = /\/preview\/[^/]+\/[^/]+(\/(?:fonts|img)\/[^?]+)/.exec(r.url())
    if (m) statuses.set(m[1]!, r.status())
  })
  page.on('requestfailed', (r) => failed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`))
  await page.goto(`${ADMIN}/`)
  const preview = page.frameLocator('iframe[title="Vista previa del borrador"]')
  await expect(preview.getByRole('heading', { name: 'Con fuente propia' })).toBeVisible()
  await expect.poll(() => statuses.get('/img/hero.png')).toBe(200)
  await expect.poll(() => statuses.get('/fonts/plex.woff2')).toBe(200)

  const frame = page.frames().find((f) => f.url().includes('/preview/'))!
  // La fuente quedó cargada dentro del documento aislado (un pedido CORS desde origen opaco).
  const fontState = await frame.evaluate(async () => {
    await document.fonts.ready
    await document.fonts.load('16px "Plex propia"')
    const face = [...document.fonts].find((f) => f.family.replace(/"/g, '') === 'Plex propia')
    return { status: face?.status ?? 'missing', check: document.fonts.check('16px "Plex propia"') }
  })
  expect(fontState).toEqual({ status: 'loaded', check: true })
  // La imagen de fondo apunta a la vista previa y se puede decodificar.
  const background = await frame.evaluate(async () => {
    const url = getComputedStyle(document.querySelector('.hero')!).backgroundImage.replace(/^url\("?|"?\)$/g, '')
    const img = new Image()
    img.src = url
    await img.decode()
    return { url, width: img.naturalWidth }
  })
  expect(background.url).toContain('/preview/')
  expect(background.width).toBe(1)
  expect(failed.filter((f) => /\/(fonts|img)\//.test(f))).toEqual([])
})
