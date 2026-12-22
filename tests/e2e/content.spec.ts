import { test, expect, type Page, type BrowserContext } from '@playwright/test'

/** Servidor propio (ver global-setup): contenido, envíos, archivos y ajustes. */
const PORT = process.env.TEST_CONTENT_PORT ?? '3103'
const ADMIN = `http://admin.localhost:${PORT}`
const SITE = `http://localhost:${PORT}`
const PASSWORD = 'una-clave-larga'

type FakeStep = { text: string } | { tool: string; input: unknown }

test.describe.configure({ mode: 'serial' })
let context: BrowserContext
let page: Page

async function call(method: string, path: string, body?: unknown): Promise<string> {
  return page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
      return `${res.status} ${await res.text()}`
    },
    [method, path, body] as const,
  )
}
async function ok(method: string, path: string, body?: unknown): Promise<string> {
  const r = await call(method, path, body)
  expect(r.slice(0, 3), `${method} ${path}: ${r.slice(0, 200)}`).toBe('200')
  return r.slice(4)
}
const script = (steps: FakeStep[]) => ok('POST', '/api/_test/fake-script', { steps })

const SCHEMA = { label: 'Proyectos', fields: [{ name: 'titulo', type: 'text', required: true }, { name: 'anio', type: 'number' }, { name: 'cuerpo', type: 'richtext' }] }
const INDEX = '<!doctype html><html lang="es"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Estudio</title><h1>Estudio</h1><ul>{% for p in collections.proyectos.entries %}<li>{{ p.titulo }}</li>{% endfor %}</ul></html>'
const FORM = { fields: [{ name: 'nombre', type: 'text', required: true }, { name: 'mensaje', type: 'textarea' }] }

const nav = (name: string) => page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name })
const preview = () => page.frameLocator('iframe[title="Vista previa del borrador"]')

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  page = await context.newPage()
  await page.goto(`${ADMIN}/api/health`)
  await ok('POST', '/api/auth/install', { token: process.env.TEST_CONTENT_INSTALL_TOKEN, username: 'martin', password: PASSWORD })
  await ok('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await ok('PATCH', '/api/settings', { siteName: 'Estudio de prueba', locale: 'es', construction: false })
  await script([{ text: 'Hola.' }])
  await ok('POST', '/api/chat/start')
  await script([{ tool: 'save_brief', input: { audience: 'Clientes del estudio', goal: 'Mostrar las obras', references: ['estudio.example'], tone: 'Sobrio' } }, { text: 'Brief listo.' }])
  await ok('POST', '/api/chat/send', { text: 'Un estudio', attachmentIds: [] })
  await ok('POST', '/api/chat/brief/confirm')
  await script([
    {
      tool: 'create_proposal',
      input: {
        title: 'Obras',
        rationale: 'Lista',
        axes: { typography: 'Sans', structure: 'Lista', color: 'Papel', tone: 'Sobrio' },
        files: [
          { path: 'index.html', content: INDEX },
          { path: '_collections/proyectos/schema.json', content: JSON.stringify(SCHEMA) },
          { path: '_collections/proyectos/entries/casa-roja.json', content: JSON.stringify({ titulo: 'Casa roja', anio: 2021 }) },
          { path: '_forms/contacto.json', content: JSON.stringify(FORM) },
        ],
      },
    },
    { text: 'Una propuesta.' },
  ])
  await ok('POST', '/api/chat/send', { text: 'Propuestas', attachmentIds: [] })
  const proposals = JSON.parse(await ok('GET', '/api/proposals')) as { rounds: { proposals: { id: string }[] }[] }
  await script([{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'Seguimos.' }])
  await ok('POST', `/api/proposals/${proposals.rounds[0]!.proposals[0]!.id}/use`)
  // Publicado, así el formulario recibe envíos en el sitio público.
  const tree = JSON.parse(await ok('GET', '/api/versions')) as { draftId: string }
  await ok('POST', `/api/versions/${tree.draftId}/publish`)
})
test.afterAll(async () => {
  await context.close()
})

test('editar una entrada en la tabla crea una versión y se ve en la vista previa; deshacer la revierte', async () => {
  await page.goto(`${ADMIN}/`)
  await expect(preview().getByRole('listitem')).toHaveText(['Casa roja'])
  const before = (JSON.parse(await ok('GET', '/api/versions')) as { nodes: unknown[] }).nodes.length

  await nav('Contenido').click()
  await expect(page).toHaveURL(`${ADMIN}/content`)
  await expect(page.getByRole('heading', { name: 'Proyectos' })).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: 'casa-roja' })
  await expect(row).toContainText('Casa roja')
  await row.getByRole('button', { name: /Editar/ }).click()
  const editor = page.getByRole('form', { name: 'Editar la entrada casa-roja' })
  await editor.getByLabel('titulo *').fill('Casa azul')
  await editor.getByRole('button', { name: 'Guardar' }).click()
  await expect(editor).toBeHidden()
  await expect(page.getByRole('row').filter({ hasText: 'casa-roja' })).toContainText('Casa azul')

  const tree = JSON.parse(await ok('GET', '/api/versions')) as { nodes: { id: string; summary: string }[]; draftId: string }
  expect(tree.nodes.length).toBe(before + 1)
  expect(tree.nodes.find((n) => n.id === tree.draftId)!.summary).toBe('Contenido: Proyectos · editar casa-roja')

  // La vista previa del chat sigue al borrador nuevo.
  await nav('Chat').click()
  await expect(preview().getByRole('listitem')).toHaveText(['Casa azul'])

  // Deshacer (cabecera) vuelve a la versión anterior, también en la tabla.
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(preview().getByRole('listitem')).toHaveText(['Casa roja'])
  await nav('Contenido').click()
  await expect(page.getByRole('row').filter({ hasText: 'casa-roja' })).toContainText('Casa roja')
})

test('un requerido vacío muestra el error en el campo y no crea versión; agregar y borrar con confirmación', async () => {
  await page.goto(`${ADMIN}/content`)
  const count = async () => (JSON.parse(await ok('GET', '/api/versions')) as { nodes: unknown[] }).nodes.length
  const before = await count()
  await page.getByRole('row').filter({ hasText: 'casa-roja' }).getByRole('button', { name: /Editar/ }).click()
  const editor = page.getByRole('form', { name: 'Editar la entrada casa-roja' })
  await editor.getByLabel('titulo *').fill('')
  await editor.getByRole('button', { name: 'Guardar' }).click()
  await expect(editor.getByText('Es obligatorio.')).toBeVisible()
  expect(await count()).toBe(before)
  await editor.getByRole('button', { name: 'Cancelar' }).click()

  await page.getByRole('button', { name: '+ Agregar entrada' }).click()
  const add = page.getByRole('form', { name: 'Entrada nueva' })
  await add.getByLabel('titulo *').fill('Galpón Ñandú')
  await add.getByLabel('anio').fill('2019')
  await add.getByRole('button', { name: 'Agregar' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'galpon-nandu' })).toContainText('2019')

  await page.getByRole('row').filter({ hasText: 'galpon-nandu' }).getByRole('button', { name: /Borrar/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Borrar entrada' })
  await expect(dialog).toContainText('galpon-nandu')
  await dialog.getByRole('button', { name: 'Borrar entrada' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'galpon-nandu' })).toHaveCount(0)
  expect(await count()).toBe(before + 2)
})

test('envíos: lo que manda un visitante se ve como texto, sin enlaces; se borra con confirmación', async () => {
  const res = await page.request.post(`${SITE}/_forms/contacto`, {
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    data: { nombre: '<b>Ana</b>', mensaje: 'Mirá https://ejemplo.com/x\n[link](javascript:alert(1))' },
  })
  expect(res.status()).toBe(200)
  await page.goto(`${ADMIN}/submissions`)
  const table = page.getByRole('table')
  const row = table.getByRole('row').filter({ hasText: '<b>Ana</b>' })
  await expect(row).toContainText('https://ejemplo.com/x')
  await expect(row).toContainText('[link](javascript:alert(1))')
  await expect(row.getByText('Nuevo')).toBeVisible()
  await expect(table.locator('a, b')).toHaveCount(0)

  await row.getByRole('button', { name: 'Marcar leído' }).click()
  await expect(table.getByRole('row').filter({ hasText: '<b>Ana</b>' }).getByText('Leído', { exact: true })).toBeVisible()
  await table.getByRole('row').filter({ hasText: '<b>Ana</b>' }).getByRole('button', { name: 'Borrar' }).click()
  await page.getByRole('dialog', { name: 'Borrar envío' }).getByRole('button', { name: 'Borrar envío' }).click()
  await expect(page.getByText('Sin envíos en este formulario.')).toBeVisible()
})

test('archivos: el código de una plantilla se lee como texto', async () => {
  await page.goto(`${ADMIN}/files`)
  await page.getByRole('navigation', { name: 'Archivos' }).getByRole('button', { name: /index\.html/ }).click()
  const code = page.getByLabel('Contenido de index.html')
  await expect(code).toContainText('{% for p in collections.proyectos.entries %}')
  await expect(page.getByRole('heading', { name: 'Estudio', exact: true })).toHaveCount(0)
})

test('ajustes: el aviso de bifurcación en Contenido lleva al historial, donde los límites fuera de rango se rechazan', async () => {
  // El nivel se mide contra la línea principal. Con el máximo en 1: desde el borrador B se sigue
  // (uno → dos), se deshace y se cambia otra vez (uno → tres: «dos» queda en el nivel 1, se puede).
  // Al volver a B y editar, la línea uno → tres pasaría a ser rama y «dos», rama de esa rama: nivel 2.
  await ok('PATCH', '/api/settings', { maxForkDepth: 1 })
  await ok('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Rama uno' } })
  await ok('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Rama dos' } })
  await ok('POST', '/api/versions/undo')
  await ok('PUT', '/api/content/proyectos/casa-roja', { data: { titulo: 'Rama tres' } })
  await ok('POST', '/api/versions/undo')
  await ok('POST', '/api/versions/undo')
  await page.goto(`${ADMIN}/content`)
  await page.getByRole('row').filter({ hasText: 'casa-roja' }).getByRole('button', { name: /Editar/ }).click()
  await page.getByRole('form', { name: 'Editar la entrada casa-roja' }).getByLabel('titulo *').fill('Nivel dos')
  await page.getByRole('button', { name: 'Guardar' }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'más niveles que el máximo' })
  await expect(alert).toBeVisible()
  await expect(alert).toContainText('Archivá las ramas más profundas')
  await alert.getByRole('button', { name: 'Abrir Ajustes → Historial' }).click()
  await expect(page).toHaveURL(`${ADMIN}/settings#settings-history`)

  const history = page.locator('#settings-history')
  await expect(history.getByLabel('Niveles que se guardan al compactar')).toBeFocused()
  await expect(history.getByLabel('Máximo de niveles de bifurcación')).toBeInViewport()
  await history.getByLabel('Máximo de niveles de bifurcación').fill('0')
  await history.getByRole('button', { name: 'Guardar' }).click()
  await expect(history.getByText('Un entero de 1 a 50.')).toBeVisible()
  await history.getByLabel('Máximo de niveles de bifurcación').fill('12')
  await history.getByRole('button', { name: 'Guardar' }).click()
  await expect(history.getByText('Guardado')).toBeVisible()
  expect(JSON.parse(await ok('GET', '/api/settings')).maxForkDepth).toBe(12)
})

test('cuenta: contraseña actual incorrecta se marca; la correcta la cambia', async () => {
  await page.goto(`${ADMIN}/settings`)
  const account = page.getByRole('region', { name: 'Cuenta' })
  await account.getByLabel('Contraseña actual').fill('no-es-esta-clave')
  await account.getByLabel('Contraseña nueva').fill('otra-clave-bien-larga')
  await account.getByLabel('Repetir la nueva').fill('otra-clave-bien-larga')
  await account.getByRole('button', { name: 'Cambiar contraseña' }).click()
  await expect(account.getByText('La contraseña actual no es esa.')).toBeVisible()
  await account.getByLabel('Contraseña actual').fill(PASSWORD)
  await account.getByRole('button', { name: 'Cambiar contraseña' }).click()
  await expect(account.getByText('Contraseña cambiada. Las otras sesiones se cerraron.')).toBeVisible()
  // Esta sesión sigue.
  expect((await call('GET', '/api/me')).slice(0, 3)).toBe('200')
})
