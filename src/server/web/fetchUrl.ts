import { lookup } from 'node:dns/promises'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIP, isIPv4, isIPv6 } from 'node:net'
import { pipeline, type Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

/** La URL apunta a algo que no se lee: esquema, puerto o dirección no pública (en cualquier salto). */
export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlockedUrlError'
  }
}

export interface FetchedPage {
  finalUrl: string
  title: string
  text: string
}

export const MAX_REDIRECTS = 5
export const TIMEOUT_MS = 10_000
export const MAX_BYTES = 2 * 1024 * 1024
export const MAX_CHARS = 40_000
/** Genérico y fijo: no identifica la instalación. */
export const USER_AGENT = 'Mozilla/5.0 (compatible; selfui-reader/1.0)'
const ALLOWED_PORTS = new Set([80, 443])

// ---------------------------------------------------------------------------
// Direcciones

function v4Bytes(ip: string): number[] | null {
  if (!isIPv4(ip)) return null
  return ip.split('.').map(Number)
}

function v6Bytes(ip: string): number[] | null {
  let s = ip.replace(/%.*$/, '')
  if (!isIPv6(s)) return null
  // IPv4 incrustada al final (::ffff:1.2.3.4) → dos grupos hexadecimales.
  const lastColon = s.lastIndexOf(':')
  const tail = s.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = v4Bytes(tail)
    if (!v4) return null
    s = `${s.slice(0, lastColon + 1)}${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const rest = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : null
  const groups = rest === null ? head : [...head, ...Array<string>(8 - head.length - rest.length).fill('0'), ...rest]
  if (groups.length !== 8) return null
  const out: number[] = []
  for (const g of groups) {
    const n = parseInt(g, 16)
    if (!/^[0-9a-f]{1,4}$/i.test(g) || Number.isNaN(n)) return null
    out.push(n >> 8, n & 0xff)
  }
  return out
}

function v4IsPublic([a, b, c]: number[]): boolean {
  if (a === undefined || b === undefined || c === undefined) return false
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false // "esta red", privada, loopback, multicast, reservada, difusión
  if (a === 100 && (b & 0xc0) === 64) return false // CGNAT 100.64/10 (incluye metadatos de algunas nubes)
  if (a === 169 && b === 254) return false // link-local, metadatos 169.254.169.254
  if (a === 172 && (b & 0xf0) === 16) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false // asignaciones IETF, TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false // relé 6to4
  if (a === 198 && (b & 0xfe) === 18) return false // pruebas de rendimiento
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  return true
}

/**
 * true solo para direcciones unicast globales. Rechaza loopback, privadas, link-local, CGNAT,
 * ULA, multicast, sin especificar, documentación, metadatos de nube y las IPv6 que embeben una
 * IPv4 no pública (mapeadas, NAT64, 6to4). Cualquier cosa que no sea una IP → false.
 */
export function isPublicAddress(ip: string): boolean {
  const v4 = v4Bytes(ip)
  if (v4) return v4IsPublic(v4)
  const b = v6Bytes(ip)
  if (!b) return false
  if (b.slice(0, 10).every((x) => x === 0)) {
    // ::ffff:a.b.c.d (mapeada) se juzga como IPv4; el resto de ::/80 (::, ::1, compatibles) no es pública.
    return b[10] === 0xff && b[11] === 0xff ? v4IsPublic(b.slice(12)) : false
  }
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    // 64:ff9b::/96 (NAT64) embebe una IPv4; 64:ff9b:1::/48 es de uso local.
    return b.slice(4, 12).every((x) => x === 0) ? v4IsPublic(b.slice(12)) : false
  }
  if ((b[0]! & 0xe0) !== 0x20) return false // fuera de 2000::/3: ULA, link-local, site-local, multicast, reservadas
  if (b[0] === 0x20 && b[1] === 0x01 && b[2]! < 0x02) return false // 2001::/23 IETF (incluye Teredo)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return false // documentación
  if (b[0] === 0x20 && b[1] === 0x02) return v4IsPublic(b.slice(2, 6)) // 6to4
  if (b[0] === 0x3f && b[1] === 0xff && (b[2]! & 0xf0) === 0) return false // documentación 3fff::/20
  return true
}

// ---------------------------------------------------------------------------
// HTML → texto

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—',
  ndash: '–', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·', bull: '•', euro: '€',
  iexcl: '¡', iquest: '¿', deg: '°', ordf: 'ª', ordm: 'º', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', ccedil: 'ç',
  Ccedil: 'Ç', agrave: 'à', egrave: 'è', ograve: 'ò', atilde: 'ã', otilde: 'õ', acirc: 'â', ecirc: 'ê', ocirc: 'ô',
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name] ?? whole
  })
}

/** Minúsculas solo ASCII: conserva las posiciones para cortar el original. */
const asciiLower = (s: string) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase())

const HIDDEN = /<(script|style|noscript|template|svg|math|head|iframe|object|canvas|select)\b/g

/** Quita comentarios y bloques no visibles en tiempo lineal (un bloque sin cierre se lleva el resto). */
function dropHidden(html: string): string {
  const lower = asciiLower(html)
  let out = ''
  let i = 0
  while (i < html.length) {
    const comment = lower.indexOf('<!--', i)
    HIDDEN.lastIndex = i
    const m = HIDDEN.exec(lower)
    const blockAt = m ? m.index : -1
    if (comment === -1 && blockAt === -1) break
    if (comment !== -1 && (blockAt === -1 || comment < blockAt)) {
      out += `${html.slice(i, comment)} `
      const end = lower.indexOf('-->', comment + 4)
      i = end === -1 ? html.length : end + 3
    } else {
      out += `${html.slice(i, blockAt)} `
      const close = lower.indexOf(`</${m![1]}`, HIDDEN.lastIndex)
      const end = close === -1 ? -1 : lower.indexOf('>', close)
      i = end === -1 ? html.length : end + 1
    }
  }
  return out + html.slice(i)
}

const BLOCK = /<\/?(?:p|div|section|article|header|footer|main|nav|aside|h[1-6]|ul|ol|dl|dt|dd|table|thead|tbody|tfoot|tr|blockquote|pre|figure|figcaption|form|fieldset|address|hr|details|summary)\b[^<>]*>/gi

function textOf(fragment: string): string {
  const s = decodeEntities(
    fragment
      .replace(/<br\b[^<>]*>/gi, '\n')
      .replace(/<li\b[^<>]*>/gi, '\n- ')
      .replace(BLOCK, '\n\n')
      .replace(/<\/?t[dh]\b[^<>]*>/gi, ' ')
      .replace(/<[^<>]*>/g, ''),
  )
  return s
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Texto legible de un documento HTML, sin dependencias: título, bloques como párrafos, listas con guiones. */
export function htmlToText(html: string): { title: string; text: string } {
  const lower = asciiLower(html)
  let title = ''
  const open = /<title\b[^<>]*>/.exec(lower)
  if (open) {
    const start = open.index + open[0].length
    const end = lower.indexOf('</title', start)
    title = textOf(html.slice(start, end === -1 ? start : end)).replace(/\s+/g, ' ')
  }
  return { title, text: textOf(dropHidden(html)) }
}

// ---------------------------------------------------------------------------
// Pedido

export type Resolver = (hostname: string) => Promise<string[]>

export interface FetcherOptions {
  /** DNS: todas las direcciones del nombre. */
  resolve: Resolver
  /**
   * SOLO TESTS: a dónde conectar en lugar de la dirección ya aprobada. Únicamente se puede pasar
   * desde código (no hay configuración ni entrada del pedido que llegue acá); `fetchUrl` no lo usa.
   */
  testOnlyDial?: (vetted: { address: string; port: number }) => { address: string; port: number }
  timeoutMs?: number
}

const systemResolve: Resolver = async (hostname) => {
  try {
    return (await lookup(hostname, { all: true, verbatim: true })).map((a) => a.address)
  } catch {
    throw new Error(`no se pudo resolver ${hostname}`)
  }
}

interface Target {
  url: URL
  hostname: string
  /** Todas públicas, en el orden del DNS. */
  addresses: string[]
  port: number
}

/** La resolución DNS no se puede cancelar: se deja de esperarla cuando vence el plazo del pedido. */
function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** Valida esquema, puerto y nombre y resuelve: todas las direcciones tienen que ser públicas. */
async function vet(url: URL, resolve: Resolver, signal: AbortSignal): Promise<Target> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedUrlError(`solo se leen URLs http(s), no ${url.protocol}`)
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  if (!ALLOWED_PORTS.has(port)) throw new BlockedUrlError(`puerto no permitido: ${port}`)
  // El parser de URL ya normalizó las IPv4 en decimal, octal o hexadecimal y las IPv6 entre corchetes.
  const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '').toLowerCase()
  if (hostname === '') throw new BlockedUrlError('la URL no tiene host')
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) throw new BlockedUrlError(`dirección interna: ${hostname}`)
  const addresses = isIP(hostname) ? [hostname] : await untilAborted(resolve(hostname), signal)
  if (addresses.length === 0) throw new BlockedUrlError(`${hostname} no resuelve a ninguna dirección`)
  const internal = addresses.find((a) => !isPublicAddress(a))
  if (internal !== undefined) throw new BlockedUrlError(`dirección interna: ${hostname} → ${internal}`)
  return { url, hostname, addresses, port }
}

/** Un salto: conecta a la IP aprobada (sin segunda resolución), con Host y SNI del nombre. */
function request(t: Target, dial: { address: string; port: number }, signal: AbortSignal): Promise<IncomingMessage> {
  const secure = t.url.protocol === 'https:'
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({
      host: dial.address,
      port: dial.port,
      path: `${t.url.pathname}${t.url.search}`,
      method: 'GET',
      agent: false,
      signal,
      ...(secure && !isIP(t.hostname) ? { servername: t.hostname } : {}),
      headers: {
        Host: t.url.host,
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Encoding': 'gzip, deflate, br',
      },
    })
    req.on('response', resolve)
    req.on('error', reject)
    req.end()
  })
}

/**
 * Pide a la primera dirección aprobada; si no se puede conectar (o cae antes de responder), prueba
 * la siguiente aprobada. Nunca se marca otra dirección que las que pasaron `vet`.
 */
async function connect(t: Target, opts: FetcherOptions, signal: AbortSignal): Promise<IncomingMessage> {
  let lastError: unknown
  for (const address of t.addresses) {
    const vetted = { address, port: t.port }
    try {
      return await request(t, opts.testOnlyDial ? opts.testOnlyDial(vetted) : vetted, signal)
    } catch (e) {
      if (signal.aborted) throw e
      lastError = e
    }
  }
  throw lastError
}

const TEXTUAL = /^(text\/[\w.+-]+|application\/(json|xml|xhtml\+xml|[\w.-]+\+(json|xml)|javascript|ld\+json))$/

async function readBody(res: IncomingMessage): Promise<Buffer> {
  const encoding = (res.headers['content-encoding'] ?? 'identity').trim().toLowerCase()
  let stream: Readable = res
  if (encoding === 'gzip' || encoding === 'x-gzip') stream = pipeline(res, createGunzip(), () => {})
  else if (encoding === 'deflate') stream = pipeline(res, createInflate(), () => {})
  else if (encoding === 'br') stream = pipeline(res, createBrotliDecompress(), () => {})
  else if (encoding !== 'identity' && encoding !== '') throw new Error(`codificación no admitida: ${encoding}`)
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      const room = MAX_BYTES - size
      chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk)
      size += Math.min(chunk.length, room)
      if (size >= MAX_BYTES) break // lo que pasa de 2 MB no se lee ni se descomprime
    }
  } finally {
    res.destroy()
  }
  return Buffer.concat(chunks)
}

function decode(body: Buffer, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}

/**
 * Lector de URLs para el modelo. Solo http(s) a los puertos 80 y 443; cada salto (redirecciones
 * manuales, máx. 5) se resuelve y valida de nuevo, y la conexión va a la IP validada. 10 s en
 * total, 2 MB de cuerpo, HTML → texto legible, salida ≤ 40 000 caracteres. Nunca manda cookies
 * ni credenciales (las de la URL se descartan).
 */
export function createUrlFetcher(opts: FetcherOptions): (url: string) => Promise<FetchedPage> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  return async (raw) => {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new BlockedUrlError('URL inválida')
    }
    const signal = AbortSignal.timeout(timeoutMs)
    try {
      for (let hop = 0; ; hop++) {
        const target = await vet(url, opts.resolve, signal)
        const res = await connect(target, opts, signal)
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400 && res.headers.location !== undefined) {
          res.destroy()
          if (hop >= MAX_REDIRECTS) throw new Error(`demasiadas redirecciones (más de ${MAX_REDIRECTS})`)
          try {
            url = new URL(res.headers.location, url)
          } catch {
            throw new BlockedUrlError('redirección a una URL inválida')
          }
          continue
        }
        if (status < 200 || status >= 300) {
          res.destroy()
          throw new Error(`HTTP ${status}`)
        }
        const contentType = res.headers['content-type'] ?? ''
        const mime = contentType.split(';')[0]!.trim().toLowerCase()
        if (mime !== '' && !TEXTUAL.test(mime)) {
          res.destroy()
          throw new Error(`tipo de contenido no admitido: ${mime}`)
        }
        const body = decode(await readBody(res), contentType)
        const finalUrl = url.href.replace(/\/\/[^/@]*@/, '//')
        const page = mime === 'text/html' || mime === 'application/xhtml+xml' ? htmlToText(body) : { title: '', text: body }
        return { finalUrl, title: page.title.slice(0, 300), text: page.text.slice(0, MAX_CHARS) }
      }
    } catch (e) {
      if (signal.aborted && !(e instanceof BlockedUrlError)) throw new Error(`se agotó el tiempo (${timeoutMs / 1000} s)`)
      throw e
    }
  }
}

export const fetchUrl = createUrlFetcher({ resolve: systemResolve })
