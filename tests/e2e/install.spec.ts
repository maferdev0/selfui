import { test, expect, type Page } from '@playwright/test'

const ADMIN = 'http://admin.localhost:3100'
const SITE = 'http://localhost:3100'

// Las pruebas dependen del orden (la instalación ocurre una sola vez por servidor) y comparten
// la misma pestaña para conservar la sesión.
test.describe.configure({ mode: 'serial' })
let page: Page
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
})
test.afterAll(async () => {
  await page.close()
})

test('instalación completa', async () => {
  await page.goto(`${ADMIN}/`)
  await page.getByLabel(/clave de instalación/i).fill(process.env.TEST_INSTALL_TOKEN!)
  await page.getByLabel(/usuario/i).fill('martin')
  await page.getByLabel(/contraseña/i).fill('una-clave-larga')
  await page.getByRole('button', { name: /crear/i }).click()
  await expect(page.getByText(/claves de proveedores/i)).toBeVisible()
})

test('el host público no sirve la consola', async () => {
  await page.goto(`${SITE}/`)
  await expect(page.getByText(/en construcción/i)).toBeVisible()
  // La consola existe en el host de admin…
  const index = await page.goto(`${ADMIN}/`)
  const asset = (await index!.text()).match(/\/assets\/[\w.-]+\.js/)![0]
  expect((await page.goto(`${ADMIN}${asset}`))!.status()).toBe(200)
  // …y ninguno de sus archivos se alcanza desde el público.
  expect((await page.goto(`${SITE}${asset}`))!.status()).toBe(404)
  const publicIndex = await page.goto(`${SITE}/index.html`)
  expect(await publicIndex!.text()).not.toContain('/assets/')
})

test('la puesta en marcha se completa con el proveedor simulado', async () => {
  await page.goto(`${ADMIN}/`)
  await expect(page.getByText(/claves de proveedores/i)).toBeVisible()
  await expect(page.getByRole('row', { name: /simulado/i })).toBeVisible()
  const select = page.getByLabel(/modelo para la conversación/i)
  await expect(select).toBeEnabled()
  await select.selectOption({ label: 'Modelo simulado' })
  await page.getByLabel(/nombre del sitio/i).fill('Taller de prueba')
  // Al terminar se abre el chat y el asistente habla primero: el simulado necesita su guion.
  const scripted = await page.evaluate(async () =>
    (await fetch('/api/_test/fake-script', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ steps: [{ text: 'Hola, empecemos por el brief.' }] }) })).status,
  )
  expect(scripted).toBe(200)
  await page.getByRole('button', { name: /terminar/i }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Taller de prueba' })).toBeVisible()
  await expect(page.getByRole('log', { name: /conversación/i })).toContainText('empecemos por el brief')
})

test('salir y volver a entrar', async () => {
  await page.goto(`${ADMIN}/`)
  await page.getByRole('button', { name: /salir/i }).click()
  await expect(page.getByRole('heading', { name: /^entrar$/i })).toBeVisible()
  await page.getByLabel(/usuario/i).fill('martin')
  await page.getByLabel(/contraseña/i).fill('incorrecta-123')
  await page.getByRole('button', { name: /^entrar/i }).click()
  await expect(page.getByRole('alert')).toContainText(/incorrectos/i)
  await page.getByLabel(/contraseña/i).fill('una-clave-larga')
  await page.getByRole('button', { name: /^entrar/i }).click()
  await expect(page.getByRole('textbox', { name: 'Mensaje' })).toBeVisible()
})

test('tema e idioma se eligen y se recuerdan', async () => {
  await page.goto(`${ADMIN}/`)
  await page.getByRole('radio', { name: 'Oscuro' }).check()
  await page.getByRole('radio', { name: 'EN' }).check()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
})

test('la consola sale con CSP estricta y sin errores de consola', async () => {
  const problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(e.message))
  const res = await page.goto(`${ADMIN}/`)
  expect(res!.headers()['content-security-policy']).toContain("script-src 'self'")
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(problems).toEqual([])
})
