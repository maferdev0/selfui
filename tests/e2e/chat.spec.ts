import { test, expect, type Page, type BrowserContext } from '@playwright/test'

/** Servidor propio del chat (ver global-setup): arranca sin usuario ni mensajes. */
const ADMIN = `http://admin.localhost:${process.env.TEST_CHAT_PORT ?? '3101'}`

type FakeStep = { text: string } | { tool: string; input: unknown } | { error: string }

// Una sola conversación por servidor: las pruebas van en orden y comparten la pestaña.
test.describe.configure({ mode: 'serial' })
let context: BrowserContext
let page: Page

/**
 * Pedido a la API desde la pestaña (mismo origen, con su cookie): `page.request` corre en Node y
 * ahí `admin.localhost` no resuelve.
 */
async function call(method: string, path: string, body?: unknown): Promise<number> {
  return page.evaluate(
    async ([m, p, b]) => (await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })).status,
    [method, path, body] as const,
  )
}

/** Encola en el proveedor simulado lo que va a "decir" el modelo en el próximo turno. */
async function script(steps: FakeStep[], delayMs?: number) {
  expect(await call('POST', '/api/_test/fake-script', { steps, ...(delayMs ? { delayMs } : {}) })).toBe(200)
}

const composer = () => page.getByRole('textbox', { name: 'Mensaje' })
const transcript = () => page.getByRole('log', { name: /conversación/i })

async function send(text: string) {
  await composer().fill(text)
  await composer().press('Enter')
}

const proposal = (title: string, heading: string) => ({
  tool: 'create_proposal',
  input: {
    title,
    rationale: `Porque el brief pide ${title.toLowerCase()}`,
    axes: { typography: `Tipo ${title}`, structure: 'Una columna', color: 'Tinta y papel', tone: 'Directo' },
    files: [{ path: 'index.html', content: `<!doctype html><html lang="es"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><h1>${heading}</h1></html>` }],
  },
})

/** Un PNG de 1×1 de verdad (el servidor detecta el tipo por los bytes). */
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
/** Cabecera mínima de un MP4 (`ftyp` + marca `isom`): para el servidor es video/mp4. */
const MP4_HEAD = 'AAAAGGZ0eXBpc29tAAACAGlzb21pc28yAAAACGZyZWU='

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  page = await context.newPage()
  // Instalación y puesta en marcha por la API (las pantallas ya tienen su propia prueba), desde
  // una página del mismo origen que no es la consola, así nada abre la conversación antes de tiempo.
  await page.goto(`${ADMIN}/api/health`)
  expect(await call('POST', '/api/auth/install', { token: process.env.TEST_CHAT_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })).toBe(200)
  expect(await call('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })).toBe(200)
  expect(await call('PATCH', '/api/settings', { siteName: 'Taller de prueba', locale: 'es' })).toBe(200)
})
test.afterAll(async () => {
  await context.close()
})

test('al abrir por primera vez el asistente habla primero', async () => {
  await script([{ text: 'Hola, soy el asistente de este sitio. ¿Para quién es la página?' }])
  await page.goto(`${ADMIN}/`)
  const first = transcript().getByRole('article').first()
  await expect(first).toContainText('Asistente')
  await expect(first).toContainText('¿Para quién es la página?')
  await expect(composer()).toBeEnabled()
  // Recargar no vuelve a abrir la conversación: el mensaje sigue siendo uno solo.
  await page.reload()
  await expect(transcript().getByRole('article')).toHaveCount(1)
})

test('brief → confirmar → propuestas lado a lado → usar → vista previa muestra el sitio', async () => {
  await script([
    {
      tool: 'save_brief',
      input: { audience: 'Vecinos del barrio que buscan un taller', goal: 'Que reserven un turno por teléfono', references: ['taller-norte.example'], tone: 'Cercano y simple' },
    },
    { text: 'Te dejo el brief para que lo revises.' },
  ])
  await send('Es para mi taller de bicicletas en el barrio.')
  await expect(composer()).toBeFocused()
  const card = page.getByRole('region', { name: /brief para confirmar/i })
  await expect(card).toContainText('Vecinos del barrio que buscan un taller')
  await expect(card.getByRole('button', { name: 'Corregir' })).toBeVisible()

  await script([proposal('Editorial', 'Taller editorial'), proposal('Suiza', 'Taller suizo'), { text: 'Ahí van dos direcciones.' }])
  await card.getByRole('button', { name: 'Está bien' }).click()
  const gallery = page.getByRole('region', { name: 'Propuestas' })
  const items = gallery.getByRole('article')
  await expect(items).toHaveCount(2)
  // Lado a lado: misma fila, una a la derecha de la otra.
  const [a, b] = [await items.nth(0).boundingBox(), await items.nth(1).boundingBox()]
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(4)
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1)
  await expect(page.frameLocator('iframe[title="Propuesta: Editorial"]').getByRole('heading', { name: 'Taller editorial' })).toBeVisible()
  const frame = page.locator('iframe[title="Propuesta: Editorial"]')
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-forms')
  await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')

  await script([{ tool: 'save_style_guide', input: { markdown: '# Manual\n\nTipografía editorial.' } }, { text: 'Elegiste la editorial; seguimos en desarrollo.' }])
  // Las dos herramientas corren en paralelo: el orden de la galería es el de creación, no el del guion.
  await gallery.getByRole('article', { name: 'Editorial' }).getByRole('button', { name: 'Usar esta' }).click()
  await expect(transcript()).toContainText('seguimos en desarrollo')
  const preview = page.frameLocator('iframe[title="Vista previa del borrador"]')
  await expect(preview.getByRole('heading', { name: 'Taller editorial' })).toBeVisible()
  await expect(page.locator('iframe[title="Vista previa del borrador"]')).toHaveAttribute('sandbox', 'allow-scripts allow-forms')
})

test('generar más suma propuestas sin quitar las anteriores', async () => {
  await page.getByRole('button', { name: 'Nuevas propuestas' }).click()
  const gallery = page.getByRole('region', { name: 'Propuestas' })
  await expect(gallery.getByRole('article')).toHaveCount(2)
  await script([proposal('Brutal', 'Taller brutal'), { text: 'Sumé una más.' }])
  await gallery.getByLabel(/nota para la próxima ronda/i).fill('algo más crudo')
  await gallery.getByRole('button', { name: 'Generar más' }).click()
  await expect(gallery.getByRole('article')).toHaveCount(3)
  for (const title of ['Editorial', 'Suiza', 'Brutal']) await expect(gallery.getByRole('heading', { name: title })).toBeVisible()
  await expect(transcript()).toContainText('Sumé una más.')
})

test('pegar una imagen del portapapeles la adjunta', async () => {
  await composer().focus()
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([bytes], 'captura.png', { type: 'image/png' }))
    const target = document.activeElement!
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, PNG_1X1)
  const chips = page.getByRole('list', { name: 'Adjuntos' })
  await expect(chips.getByRole('listitem').filter({ hasText: 'captura.png' })).toContainText(/listo/i)
  // Se ve la miniatura (URL local) y se puede quitar.
  await expect(chips.locator('img.chip-thumb')).toHaveAttribute('src', /^blob:/)
  await expect(chips.getByRole('button', { name: 'Quitar captura.png' })).toBeVisible()
  await script([{ text: 'Recibí la captura.' }])
  await send('Mirá esta captura.')
  await expect(transcript()).toContainText('Recibí la captura.')
  // El mensaje enviado muestra la imagen adjunta.
  const mine = transcript().getByRole('article').filter({ hasText: 'Mirá esta captura.' })
  await expect(mine.getByRole('img', { name: 'captura.png' })).toBeVisible()
  await expect(chips).toHaveCount(0)
})

test('arrastrar un archivo lo adjunta', async () => {
  const data = await page.evaluateHandle(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['# Notas\n\nHorario: 9 a 18'], 'notas.md', { type: 'text/markdown' }))
    return dt
  })
  const column = page.getByRole('region', { name: /conversación/i })
  await column.dispatchEvent('dragenter', { dataTransfer: data })
  await column.dispatchEvent('dragover', { dataTransfer: data })
  await expect(page.getByText(/soltá para adjuntar/i)).toBeVisible()
  await column.dispatchEvent('drop', { dataTransfer: data })
  const chip = page.getByRole('list', { name: 'Adjuntos' }).getByRole('listitem').filter({ hasText: 'notas.md' })
  await expect(chip).toContainText(/listo/i)
  await chip.getByRole('button', { name: /quitar/i }).click()
  await expect(page.getByRole('list', { name: 'Adjuntos' })).toHaveCount(0)
})

test('detener corta el stream y el mensaje queda marcado', async () => {
  const long = Array.from({ length: 200 }, (_, i) => `palabra${i}`).join(' ')
  await script([{ text: long }], 60)
  await send('Contame una historia larga.')
  const stop = page.getByRole('button', { name: 'Detener' })
  await expect(stop).toBeVisible()
  await expect(transcript()).toContainText('palabra3')
  await stop.click()
  const last = transcript().getByRole('article').last()
  await expect(last).toContainText(/detenido/i)
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeVisible()
  await expect(last).not.toContainText('palabra199')
})

test('con modelo sin video, adjuntar video avisa antes de enviar', async () => {
  let sent = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/chat/send')) sent++
  })
  await page.locator('#composer-files').setInputFiles({ name: 'recorrido.mp4', mimeType: 'video/mp4', buffer: Buffer.from(MP4_HEAD, 'base64') })
  const chip = page.getByRole('list', { name: 'Adjuntos' }).getByRole('listitem').filter({ hasText: 'recorrido.mp4' })
  await expect(chip).toContainText(/listo/i)
  await composer().fill('Mirá el recorrido')
  const warning = page.getByRole('alert').filter({ hasText: /no lee video/i })
  await expect(warning).toBeVisible()
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeDisabled()
  await composer().press('Enter')
  expect(sent).toBe(0)
  // Quitar el video vuelve a habilitar el envío.
  await chip.getByRole('button', { name: /quitar/i }).click()
  await expect(warning).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeEnabled()
})

test('un error del proveedor se muestra tal cual y reintentar lo regenera', async () => {
  await script([{ text: 'Empiezo ' }, { error: 'el proveedor no responde (503)' }])
  await send('Seguimos.')
  const alert = page.getByRole('alert').filter({ hasText: 'el proveedor no responde (503)' })
  await expect(alert).toBeVisible()
  await expect(transcript().getByRole('article').last()).toContainText(/error/i)
  await script([{ text: 'Ahora sí, seguimos.' }])
  await alert.getByRole('button', { name: 'Reintentar' }).click()
  await expect(transcript().getByRole('article').last()).toContainText('Ahora sí, seguimos.')
  await expect(alert).toHaveCount(0)
})

test('si se corta la red a mitad del turno, se vuelve a enganchar y el turno termina igual', async () => {
  const words = Array.from({ length: 40 }, (_, i) => `tramo${i}`).join(' ')
  await script([{ text: words }], 40)
  // Estado de cada enganche: 200 = el turno seguía en curso cuando se volvió a pedir.
  const streams: number[] = []
  page.on('response', (r) => {
    if (r.url().endsWith('/api/chat/stream')) streams.push(r.status())
  })
  // Corte de red de verdad a mitad del stream del turno (no al pedirlo: así el turno ya empezó en
  // el servidor). `page.route` + `route.fetch()` no sirve acá: junta el cuerpo entero antes de
  // devolverlo, o sea, cuando el turno ya terminó. Se envuelve `fetch` una sola vez en la pestaña.
  await page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (input, init) => {
      const res = await original(input, init)
      if (String(input) !== '/api/chat/send' || !res.body) return res
      window.fetch = original
      const reader = res.body.getReader()
      let chunks = 0
      const cut = new ReadableStream<Uint8Array>({
        async pull(c) {
          if (chunks++ >= 3) {
            void reader.cancel()
            c.error(new TypeError('network down'))
            return
          }
          const { done, value } = await reader.read()
          if (done) c.close()
          else c.enqueue(value)
        },
      })
      return new Response(cut, { status: res.status, headers: res.headers })
    }
  })
  await send('Contame algo con pausas.')
  const last = transcript().getByRole('article').last()
  await expect(last).toContainText('tramo39', { timeout: 15_000 })
  expect(streams[0]).toBe(200)
  await expect(page.getByRole('button', { name: 'Enviar' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(last).not.toContainText(/detenido|error/i)
})

test('clic derecho en la conversación: menú propio con Buscar; Shift deja el del navegador', async () => {
  await page.goto(`${ADMIN}/`)
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  const box = (await transcript().boundingBox())!
  // Shift+clic derecho: el menú del navegador (el evento no se cancela) y ninguno propio.
  const prevented = page.evaluate(
    () => new Promise<boolean>((resolve) => window.addEventListener('contextmenu', (e) => setTimeout(() => resolve(e.defaultPrevented)), { once: true })),
  )
  await page.keyboard.down('Shift')
  await page.mouse.click(box.x + 40, box.y + 40, { button: 'right' })
  await page.keyboard.up('Shift')
  expect(await prevented).toBe(false)
  await expect(page.getByRole('menu')).toHaveCount(0)
  // En el compositor, tampoco.
  await composer().click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveCount(0)
  // En la conversación: el propio, con el foco adentro; Escape lo cierra.
  await page.mouse.click(box.x + 40, box.y + 40, { button: 'right' })
  const menu = page.getByRole('menu', { name: 'Acciones de la conversación' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Buscar' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  // «Buscar» baja la barra; la × la esconde.
  await page.mouse.click(box.x + 40, box.y + 40, { button: 'right' })
  await page.keyboard.press('Enter')
  const search = page.getByRole('searchbox', { name: 'Buscar en la conversación' })
  await expect(search).toBeFocused()
  await search.fill('Recibí la captura')
  await expect(transcript().getByRole('article')).toHaveCount(1)
  await page.getByRole('button', { name: 'Cerrar la búsqueda' }).click()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  expect(await transcript().getByRole('article').count()).toBeGreaterThan(1)
})

test('con texto elegido, el menú ofrece Copiar y avisa «Texto copiado»', async () => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const article = transcript().getByRole('article').filter({ hasText: 'Recibí la captura.' })
  const line = article.getByText('Recibí la captura.')
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe('Recibí la captura.')
  await line.click({ button: 'right', position: { x: 10, y: 8 } })
  await page.getByRole('menuitem', { name: 'Copiar' }).click()
  const toast = page.getByRole('status').filter({ hasText: 'Texto copiado' })
  await expect(toast).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Recibí la captura.')
  await expect(toast).toHaveCount(0, { timeout: 4000 })
  // El botón «Copiar texto» de un mensaje avisa igual y no se lleva el foco.
  const button = article.getByRole('button', { name: 'Copiar texto' })
  await button.click()
  await expect(page.getByRole('status').filter({ hasText: 'Texto copiado' })).toBeVisible()
  await expect(button).toBeFocused()
})

test('Ctrl+F con el foco en el chat abre la búsqueda propia; Escape la cierra', async () => {
  await transcript().focus()
  await page.keyboard.press('Control+f')
  const search = page.getByRole('searchbox', { name: 'Buscar en la conversación' })
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
})

test('mantener apretado con el dedo (500 ms) abre la búsqueda; un toque corto no', async () => {
  const touch = (ms: number) =>
    transcript().evaluate(async (el, wait) => {
      const r = el.getBoundingClientRect()
      const at = { clientX: r.left + 30, clientY: r.top + 30, pointerType: 'touch', bubbles: true, pointerId: 7 }
      el.dispatchEvent(new PointerEvent('pointerdown', at))
      await new Promise((res) => setTimeout(res, wait))
      el.dispatchEvent(new PointerEvent('pointerup', at))
    }, ms)
  await touch(150)
  await page.waitForTimeout(500)
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await touch(650)
  await expect(page.getByRole('searchbox', { name: 'Buscar en la conversación' })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar la búsqueda' }).click()
})
