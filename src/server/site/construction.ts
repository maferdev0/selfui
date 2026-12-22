import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Settings } from '../settings.js'

const TEMPLATE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'placeholder.html'), 'utf8')

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ENTITIES[ch]!)

const DEFAULT_TEXT = { es: 'Sitio en construcción', en: 'Site under construction' }

/** El texto de la página: el del dueño o, si no lo tocó, el de fábrica en el idioma por defecto. */
export const constructionText = (settings: Settings): string => settings.get('constructionText') ?? DEFAULT_TEXT[settings.get('locale')]

/**
 * La página «Sitio en construcción»: el texto de Ajustes (escapado) y nada más; ni el nombre del
 * sitio ni nada de la instalación. `noindex` agrega la etiqueta para buscadores.
 */
export function constructionPage(settings: Settings, { noindex }: { noindex: boolean }): string {
  const note = settings.get('constructionNote')
  const parts: Record<string, string> = {
    lang: settings.get('locale'),
    robots: noindex ? '\n<meta name="robots" content="noindex,nofollow">' : '',
    text: escapeHtml(constructionText(settings)),
    note: note ? `<p>${escapeHtml(note)}</p>` : '',
  }
  // Una sola pasada y con función: un texto con `{{note}}` o `$&` sale tal cual.
  return TEMPLATE.replace(/\{\{(\w+)\}\}/g, (_, key: string) => parts[key]!)
}

/** La página no pide nada: ni recursos, ni guiones, ni formularios, ni marcos. */
const CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

/** Cabeceras de toda respuesta a un visitante con el modo encendido: que nadie la guarde ni la indexe. */
export const CONSTRUCTION_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cache-Control': 'no-store',
  Vary: 'Cookie',
}

export function constructionResponse(settings: Settings): Response {
  return new Response(constructionPage(settings, { noindex: true }), {
    status: 503,
    headers: { ...CONSTRUCTION_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '3600' },
  })
}
