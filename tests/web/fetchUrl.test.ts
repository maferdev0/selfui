import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import {
  BlockedUrlError,
  createUrlFetcher,
  fetchUrl,
  htmlToText,
  isPublicAddress,
  MAX_CHARS,
  USER_AGENT,
} from '../../src/server/web/fetchUrl.js'

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1', '127.255.0.9', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '169.254.0.1',
    '100.64.0.1', '100.100.100.200', '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '198.18.0.1', '192.0.2.10', '::', '::1', 'fe80::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '::ffff:127.0.0.1',
    '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::1',
    '2001:db8::1', '2001::1', 'fec0::1', 'no-es-ip', '',
  ])('%s no es pública', (ip) => {
    expect(isPublicAddress(ip)).toBe(false)
  })

  it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8', '64:ff9b::808:808'])(
    '%s es pública',
    (ip) => {
      expect(isPublicAddress(ip)).toBe(true)
    },
  )
})

describe('fetchUrl: rechazos antes de conectar', () => {
  it.each([
    'http://127.0.0.1/',
    'http://localhost/',
    'http://10.0.0.5/',
    'http://169.254.169.254/latest',
    'http://[::1]/',
    'http://192.168.1.1/',
    'file:///etc/passwd',
    'ftp://x.com/',
  ])('bloquea %s', async (u) => await expect(fetchUrl(u)).rejects.toThrow(BlockedUrlError))

  it.each([
    'http://2130706433/', // 127.0.0.1 en decimal
    'http://0x7f000001/', // en hexadecimal
    'http://0177.0.0.1/', // en octal
    'http://127.1/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/', // 169.254.169.254 mapeada
    'http://[fd00:ec2::254]/',
    'http://[fe80::1]/',
    'http://0.0.0.0/',
    'http://100.64.0.1/',
    'http://localhost./',
    'http://LOCALHOST/',
    'http://api.localhost/',
    'http://example.com:8080/',
    'https://example.com:22/',
    'javascript:alert(1)',
    'data:text/html,hola',
    'no es una url',
  ])('bloquea la forma alternativa %s', async (u) => await expect(fetchUrl(u)).rejects.toThrow(BlockedUrlError))

  it('rechaza si alguna de las direcciones resueltas no es pública', async () => {
    const f = createUrlFetcher({ resolve: async () => ['93.184.216.34', '10.1.2.3'] })
    await expect(f('http://mixto.test/')).rejects.toThrow(BlockedUrlError)
    const g = createUrlFetcher({ resolve: async () => ['::ffff:127.0.0.1'] })
    await expect(g('https://mapeada.test/')).rejects.toThrow(BlockedUrlError)
    const h = createUrlFetcher({ resolve: async () => [] })
    await expect(h('https://vacio.test/')).rejects.toThrow(BlockedUrlError)
  })
})

describe('fetchUrl contra un servidor local', () => {
  const PUBLIC_IP = '93.184.216.34'
  let server: Server
  let port: number
  const seen: { url: string; headers: IncomingHttpHeaders }[] = []

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({ url: req.url ?? '', headers: req.headers })
      const url = req.url ?? '/'
      if (url === '/page') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'a=b' })
        res.end(
          `<!doctype html><html><head><title>  Café &amp; Té  </title><style>.x{color:red}</style><script>alert("no")</script></head>` +
            `<body><h1>Hola</h1><p>Primer&nbsp;párrafo &lt;ok&gt; &#169; &#x41;</p><ul><li>uno</li><li>dos</li></ul>` +
            `<p>${'palabra '.repeat(10_000)}</p></body></html>`,
        )
      } else if (url === '/gzip') {
        res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' })
        res.end(gzipSync(Buffer.from('comprimido')))
      } else if (url === '/json') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"a":1}')
      } else if (url === '/image') {
        res.writeHead(200, { 'content-type': 'image/png' })
        res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      } else if (url === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end('x'.repeat(5 * 1024 * 1024))
      } else if (url === '/hang') {
        // nunca responde
      } else if (url.startsWith('/redirect?to=')) {
        res.writeHead(302, { location: decodeURIComponent(url.slice('/redirect?to='.length)) })
        res.end()
      } else if (url.startsWith('/loop/')) {
        const n = Number(url.slice('/loop/'.length))
        res.writeHead(301, { location: `/loop/${n + 1}` })
        res.end()
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('no')
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })

  /** `publico.test` resuelve a una IP pública; solo esa IP aprobada se redirige al servidor local. */
  const fetcher = (timeoutMs?: number) =>
    createUrlFetcher({
      resolve: async (host) => (host === 'publico.test' ? [PUBLIC_IP] : host === 'interno.test' ? ['10.0.0.5'] : host === 'otro.test' ? [PUBLIC_IP] : []),
      testOnlyDial: (vetted) => (vetted.address === PUBLIC_IP ? { address: '127.0.0.1', port } : vetted),
      timeoutMs,
    })

  it('recorta a 40000 caracteres y extrae el título', async () => {
    const r = await fetcher()('http://publico.test/page')
    expect(r.title).toBe('Café & Té')
    expect(r.finalUrl).toBe('http://publico.test/page')
    expect(r.text.length).toBeLessThanOrEqual(MAX_CHARS)
    expect(r.text).toContain('Hola')
    expect(r.text).toContain('Primer párrafo <ok> © A')
    expect(r.text).toContain('- uno')
    expect(r.text).not.toContain('alert')
    expect(r.text).not.toContain('color:red')
  })

  it('envía Host del nombre público, User-Agent fijo y nunca cookies ni credenciales', async () => {
    seen.length = 0
    await fetcher()('http://usuario:clave@publico.test/page')
    const h = seen.at(-1)!.headers
    expect(h.host).toBe('publico.test')
    expect(h['user-agent']).toBe(USER_AGENT)
    expect(h.cookie).toBeUndefined()
    expect(h.authorization).toBeUndefined()
  })

  it('sigue redirecciones permitidas y devuelve la URL final', async () => {
    const r = await fetcher()(`http://publico.test/redirect?to=${encodeURIComponent('http://otro.test/json')}`)
    expect(r.finalUrl).toBe('http://otro.test/json')
    expect(r.text).toBe('{"a":1}')
    expect(r.title).toBe('')
  })

  it.each(['http://127.0.0.1/x', 'http://interno.test/', 'http://[::1]/', 'http://localhost/', 'file:///etc/passwd', 'http://publico.test:8080/'])(
    'bloquea redirección a dirección interna (%s)',
    async (to) => {
      seen.length = 0
      await expect(fetcher()(`http://publico.test/redirect?to=${encodeURIComponent(to)}`)).rejects.toThrow(BlockedUrlError)
      expect(seen.map((s) => s.url)).toEqual([`/redirect?to=${encodeURIComponent(to)}`])
    },
  )

  it('si conectar a la primera dirección aprobada falla, prueba la siguiente (y solo aprobadas)', async () => {
    const dead = createServer()
    await new Promise<void>((resolve) => dead.listen(0, '127.0.0.1', resolve))
    const deadPort = (dead.address() as AddressInfo).port
    await new Promise((resolve) => dead.close(resolve)) // puerto cerrado: conexión rechazada
    const dialed: string[] = []
    const f = createUrlFetcher({
      resolve: async () => ['93.184.216.1', PUBLIC_IP],
      testOnlyDial: (vetted) => {
        dialed.push(vetted.address)
        return vetted.address === PUBLIC_IP ? { address: '127.0.0.1', port } : { address: '127.0.0.1', port: deadPort }
      },
    })
    const r = await f('http://dos.test/json')
    expect(r.text).toBe('{"a":1}')
    expect(dialed).toEqual(['93.184.216.1', PUBLIC_IP])
  })

  it('si ninguna dirección aprobada responde, falla con el error de conexión', async () => {
    const dead = createServer()
    await new Promise<void>((resolve) => dead.listen(0, '127.0.0.1', resolve))
    const deadPort = (dead.address() as AddressInfo).port
    await new Promise((resolve) => dead.close(resolve))
    const f = createUrlFetcher({ resolve: async () => ['93.184.216.1', PUBLIC_IP], testOnlyDial: () => ({ address: '127.0.0.1', port: deadPort }) })
    await expect(f('http://dos.test/json')).rejects.toThrow(/ECONNREFUSED/)
  })

  it('corta tras 5 redirecciones', async () => {
    await expect(fetcher()('http://publico.test/loop/0')).rejects.toThrow(/redirecci/)
  })

  it('descomprime gzip', async () => {
    expect((await fetcher()('http://publico.test/gzip')).text).toBe('comprimido')
  })

  it('lee como mucho 2 MB', async () => {
    const r = await fetcher()('http://publico.test/big')
    expect(r.text.length).toBe(MAX_CHARS)
  })

  it('rechaza contenido que no es texto', async () => {
    await expect(fetcher()('http://publico.test/image')).rejects.toThrow(/image\/png/)
  })

  it('informa un estado HTTP de error', async () => {
    await expect(fetcher()('http://publico.test/nada')).rejects.toThrow(/404/)
  })

  it('vence por tiempo', async () => {
    await expect(fetcher(200)('http://publico.test/hang')).rejects.toThrow(/tiempo|time/i)
  })

  it('el plazo también cubre la resolución DNS', async () => {
    const f = createUrlFetcher({ resolve: () => new Promise(() => {}), timeoutMs: 100 })
    await expect(f('http://lento.test/')).rejects.toThrow(/tiempo/)
  })
})

describe('htmlToText', () => {
  it('saca etiquetas, comentarios y bloques no visibles y decodifica entidades', () => {
    const r = htmlToText('<head><title>T</title></head><body><!-- oculto --><noscript>n</noscript><svg><text>s</text></svg><p>a<br>b</p><div>c &quot;d&quot;</div></body>')
    expect(r.title).toBe('T')
    expect(r.text).toBe('a\nb\n\nc "d"')
  })
})
