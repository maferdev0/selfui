/**
 * Capturas de muestra del sistema visual, a 2x: la instalación (docs/design/install-light.png) y la
 * puesta en marcha con una clave guardada y un error de campo (docs/design/console-sample-{light,dark}.png).
 * Uso: npx tsx scripts/design-screenshots.ts
 */
import { chromium } from '@playwright/test'
import globalSetup from '../tests/e2e/global-setup.js'

const ADMIN = 'http://admin.localhost:3100'
const teardown = await globalSetup()
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--no-proxy-server'] })
try {
  const context = await browser.newContext({ locale: 'es-UY', viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  await page.goto(`${ADMIN}/`)
  await page.getByLabel(/clave de instalación/i).waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'docs/design/install-light.png', fullPage: true })
  await page.getByLabel(/clave de instalación/i).fill(process.env.TEST_INSTALL_TOKEN!)
  await page.getByLabel(/usuario/i).fill('martin')
  await page.getByLabel('Contraseña', { exact: true }).fill('una-clave-larga')
  await page.getByLabel('Repetir contraseña').fill('una-clave-larga')
  await page.getByRole('button', { name: /crear/i }).click()
  await page.getByText(/claves de proveedores/i).waitFor()
  // Una clave guardada sin llamar a ningún proveedor real: solo se simula la respuesta del listado.
  await page.route('**/api/providers', (route) =>
    route.fulfill({
      json: [
        { id: 'anthropic', configured: true, last4: '4f2a' },
        { id: 'openai', configured: false, last4: null },
        { id: 'google', configured: false, last4: null },
      ],
    }),
  )
  await page.reload()
  await page.getByText('····4f2a').waitFor()
  await page.getByRole('button', { name: /terminar/i }).click()
  await page.getByText(/poné un nombre/i).waitFor()
  await page.evaluate(() => document.fonts.ready)
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => { localStorage.setItem('selfui.theme', t); document.documentElement.dataset.theme = t }, theme)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: `docs/design/console-sample-${theme}.png`, fullPage: true })
  }
} finally {
  await browser.close()
  await teardown()
}
