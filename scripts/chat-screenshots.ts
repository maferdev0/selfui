/**
 * Capturas del chat en cada etapa (docs/design/chat-{brief,brief-card,proposals,build}-{light,dark}.png),
 * a 2x, con una conversación guionada en el proveedor simulado.
 * Uso: npx tsx scripts/chat-screenshots.ts
 */
import { chromium, type Page } from '@playwright/test'
import globalSetup from '../tests/e2e/global-setup.js'

const ADMIN = `http://admin.localhost:3101`

type Step = { text: string } | { tool: string; input: unknown }

async function call(page: Page, method: string, path: string, body?: unknown): Promise<number> {
  return page.evaluate(
    async ([m, p, b]) => (await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })).status,
    [method, path, body] as const,
  )
}

async function script(page: Page, steps: Step[]) {
  if ((await call(page, 'POST', '/api/_test/fake-script', { steps })) !== 200) throw new Error('no se pudo guionar el simulado')
}

const page = (title: string, css: string, body: string) => ({
  path: 'index.html',
  content: `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${css}</style></head><body>${body}</body></html>`,
})

const EDITORIAL = page(
  'Rueda Libre',
  `body{margin:0;font-family:Georgia,serif;background:#f6f1e7;color:#1d1a15}header{display:flex;justify-content:space-between;padding:28px 64px;border-bottom:1px solid #1d1a15;font:600 14px/1 Helvetica,Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase}main{display:grid;grid-template-columns:1.3fr 1fr;gap:56px;padding:72px 64px}h1{font-size:88px;line-height:.95;margin:0;font-weight:400;letter-spacing:-.02em}p{font-size:21px;line-height:1.5;max-width:30ch}a.cta{display:inline-block;margin-top:24px;padding:16px 26px;background:#1d1a15;color:#f6f1e7;text-decoration:none;font:600 15px Helvetica,Arial,sans-serif}aside{border-left:1px solid #1d1a15;padding-left:32px;font:15px/1.6 Helvetica,Arial,sans-serif}aside b{display:block;font-size:44px;font-family:Georgia,serif;font-weight:400}`,
  `<header><span>Rueda Libre — taller</span><span>Turnos · Precios · Contacto</span></header><main><div><h1>Bicicletas que vuelven a andar.</h1><p>Arreglos en el día para el barrio, desde una cámara pinchada hasta una puesta a punto completa.</p><a class="cta" href="/turnos">Pedí un turno: 2468 1357</a></div><aside><b>24 h</b>es lo que tarda un service completo.<br><br><b>9–18</b>de lunes a sábado, en Durazno 1420.</aside></main>`,
)
const SWISS = page(
  'Rueda Libre',
  `body{margin:0;font-family:Helvetica,Arial,sans-serif;background:#fff;color:#111}nav{display:grid;grid-template-columns:repeat(4,1fr);border-bottom:6px solid #e30613;padding:20px 48px;font-size:13px;font-weight:700}h1{font-size:120px;line-height:.85;letter-spacing:-.05em;margin:56px 48px 0;font-weight:800}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:24px;margin:48px}.grid div{border-top:2px solid #111;padding-top:12px;font-size:16px;line-height:1.4}.grid strong{display:block;font-size:30px}`,
  `<nav><span>RUEDA LIBRE</span><span>TURNOS</span><span>PRECIOS</span><span>CONTACTO</span></nav><h1>Taller<br>de bicis.</h1><div class="grid"><div><strong>01</strong>Gomería y cámaras</div><div><strong>02</strong>Frenos y cambios</div><div><strong>03</strong>Service completo</div><div><strong>04</strong>Retiro a domicilio</div></div>`,
)
const WORKSHOP = page(
  'Rueda Libre',
  `body{margin:0;font-family:'Courier New',monospace;background:#20241f;color:#e9e4d4}header{padding:40px 56px;border-bottom:1px dashed #e9e4d4}h1{font-size:64px;margin:0;font-family:Impact,Haettenschweiler,sans-serif;letter-spacing:.02em;text-transform:uppercase;color:#f2c14e}ul{list-style:none;margin:0;padding:40px 56px;display:grid;gap:14px;font-size:20px}li::before{content:'→ ';color:#f2c14e}footer{padding:0 56px;font-size:15px;opacity:.8}`,
  `<header><h1>Rueda Libre</h1><p>Taller de barrio · desde 1998</p></header><ul><li>Pinchazo: 15 minutos</li><li>Ajuste de frenos y cambios</li><li>Service completo en el día</li></ul><footer>Durazno 1420 · 2468 1357</footer>`,
)

const proposal = (title: string, rationale: string, axes: Record<string, string>, file: { path: string; content: string }) => ({
  tool: 'create_proposal',
  input: { title, rationale, axes, files: [file] },
})

async function capture(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready)
  for (const theme of ['light', 'dark'] as const) {
    await p.evaluate((t) => { localStorage.setItem('selfui.theme', t); document.documentElement.dataset.theme = t }, theme)
    await p.mouse.move(0, 0)
    await p.waitForTimeout(400)
    await p.screenshot({ path: `docs/design/chat-${name}-${theme}.png` })
  }
}

const teardown = await globalSetup()
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--no-proxy-server'] })
try {
  const context = await browser.newContext({ locale: 'es-UY', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const p = await context.newPage()
  await p.goto(`${ADMIN}/api/health`)
  await call(p, 'POST', '/api/auth/install', { token: process.env.TEST_CHAT_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })
  await call(p, 'PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await call(p, 'PATCH', '/api/settings', { siteName: 'Rueda Libre', locale: 'es' })

  const composer = p.getByRole('textbox', { name: 'Mensaje' })
  const log = p.getByRole('log', { name: /conversación/i })
  const send = async (text: string, wait: string) => {
    await composer.fill(text)
    await composer.press('Enter')
    await log.getByText(wait).first().waitFor()
    await p.getByRole('button', { name: 'Enviar' }).waitFor()
  }

  // 1. Brief: el asistente abre y pregunta.
  await script(p, [{ text: 'Hola. Soy el asistente de este sitio: vamos a armarlo conversando.\n\nPara empezar, **¿para quién es la página?** Contame quién la va a visitar y qué tendría que poder hacer ahí.' }])
  await p.goto(`${ADMIN}/`)
  await log.getByText('¿para quién es la página?').waitFor()
  await script(p, [
    { tool: 'list_files', input: {} },
    {
      text: 'Perfecto, un taller de barrio. Anoto lo que entendí hasta ahora:\n\n| Tema | Lo que sé |\n| --- | --- |\n| Público | Vecinos que necesitan un arreglo rápido |\n| Objetivo | Que llamen o pidan turno |\n\nUna más: **¿qué tono querés?** ¿Más artesanal o más técnico?',
    },
  ])
  await send('Es para mi taller de bicicletas, Rueda Libre. Sobre todo gente del barrio que necesita un arreglo rápido.', 'qué tono querés')
  await capture(p, 'brief')

  // 2. Brief para confirmar.
  await script(p, [
    {
      tool: 'save_brief',
      input: {
        audience: 'Vecinos del barrio con una bici que necesita arreglo, que buscan algo rápido y confiable',
        goal: 'Que pidan turno por teléfono o se acerquen al taller',
        references: ['taller-norte.example', 'Carteles pintados a mano de los talleres de los 80'],
        tone: 'Cercano, directo, de oficio',
        notes: 'Mostrar horario y dirección en la primera pantalla.',
      },
    },
    { text: 'Te dejo el brief. Si algo no cierra, corregilo y lo ajusto.' },
  ])
  await send('Cercano, de oficio. Nada de jerga.', 'Te dejo el brief')
  await p.getByRole('region', { name: /brief para confirmar/i }).waitFor()
  await capture(p, 'brief-card')

  // 3. Propuestas.
  await script(p, [
    proposal('Editorial', 'Un cartel de taller hecho revista: confianza por la tipografía.', { typography: 'Serif de lectura, versalitas', structure: 'Portada a dos columnas', color: 'Papel y tinta', tone: 'Sereno, de oficio' }, EDITORIAL),
    proposal('Suiza', 'Retícula estricta y un solo rojo: se entiende de un vistazo.', { typography: 'Grotesca pesada', structure: 'Retícula de cuatro', color: 'Blanco y rojo señal', tone: 'Directo' }, SWISS),
    proposal('Pizarrón', 'Como la pizarra del taller: precios y tiempos a la vista.', { typography: 'Condensada y mono', structure: 'Lista única', color: 'Verde pizarra y tiza', tone: 'De barrio' }, WORKSHOP),
    { text: 'Ahí van tres direcciones bien distintas. Elegí una o pedime más.' },
  ])
  await p.getByRole('region', { name: /brief para confirmar/i }).getByRole('button', { name: 'Está bien' }).click()
  await log.getByText('tres direcciones').waitFor()
  await p.getByRole('region', { name: 'Propuestas' }).getByRole('article').nth(2).waitFor()
  await p.waitForTimeout(800)
  await capture(p, 'proposals')

  // 4. Desarrollo con vista previa.
  await script(p, [
    { tool: 'save_style_guide', input: { markdown: '# Manual de Rueda Libre\n\nSerif de lectura, papel y tinta.' } },
    { text: 'Elegiste **Editorial**. Guardé el manual de estilo; ahora sumo la página de turnos.' },
  ])
  await p.getByRole('region', { name: 'Propuestas' }).getByRole('article', { name: 'Editorial' }).getByRole('button', { name: 'Usar esta' }).click()
  await log.getByText('Guardé el manual de estilo').waitFor()
  await p.getByRole('button', { name: 'Enviar' }).waitFor()
  await script(p, [
    { tool: 'read_file', input: { path: 'index.html' } },
    { tool: 'write_file', input: { path: 'turnos.html', content: '<!doctype html><html lang="es"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Turnos</title><h1>Turnos</h1><p>Llamá al 2468 1357.</p></html>' } },
    {
      text: 'Listo: sumé **/turnos** con el teléfono bien visible. El enlace de la portada ya apunta ahí:\n\n```html\n<a class="cta" href="/turnos">Pedí un turno: 2468 1357</a>\n```\n\n¿Agrego precios orientativos?',
    },
  ])
  await send('Sumá una página de turnos con el teléfono.', 'Agrego precios')
  await p.frameLocator('iframe[title="Vista previa del borrador"]').getByText('Bicicletas que vuelven a andar.').waitFor()
  await p.waitForTimeout(500)
  await capture(p, 'build')

  // 5. Menú contextual (clic derecho en la conversación) y la barra de búsqueda que abre.
  const box = (await log.boundingBox())!
  await p.mouse.click(box.x + box.width / 2, box.y + 80, { button: 'right' })
  await p.getByRole('menu').waitFor()
  await capture(p, 'context-menu')
  await p.getByRole('menuitem', { name: 'Buscar' }).click()
  await p.getByRole('searchbox').fill('turnos')
  await capture(p, 'search')
  await p.getByRole('button', { name: 'Cerrar la búsqueda' }).click()

  // 6. Aviso al copiar: una toma por tema, cada una con el aviso recién mostrado.
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  for (const theme of ['light', 'dark'] as const) {
    await p.evaluate((t) => { localStorage.setItem('selfui.theme', t); document.documentElement.dataset.theme = t }, theme)
    await log.getByRole('button', { name: 'Copiar texto' }).last().click()
    await p.getByText('Texto copiado').waitFor()
    await p.waitForTimeout(250)
    await p.screenshot({ path: `docs/design/chat-toast-${theme}.png` })
    await p.getByText('Texto copiado').waitFor({ state: 'detached' })
  }

  // 7. Una imagen adjunta en el compositor, con su miniatura.
  await p.locator('#composer-files').setInputFiles('src/web/public/logo-512.png')
  await p.locator('.chip-thumb').waitFor()
  await composer.fill('Usá este logo en la cabecera.')
  await p.locator('.chip[data-status="ready"]').waitFor()
  await capture(p, 'composer-image')

  // 8. Barra lateral plegada a íconos.
  await p.getByRole('button', { name: 'Plegar la barra lateral' }).click()
  await p.waitForTimeout(300)
  await capture(p, 'sidebar-collapsed')
  await p.getByRole('button', { name: 'Desplegar la barra lateral' }).click()
} finally {
  await browser.close()
  await teardown()
}
