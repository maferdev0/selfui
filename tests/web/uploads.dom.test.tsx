// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useUploads, MAX_UPLOAD_BYTES, type Uploads } from '../../src/web/chat/Composer'
import { es } from '../../src/web/i18n/es'
import { en } from '../../src/web/i18n/en'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
})

describe('useUploads: archivo sin nombre', () => {
  it('usa el nombre de reserva que le pasa la consola (traducido)', () => {
    expect(es['composer.untitled']).toBe('archivo')
    expect(en['composer.untitled']).toBe('file')
    const ref = { current: null as unknown as Uploads }
    function Probe() {
      ref.current = useUploads(en['composer.untitled'])
      return null
    }
    root = createRoot(document.createElement('div'))
    act(() => root!.render(<Probe />))
    // Pasado el tope no se sube: alcanza para ver el nombre sin XHR.
    act(() => ref.current.add([{ name: '', size: MAX_UPLOAD_BYTES + 1 } as File]))
    expect(ref.current.uploads.map((u) => [u.filename, u.status])).toEqual([['file', 'failed']])
  })
})
