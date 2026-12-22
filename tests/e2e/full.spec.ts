import { test, expect, type Page, type BrowserContext } from '@playwright/test'

/**
 * Recorrido completo por las pantallas, como lo haría el dueño: instalación → el asistente abre
 * con el brief → confirmar → propuestas → usar una → un cambio de desarrollo → publicar → el sitio
 * público lo muestra → un visitante manda el formulario → aparece en Envíos → deshacer: la vista
 * previa vuelve atrás y el público no cambia. Servidor propio (ver global-setup), sin usuario.
 */
const PORT = process.env.TEST_FULL_PORT ?? '3104'
const ADMIN = `http://admin.localhost:${PORT}`
const SITE = `http://localhost:${PORT}`

type FakeStep = { text: string } | { tool: string; input: unknown }

test.describe.configure({ mode: 'serial' })
let context: BrowserContext
let page: Page

/** Encola en el proveedor simulado el próximo turno (desde la pestaña: mismo origen y cookie). */
async function script(steps: FakeStep[]) {
  const status = await page.evaluate(
    async (s) => (await fetch('/api/_test/fake-script', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ steps: s }) })).status,
    steps,
  )
  expect(status).toBe(200)
}

const composer = () => page.getByRole('textbox', { name: 'Mensaje' })
const transcript = () => page.getByRole('log', { name: /conversación/i })
const preview = () => page.frameLocator('iframe[title="Vista previa del borrador"]')
const nav = (name: string) => page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name })

async function send(text: string) {
  await composer().fill(text)
  await composer().press('Enter')
}

const FORM = { successMessage: 'Gracias', fields: [{ name: 'nombre', type: 'text', required: true }, { name: 'mensaje', type: 'textarea' }] }
const sitePage = (heading: string, body = '') =>
  `<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Taller</title><link rel="stylesheet" href="/assets/site.css"></head><body><h1 class="text-2xl font-bold">${heading}</h1>${body}</body></html>`
const CONTACT_FORM =
  '<form action="/_forms/contacto" method="post"><label>Nombre <input name="nombre"></label><label>Mensaje <textarea name="mensaje"></textarea></label><button>Enviar consulta</button></form>'

const proposal = (title: string, heading: string) => ({
  tool: 'create_proposal',
  input: {
    title,
    rationale: `Porque el brief pide ${title.toLowerCase()}`,
    axes: { typography: `Tipo ${title}`, structure: 'Una columna', color: 'Tinta y papel', tone: 'Directo' },
    files: [
      { path: 'index.html', content: sitePage(heading) },
      { path: '_forms/contacto.json', content: JSON.stringify(FORM) },
    ],
  },
})

/** Un visitante (otro navegador) ve la página en construcción, centrada y sin desplazarse. */
async function expectConstruction(width: number, text = 'Sitio en construcción', height = 800) {
  const ctx = await context.browser()!.newContext({ viewport: { width, height } })
  const p = await ctx.newPage()
  const res = await p.goto(`${SITE}/cualquier-pagina`)
  expect(res!.status()).toBe(503)
  await expect(p.getByRole('heading', { name: text })).toBeVisible()
  const overflow = await p.evaluate(() => [document.scrollingElement!.scrollWidth - innerWidth, document.scrollingElement!.scrollHeight - innerHeight])
  expect(Math.max(...overflow), `desborde a ${width}`).toBeLessThanOrEqual(0)
  // La caja del texto en sí (no la del bloque, que ocupa todo el ancho).
  const box = await p.locator('main').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = range.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, right: r.right }
  })
  expect(Math.abs(box.x - width / 2), `centrado a lo ancho a ${width}`).toBeLessThan(2)
  expect(Math.abs(box.y - height / 2), `centrado a lo alto a ${width}`).toBeLessThan(4)
  expect(box.left).toBeGreaterThanOrEqual(0)
  expect(box.right).toBeLessThanOrEqual(width)
  await ctx.close()
}
/** Clic en «Ver el sitio» en la consola: la pestaña que se abre. */
async function viewSite(): Promise<Page> {
  const popup = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Ver el sitio' }).click()
  const site = await popup
  await site.waitForURL(`${SITE}/`)
  return site
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  page = await context.newPage()
})
test.afterAll(async () => {
  await context.close()
})

test('instalación y puesta en marcha: el asistente abre pidiendo el brief', async () => {
  await page.goto(`${ADMIN}/`)
  await page.getByLabel(/clave de instalación/i).fill(process.env.TEST_FULL_INSTALL_TOKEN!)
  await page.getByLabel(/usuario/i).fill('martin')
  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga')
  await page.getByLabel('Repetir contraseña').fill('una-clave-larga')
  await page.getByRole('button', { name: /crear/i }).click()
  await expect(page.getByText(/claves de proveedores/i)).toBeVisible()

  await page.getByLabel(/modelo para la conversación/i).selectOption({ label: 'Modelo simulado' })
  await page.getByLabel(/nombre del sitio/i).fill('Taller Norte')
  await script([{ text: 'Hola. Empecemos por el brief: ¿para quién es el sitio y qué querés que hagan?' }])
  await page.getByRole('button', { name: /terminar/i }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Taller Norte' })).toBeVisible()
  await expect(transcript().getByRole('article').first()).toContainText('¿para quién es el sitio')
})

test('brief → confirmar → propuestas → usar una', async () => {
  await script([
    { tool: 'save_brief', input: { audience: 'Ciclistas del barrio', goal: 'Que escriban para pedir turno', references: ['taller-norte.example'], tone: 'Cercano' } },
    { text: 'Te dejo el brief para que lo revises.' },
  ])
  await send('Es para mi taller de bicicletas.')
  const card = page.getByRole('region', { name: /brief para confirmar/i })
  await expect(card).toContainText('Ciclistas del barrio')

  await script([proposal('Editorial', 'Taller editorial'), proposal('Suiza', 'Taller suizo'), { text: 'Ahí van dos direcciones.' }])
  await card.getByRole('button', { name: 'Está bien' }).click()
  const gallery = page.getByRole('region', { name: 'Propuestas' })
  await expect(gallery.getByRole('article')).toHaveCount(2)

  await script([{ tool: 'save_style_guide', input: { markdown: '# Manual\n\nTipografía editorial.' } }, { text: 'Elegiste la editorial; seguimos en desarrollo.' }])
  await gallery.getByRole('article', { name: 'Editorial' }).getByRole('button', { name: 'Usar esta' }).click()
  await expect(transcript()).toContainText('seguimos en desarrollo')
  await expect(preview().getByRole('heading', { name: 'Taller editorial' })).toBeVisible()
})

test('en construcción: el visitante ve esa página; el dueño, con «Ver el sitio», el borrador', async () => {
  await expectConstruction(1280)
  const site = await viewSite()
  await expect(site.getByRole('heading', { name: 'Taller editorial' })).toBeVisible()
  await expect(site).toHaveURL(`${SITE}/`)
  expect(await site.evaluate(() => window.opener)).toBeNull()
  await site.close()
})

test('un cambio de desarrollo y publicar: el sitio público lo muestra', async () => {
  await script([
    { tool: 'write_file', input: { path: 'index.html', content: sitePage('Taller abierto', CONTACT_FORM) } },
    { text: 'Listo: portada con formulario de contacto.' },
  ])
  await script([{ text: 'Portada con formulario de contacto' }]) // resumen de una línea del nodo
  await send('Sumá un formulario de contacto y cambiá el título.')
  await expect(transcript()).toContainText('Listo: portada con formulario')
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeVisible()
  await expect(preview().getByRole('heading', { name: 'Taller abierto' })).toBeVisible()

  await page.getByRole('button', { name: 'Publicar', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Publicar esta versión' })
  await expect(dialog).toContainText('Portada con formulario de contacto')
  await expect(dialog.getByRole('radio', { name: 'Encendido' })).toBeChecked()
  await dialog.getByRole('radio', { name: 'Apagado' }).check()
  await dialog.getByRole('button', { name: 'Publicar ahora' }).click()
  await expect(dialog).toBeHidden()

  const site = await context.newPage()
  await site.goto(`${SITE}/`)
  await expect(site.getByRole('heading', { name: 'Taller abierto' })).toBeVisible()
  // Tailwind compilado en el servidor: la clase de la portada tiene su regla en la hoja.
  const css = await (await site.request.get(`${SITE}/assets/site.css`)).text()
  expect(css).toContain('.font-bold')
  await site.close()
})

test('un visitante manda el formulario y aparece en Envíos', async () => {
  const visitor = await context.browser()!.newPage()
  await visitor.goto(`${SITE}/`)
  await visitor.getByLabel('Nombre').fill('Ana')
  await visitor.getByLabel('Mensaje').fill('¿Tienen turno el sábado?')
  await visitor.getByRole('button', { name: 'Enviar consulta' }).click()
  await expect(visitor).toHaveURL(/[?&]enviado=1/)
  await visitor.close()

  await nav('Envíos').click()
  const row = page.getByRole('table').getByRole('row').filter({ hasText: 'Ana' })
  await expect(row).toContainText('¿Tienen turno el sábado?')
  await expect(row.getByText('Nuevo')).toBeVisible()
})

test('deshacer: la vista previa vuelve atrás y el sitio público no cambia', async () => {
  await nav('Chat').click()
  await expect(preview().getByRole('heading', { name: 'Taller abierto' })).toBeVisible()
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(preview().getByRole('heading', { name: 'Taller editorial' })).toBeVisible()

  const site = await context.newPage()
  await site.goto(`${SITE}/`)
  await expect(site.getByRole('heading', { name: 'Taller abierto' })).toBeVisible()
  await site.close()
})

test('encender el modo en Ajustes con texto propio: visitantes, dueño y, al cerrar sesión, otra vez la página', async () => {
  await page.locator('#console-sidebar').getByRole('link', { name: 'Ajustes' }).click()
  await page.getByRole('radio', { name: 'Encendido' }).check()
  const long = 'Estamos preparando el sitio nuevo del taller: volvemos en unas semanas con turnos y precios'
  await page.getByLabel('Texto', { exact: true }).fill(long)
  await page.getByLabel('Segundo renglón (opcional)').fill('unadireccionmuylargasinespacios@taller-norte-de-bicicletas.example')
  await page.locator('#settings-site').locator('xpath=ancestor-or-self::section').getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('Guardado', { exact: true })).toBeVisible()
  for (const width of [320, 1280]) await expectConstruction(width, long)

  const site = await viewSite()
  await expect(site.getByRole('heading', { name: 'Taller abierto' })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible()
  expect((await site.reload())!.status()).toBe(503)
  await expect(site.getByRole('heading', { name: long })).toBeVisible()
  await site.close()
})

test('el modo elegido al publicar no se deshace al guardar otra cosa en Ajustes, y el diálogo muestra el modo de ahora', async () => {
  await page.getByLabel(/usuario/i).fill('martin')
  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga')
  await page.getByRole('button', { name: 'Entrar' }).click()
  const mode = (on?: boolean) =>
    page.evaluate(async (v) => {
      const init = v === undefined ? {} : { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ construction: v }) }
      return ((await (await fetch('/api/settings', init)).json()) as { construction: boolean }).construction
    }, on)
  const gear = page.locator('#console-sidebar').getByRole('link', { name: 'Ajustes' })
  await expect(gear).toBeVisible()
  await nav('Chat').click() // al entrar vuelve a Ajustes, donde se había cerrado la sesión
  // La consola cargó con el modo encendido; otro dispositivo lo apaga.
  expect(await mode()).toBe(true)
  await mode(false)
  await gear.click()
  const section = page.locator('form').filter({ has: page.getByLabel('Nombre del sitio') })
  await expect(section.getByRole('radio', { name: 'Apagado' })).toBeChecked()

  await page.getByRole('button', { name: 'Publicar', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Publicar esta versión' })
  await expect(dialog.getByRole('radio', { name: 'Apagado' })).toBeChecked()
  await dialog.getByRole('radio', { name: 'Encendido' }).check()
  await dialog.getByRole('button', { name: 'Publicar ahora' }).click()
  await expect(dialog).toBeHidden()
  expect(await mode()).toBe(true)

  await expect(section.getByRole('radio', { name: 'Encendido' })).toBeChecked()
  await section.getByLabel('Nombre del sitio').fill('Taller Sur')
  await section.getByRole('button', { name: 'Guardar' }).click()
  await expect(section.getByText('Guardado', { exact: true })).toBeVisible()
  expect(await mode()).toBe(true)
})
