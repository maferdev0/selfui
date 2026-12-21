/**
 * Capturas del árbol de versiones (docs/design/versions-{linear,forks,nested,compare,publish,errors}-{light,dark}.png),
 * a 2x, con un historial armado por la API sobre el proveedor simulado.
 * Uso: npx tsx scripts/versions-screenshots.ts
 */
import { chromium, type Page } from '@playwright/test'
import globalSetup from '../tests/e2e/global-setup.js'

const ADMIN = `http://admin.localhost:3102`

type Step = { text: string } | { tool: string; input: unknown }

async function call(page: Page, method: string, path: string, body?: unknown): Promise<string> {
  return page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
      return `${res.status} ${await res.text()}`
    },
    [method, path, body] as const,
  )
}
async function ok(page: Page, method: string, path: string, body?: unknown) {
  const r = await call(page, method, path, body)
  if (!r.startsWith('200')) throw new Error(`${method} ${path}: ${r.slice(0, 200)}`)
  return r.slice(4)
}
const script = (page: Page, steps: Step[]) => ok(page, 'POST', '/api/_test/fake-script', { steps })

/** Una portada con carácter propio para cada versión (así las miniaturas se distinguen). */
function site(o: { bg: string; ink: string; accent: string; font: string; title: string; lead: string; extra?: string }) {
  const css = `body{margin:0;background:${o.bg};color:${o.ink};font-family:${o.font}}header{display:flex;justify-content:space-between;padding:28px 64px;border-bottom:2px solid ${o.ink};font:600 14px/1 Helvetica,Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase}main{padding:80px 64px;display:grid;grid-template-columns:1.4fr 1fr;gap:56px}h1{font-size:96px;line-height:.92;margin:0;letter-spacing:-.03em}p{font-size:22px;line-height:1.45;max-width:28ch}.cta{display:inline-block;margin-top:28px;padding:18px 28px;background:${o.accent};color:${o.bg};font:700 16px Helvetica,Arial,sans-serif}aside{border-left:2px solid ${o.ink};padding-left:32px;font:17px/1.6 Helvetica,Arial,sans-serif}aside b{display:block;font-size:56px;color:${o.accent}}`
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Rueda Libre</title><style>${css}</style></head><body><header><span>Rueda Libre</span><span>Turnos · Precios · Contacto</span></header><main><div><h1>${o.title}</h1><p>${o.lead}</p><span class="cta">Pedí un turno</span></div><aside><b>24 h</b>service completo.<br><br>${o.extra ?? 'Durazno 1420 · 9 a 18'}</aside></main></body></html>`
}

const V = {
  base: site({ bg: '#f6f1e7', ink: '#1d1a15', accent: '#1d1a15', font: 'Georgia,serif', title: 'Bicicletas que vuelven a andar.', lead: 'Arreglos en el día para el barrio.' }),
  hero: site({ bg: '#f6f1e7', ink: '#1d1a15', accent: '#b8321a', font: 'Georgia,serif', title: 'Tu bici, lista hoy.', lead: 'Arreglos en el día, desde una cámara hasta un service.' }),
  prices: site({ bg: '#f6f1e7', ink: '#1d1a15', accent: '#b8321a', font: 'Georgia,serif', title: 'Tu bici, lista hoy.', lead: 'Pinchazo $350 · Frenos $900 · Service $2.400', extra: 'Precios a la vista.' }),
  hours: site({ bg: '#f6f1e7', ink: '#1d1a15', accent: '#b8321a', font: 'Georgia,serif', title: 'Tu bici, lista hoy.', lead: 'Pinchazo $350 · Frenos $900 · Service $2.400', extra: 'Lunes a sábado, 9 a 18 h.' }),
  dark: site({ bg: '#1b1f1a', ink: '#efe8d6', accent: '#f2c14e', font: 'Impact,Haettenschweiler,sans-serif', title: 'TALLER DE BARRIO', lead: 'Como la pizarra del taller: precios y tiempos a la vista.' }),
  darkBig: site({ bg: '#1b1f1a', ink: '#efe8d6', accent: '#f2c14e', font: 'Impact,Haettenschweiler,sans-serif', title: 'RUEDA LIBRE', lead: 'Pinchazo en 15 minutos. Service en el día.' }),
  swiss: site({ bg: '#ffffff', ink: '#111111', accent: '#e30613', font: 'Helvetica,Arial,sans-serif', title: 'Taller de bicis.', lead: 'Gomería, frenos, cambios, service completo.' }),
  swissRed: site({ bg: '#e30613', ink: '#ffffff', accent: '#111111', font: 'Helvetica,Arial,sans-serif', title: 'Taller de bicis.', lead: 'Retiro a domicilio en el barrio.' }),
  contact: site({ bg: '#f6f1e7', ink: '#1d1a15', accent: '#b8321a', font: 'Georgia,serif', title: 'Tu bici, lista hoy.', lead: 'Escribinos por WhatsApp: 099 246 813', extra: 'Lunes a sábado, 9 a 18 h.' }),
}

/** Un turno de desarrollo que reescribe la portada; `summary` es el resumen de una línea del nodo. */
async function change(page: Page, html: string, summary: string) {
  await script(page, [{ tool: 'write_file', input: { path: 'index.html', content: html } }, { text: 'Listo.' }])
  await script(page, [{ text: summary }])
  await ok(page, 'POST', '/api/chat/send', { text: summary, attachmentIds: [] })
}

async function capture(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready)
  for (const theme of ['light', 'dark'] as const) {
    await p.evaluate((t) => { localStorage.setItem('selfui.theme', t); document.documentElement.dataset.theme = t }, theme)
    await p.mouse.move(0, 0)
    await p.waitForTimeout(1200)
    await p.screenshot({ path: `docs/design/versions-${name}-${theme}.png` })
  }
}

const teardown = await globalSetup()
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--no-proxy-server'] })
try {
  const context = await browser.newContext({ locale: 'es-UY', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const p = await context.newPage()
  await p.goto(`${ADMIN}/api/health`)
  await ok(p, 'POST', '/api/auth/install', { token: process.env.TEST_VERSIONS_INSTALL_TOKEN, username: 'martin', password: 'una-clave-larga' })
  await ok(p, 'PUT', '/api/models/current', { ref: 'fake:basic', effort: 'medium' })
  await ok(p, 'PATCH', '/api/settings', { siteName: 'Rueda Libre', locale: 'es' })
  await script(p, [{ text: 'Hola.' }])
  await ok(p, 'POST', '/api/chat/start')
  await script(p, [{ tool: 'save_brief', input: { audience: 'Vecinos del barrio', goal: 'Que pidan turno', references: ['taller-norte.example'], tone: 'Cercano' } }, { text: 'Brief.' }])
  await ok(p, 'POST', '/api/chat/send', { text: 'Un taller', attachmentIds: [] })
  await ok(p, 'POST', '/api/chat/brief/confirm')
  await script(p, [
    { tool: 'create_proposal', input: { title: 'Editorial', rationale: 'Sobria', axes: { typography: 'Serif', structure: 'Dos columnas', color: 'Papel', tone: 'Sereno' }, files: [{ path: 'index.html', content: V.base }] } },
    { text: 'Una.' },
  ])
  await ok(p, 'POST', '/api/chat/send', { text: 'Propuestas', attachmentIds: [] })
  const proposals = JSON.parse(await ok(p, 'GET', '/api/proposals')) as { rounds: { proposals: { id: string }[] }[] }
  await script(p, [{ tool: 'save_style_guide', input: { markdown: '# Manual' } }, { text: 'Seguimos.' }])
  await ok(p, 'POST', `/api/proposals/${proposals.rounds[0]!.proposals[0]!.id}/use`)

  // 1. Historial lineal.
  await change(p, V.hero, 'Portada más directa: «Tu bici, lista hoy» y el botón en rojo')
  await change(p, V.prices, 'Precios a la vista en la bajada')
  await change(p, V.hours, 'Horario de atención en la columna lateral')
  const tree = JSON.parse(await ok(p, 'GET', '/api/versions')) as { nodes: { id: string; summary: string }[] }
  await ok(p, 'POST', `/api/versions/${tree.nodes[2]!.id}/publish`)
  await ok(p, 'POST', `/api/versions/${tree.nodes[1]!.id}/pin`, { on: true })
  await p.goto(`${ADMIN}/versions`)
  await p.getByRole('tree').waitFor()
  await p.getByRole('treeitem').filter({ hasText: 'Horario de atención' }).click()
  await capture(p, 'linear')

  // 2. Una rama desplegada y un brote: desde "Precios" se probó otra dirección; desde la base, la suiza.
  await ok(p, 'POST', `/api/versions/${tree.nodes[2]!.id}/goto`)
  await change(p, V.dark, 'Prueba: pizarrón oscuro con amarillo tiza')
  await change(p, V.darkBig, 'Pizarrón: el nombre del taller como título')
  await ok(p, 'POST', `/api/versions/${tree.nodes[0]!.id}/goto`)
  await change(p, V.swiss, 'Prueba: retícula suiza en blanco y rojo')
  await change(p, V.swissRed, 'Suiza: fondo rojo y retiro a domicilio')
  await ok(p, 'POST', `/api/versions/${tree.nodes[3]!.id}/goto`)
  await change(p, V.contact, 'WhatsApp del taller en la portada')
  await p.goto(`${ADMIN}/versions`)
  await p.getByRole('treeitem').filter({ hasText: /rama plegada/i }).filter({ hasText: 'Pizarrón' }).click()
  await p.getByRole('treeitem').filter({ hasText: 'Pizarrón: el nombre' }).and(p.locator('[data-kind="node"]')).click()
  await capture(p, 'forks')

  // 3. Rama anidada: desde la primera versión del pizarrón, otra variante; desplegada.
  const t2 = JSON.parse(await ok(p, 'GET', '/api/versions')) as { nodes: { id: string; summary: string }[] }
  const chalk = t2.nodes.find((n) => n.summary.startsWith('Prueba: pizarrón'))!
  await ok(p, 'POST', `/api/versions/${chalk.id}/goto`)
  await change(p, V.dark.replace('TALLER DE BARRIO', 'BICIS AL DÍA'), 'Pizarrón: título «Bicis al día»')
  await ok(p, 'POST', `/api/versions/${t2.nodes.find((n) => n.summary.startsWith('WhatsApp'))!.id}/goto`)
  await p.goto(`${ADMIN}/versions`)
  // La línea de la rama sigue a lo más nuevo ("Bicis al día"); la variante anterior queda como brote.
  await p.getByRole('treeitem').filter({ hasText: /rama plegada/i }).filter({ hasText: 'Pizarrón: el nombre' }).click()
  await p.getByRole('treeitem').filter({ hasText: 'Pizarrón: el nombre' }).and(p.locator('[data-kind="node"]')).click()
  await capture(p, 'nested')

  // 4. Comparación.
  await p.getByRole('treeitem').filter({ hasText: 'WhatsApp del taller' }).click()
  await p.getByRole('region', { name: /^Versión / }).getByRole('button', { name: 'Comparar con…' }).click()
  await p.getByRole('treeitem').filter({ hasText: 'Pizarrón: el nombre' }).and(p.locator('[data-kind="node"]')).click()
  await p.getByRole('region', { name: 'Comparación' }).waitFor()
  await capture(p, 'compare')

  // 5. El diálogo de publicar, sobre el árbol.
  await p.goto(`${ADMIN}/versions`)
  await p.getByRole('tree').waitFor()
  for (const theme of ['light', 'dark'] as const) {
    // Con el diálogo abierto el resto de la página queda inerte: el tema se elige antes de abrirlo.
    await p.evaluate((t) => { localStorage.setItem('selfui.theme', t); document.documentElement.dataset.theme = t }, theme)
    await p.getByRole('button', { name: 'Publicar', exact: true }).first().click()
    await p.getByRole('dialog').waitFor()
    await p.mouse.move(0, 0)
    await p.waitForTimeout(600)
    await p.screenshot({ path: `docs/design/versions-publish-${theme}.png` })
    await p.keyboard.press('Escape')
  }

  // 6. Un borrador con errores (una página sin meta viewport): el aviso bajo la cabecera y la lista en su ficha.
  await change(p, '<!doctype html><html lang="es"><title>Sin viewport</title><h1>Rueda Libre</h1></html>', 'Portada sin meta viewport')
  await p.goto(`${ADMIN}/versions`)
  await p.locator('#draft-errors').getByRole('link', { name: 'Ver en Versiones' }).click()
  await p.locator('.vpanel-errors').waitFor()
  await capture(p, 'errors')
  await context.close()
} finally {
  await browser.close()
  await teardown()
}
