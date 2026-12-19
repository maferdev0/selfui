import { beforeEach, describe, expect, it } from 'vitest'
import { makeDeps } from '../helpers.js'
import { activeStagings, LimitError, Staging } from '../../src/server/tree/staging.js'
import { PathError } from '../../src/server/tree/paths.js'
import type { VersionStore, VNode } from '../../src/server/versions/store.js'

const buf = (s: string) => Buffer.from(s)
let store: VersionStore
let base: VNode

beforeEach(() => {
  store = makeDeps().store
  base = store.commit({
    parentId: null,
    summary: 'base',
    manifest: {
      'index.html': store.putBlob(buf('hola')),
      'css/a.css': store.putBlob(buf('a{}')),
      '_derived/site.css': store.putBlob(buf('derived')),
    },
  })
})

describe('Staging', () => {
  it('write + manifest refleja el cambio y read lo devuelve', () => {
    const s = new Staging(store, base)
    expect(s.dirty()).toBe(false)
    s.write('./new//p.html', buf('nuevo'))
    s.write('index.html', buf('cambiado'))
    expect(s.dirty()).toBe(true)
    expect(s.read('new/p.html')!.toString()).toBe('nuevo')
    expect(s.read('index.html')!.toString()).toBe('cambiado')
    expect(s.read('nada')).toBeNull()
    const m = s.manifest()
    expect(Object.keys(m).sort()).toEqual(['css/a.css', 'index.html', 'new/p.html'])
    expect(store.getBlob(m['index.html']!).toString()).toBe('cambiado')
    expect(s.pendingManifest()).toEqual(m)
    s.release()
  })

  it('discard deja el borrador intacto', () => {
    const s = new Staging(store, base)
    s.write('x.html', buf('x'))
    s.remove('index.html')
    s.discard()
    expect(store.draft()!.id).toBe(base.id)
    expect(store.get(base.id)!.manifest['index.html']).toBeDefined()
    expect(store.draft()!.manifest['x.html']).toBeUndefined()
  })

  it('no hay nada en el árbol hasta que se hace commit', () => {
    const s = new Staging(store, base)
    s.write('x.html', buf('x'))
    expect(store.draft()!.id).toBe(base.id)
    const n = store.commit({ parentId: base.id, manifest: s.manifest(), summary: 's' })
    expect(n.manifest['x.html']).toBeDefined()
    s.release()
  })

  it('remove de inexistente devuelve false; de existente true', () => {
    const s = new Staging(store, base)
    expect(s.remove('nope.html')).toBe(false)
    expect(s.remove('index.html')).toBe(true)
    expect(s.read('index.html')).toBeNull()
    expect(s.dirty()).toBe(true)
    expect(s.manifest()['index.html']).toBeUndefined()
    s.release()
  })

  it('base null parte vacío', () => {
    const s = new Staging(store, null)
    expect(s.list()).toEqual([])
    expect(s.manifest()).toEqual({})
    s.release()
  })

  it('rechaza archivo de más de 2 MB y respeta maxBytes', () => {
    const s = new Staging(store, base)
    expect(() => s.write('big.bin', Buffer.alloc(2 * 1024 * 1024 + 1))).toThrow(LimitError)
    s.write('ok.bin', Buffer.alloc(2 * 1024 * 1024))
    s.write('att.bin', Buffer.alloc(5 * 1024 * 1024), { maxBytes: 10 * 1024 * 1024 })
    expect(() => s.write('att2.bin', Buffer.alloc(10 * 1024 * 1024 + 1), { maxBytes: 10 * 1024 * 1024 })).toThrow(LimitError)
    s.release()
  })

  it('rechaza más de 2000 archivos, pero permite sobrescribir', () => {
    const s = new Staging(store, null)
    for (let i = 0; i < 2000; i++) s.write(`f${i}.txt`, buf('x'))
    expect(() => s.write('extra.txt', buf('x'))).toThrow(LimitError)
    s.write('f0.txt', buf('y'))
    expect(s.list()).toHaveLength(2000)
    s.release()
  })

  it('rutas peligrosas lanzan PathError y no escriben', () => {
    const s = new Staging(store, base)
    for (const p of ['../x', '/etc/passwd', 'a/../../b', 'a\0b', '_derived/site.css']) {
      expect(() => s.write(p, buf('x'))).toThrow(PathError)
      expect(() => s.read(p)).toThrow(PathError)
      expect(() => s.remove(p)).toThrow(PathError)
    }
    expect(s.dirty()).toBe(false)
    expect(s.manifest()).toEqual({ 'index.html': base.manifest['index.html'], 'css/a.css': base.manifest['css/a.css'] })
    s.release()
  })

  it('list filtra por prefijo de directorio, ordena y oculta _derived', () => {
    const s = new Staging(store, base)
    s.write('css/b.css', buf('b'))
    s.write('cssx/c.css', buf('c'))
    expect(s.list()).toEqual(['css/a.css', 'css/b.css', 'cssx/c.css', 'index.html'])
    expect(s.list('css')).toEqual(['css/a.css', 'css/b.css'])
    expect(s.list('css/')).toEqual(['css/a.css', 'css/b.css'])
    expect(s.list('_derived')).toEqual([])
    s.release()
  })

  it('las rutas distinguen mayúsculas', () => {
    const s = new Staging(store, null)
    s.write('A.html', buf('1'))
    s.write('a.html', buf('2'))
    expect(s.list()).toEqual(['A.html', 'a.html'])
    s.release()
  })

  it('registro activeStagings: alta en constructor, baja en discard/release', () => {
    const before = activeStagings().length
    const a = new Staging(store, base)
    const b = new Staging(store, base)
    expect(activeStagings()).toContain(a)
    expect(activeStagings()).toHaveLength(before + 2)
    a.discard()
    b.release()
    b.release()
    expect(activeStagings()).toHaveLength(before)
  })
})
