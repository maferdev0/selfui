import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'

/**
 * Perder la contraseña y recuperar el acceso: instalar, salir, equivocarse, «Olvidé mi contraseña»,
 * generar la clave con la CLI (contra el DATA_DIR de este servidor, como `docker compose exec`),
 * poner una contraseña nueva y entrar; salir y volver a entrar con el usuario en otra caja.
 */
const PORT = process.env.TEST_RECOVERY_PORT ?? '3106'
const ADMIN = `http://admin.localhost:${PORT}`
const OLD = 'una-clave-larga'
const NEW = 'clave-nueva-recuperada'

test.describe.configure({ mode: 'serial' })
let page: Page
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
})
test.afterAll(async () => {
  await page.close()
})

async function ok(method: string, path: string, body?: unknown) {
  const r = await page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
      return `${res.status} ${await res.text()}`
    },
    [method, path, body] as const,
  )
  expect(r.slice(0, 3), `${method} ${path}: ${r.slice(0, 200)}`).toBe('200')
}

/** La CLI de la imagen (`node dist/src/server/cli.js recovery-key`), acá desde el código fuente. */
function recoveryKeyFromCli(): string {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'src/server/cli.ts', 'recovery-key'], {
    env: { ...process.env, DATA_DIR: process.env.TEST_RECOVERY_DATA_DIR!, SITE_HOST: 'localhost', ADMIN_HOST: 'admin.localhost', SELFUI_SECRET: 'e2e-secret-e2e-secret-e2e-secret' },
    encoding: 'utf8',
  })
  return out.match(/([A-Z2-7]{4}-){12}[A-Z2-7]{1,4}/)![0]
}

test('instalar y dejar la consola lista', async () => {
  await page.goto(`${ADMIN}/`)
  await page.getByLabel('Clave de instalación').fill(process.env.TEST_RECOVERY_INSTALL_TOKEN!)
  await page.getByLabel('Nombre de usuario').fill('Martin')
  await page.getByLabel('Contraseña', { exact: true }).fill(OLD)
  await page.getByLabel('Repetir contraseña').fill(OLD)
  await page.getByRole('button', { name: 'Crear usuario' }).click()
  await expect(page.getByText(/claves de proveedores/i)).toBeVisible()
  await ok('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await ok('PATCH', '/api/settings', { siteName: 'Taller', locale: 'es' })
  await ok('POST', '/api/_test/fake-script', { steps: [{ text: 'Hola.' }] })
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Mensaje' })).toBeVisible()
})

test('salir, equivocarse y recuperar el acceso con una clave de la CLI', async () => {
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  // El usuario no se completa ni se revela.
  await expect(page.getByLabel('Usuario')).toHaveValue('')
  await page.getByLabel('Usuario').fill('Martin')
  const password = page.getByLabel('Contraseña', { exact: true })
  await password.fill('no-es-esta-123')
  // Ver lo escrito: el botón no envía el formulario.
  const reveal = page.getByRole('button', { name: 'Mostrar contraseña' })
  await reveal.click()
  await expect(reveal).toHaveAttribute('aria-pressed', 'true')
  await expect(password).toHaveAttribute('type', 'text')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: /^Entrar/ }).click()
  await expect(page.getByRole('alert')).toContainText('Usuario o contraseña incorrectos.')
  await expect(password).toBeFocused()

  await page.getByRole('button', { name: 'Olvidé mi contraseña' }).click()
  await expect(page.getByRole('heading', { name: 'Recuperar el acceso' })).toBeVisible()
  await expect(page.getByLabel('Clave de recuperación')).toBeFocused()
  await expect(page.getByRole('group', { name: 'Comando para generar la clave' })).toContainText('docker compose exec selfui node dist/src/server/cli.js recovery-key')

  // Una clave equivocada no sirve; la de la CLI sí.
  await page.getByLabel('Clave de recuperación').fill('AAAA-BBBB-CCCC')
  await page.getByLabel('Contraseña nueva').fill(NEW)
  await page.getByRole('button', { name: 'Guardar y entrar' }).click()
  await expect(page.getByText('La clave no es válida o venció.')).toBeVisible()
  await page.getByLabel('Clave de recuperación').fill(recoveryKeyFromCli())
  await page.getByRole('button', { name: 'Guardar y entrar' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Tu usuario es Martin' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Mensaje' })).toBeVisible()
})

test('con la contraseña nueva se entra, con el usuario en otra caja', async () => {
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  await page.getByLabel('Usuario').fill(' MARTIN ')
  await page.getByLabel('Contraseña', { exact: true }).fill(OLD)
  await page.getByRole('button', { name: /^Entrar/ }).click()
  await expect(page.getByRole('alert')).toContainText('incorrectos')
  await page.getByLabel('Contraseña', { exact: true }).fill(NEW)
  await page.getByRole('button', { name: /^Entrar/ }).click()
  await expect(page.getByRole('textbox', { name: 'Mensaje' })).toBeVisible()
})
