// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nProvider } from '../../src/web/i18n'
import { ArchiveDialog, BranchLimitDialog, PublishDialog } from '../../src/web/versions/dialogs'
import type { UseVersions, VersionNode, VersionTree } from '../../src/web/versions/useVersions'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const node = (id: string, parentId: string | null, summary: string, extra: Partial<VersionNode> = {}): VersionNode => ({
  id,
  parentId,
  summary,
  createdAt: Date.now(),
  archived: false,
  parentPruned: false,
  messageId: null,
  pinned: false,
  hasErrors: false,
  forkDepth: 0,
  childCount: 0,
  fileCount: 1,
  ...extra,
})

/** a → b (borrador); desde a: x → y. */
function fakeVersions(archive: (id: string) => Promise<boolean>): UseVersions {
  const nodes = [node('a', null, 'Base'), node('b', 'a', 'Borrador actual'), node('x', 'a', 'Prueba oscura'), node('y', 'x', 'Prueba oscura 2')]
  const tree: VersionTree = { nodes, draftId: 'b', publishedId: null, mainLine: ['a', 'b'], redoPath: [], limits: { historyDepth: 10, maxForkDepth: 10, maxBranches: 2 } }
  return { tree, byId: new Map(nodes.map((n) => [n.id, n])), archive } as unknown as UseVersions
}

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

describe('diálogo de máximo de ramas', () => {
  it('lista las ramas vivas con su tamaño, archiva la elegida y ofrece reintentar', async () => {
    // happy-dom no implementa showModal en todas las versiones: alcanza con que abra.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    }
    const archive = vi.fn(async () => true)
    const retry = vi.fn(async () => {})
    const el = document.createElement('div')
    document.body.append(el)
    root = createRoot(el)
    await act(async () =>
      root!.render(
        <I18nProvider fallback="es">
          <BranchLimitDialog open versions={fakeVersions(archive)} onClose={() => {}} onRetry={retry} />
        </I18nProvider>,
      ),
    )
    const options = [...el.querySelectorAll('.branch-option')]
    // Solo la rama x → y (el borrador no se ofrece); archivarla se lleva 2 versiones.
    expect(options).toHaveLength(1)
    expect(options[0]!.textContent).toContain('Prueba oscura 2')
    expect(options[0]!.textContent).toContain('2 versiones')
    const button = () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Archivar rama')!
    expect(button().disabled).toBe(true)
    await act(async () => (options[0]!.querySelector('input') as HTMLInputElement).click())
    await act(async () => button().click())
    expect(archive).toHaveBeenCalledWith('y')
    expect(el.textContent).toContain('Ya podés reintentar')
    const again = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Reintentar')!
    await act(async () => again.click())
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

async function render(ui: React.ReactNode): Promise<HTMLElement> {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  const el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
  await act(async () => root!.render(<I18nProvider fallback="es">{ui}</I18nProvider>))
  return el
}

describe('archivar rama: confirmación', () => {
  it('dice cuántas versiones y ramas se archivan y que compactar después las borra; archiva solo al confirmar', async () => {
    const confirm = vi.fn(async () => {})
    const el = await render(<ArchiveDialog plan={{ id: 'x', ids: ['x', 'y', 'z'], branches: 2 }} summary="Prueba oscura" error={null} onClose={() => {}} onConfirm={confirm} />)
    expect(el.textContent).toContain('3 versiones')
    expect(el.textContent).toContain('2 ramas')
    expect(el.textContent).toContain('Prueba oscura')
    expect(el.textContent).toMatch(/compactar el historial.*borra.*para siempre/i)
    expect(confirm).not.toHaveBeenCalled()
    const button = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Archivar 3 versiones')!
    await act(async () => button.click())
    expect(confirm).toHaveBeenCalledTimes(1)
  })
  it('muestra el rechazo del servidor dentro del diálogo', async () => {
    const el = await render(<ArchiveDialog plan={{ id: 'x', ids: ['x'], branches: 1 }} summary="s" error="redo_path" onClose={() => {}} onConfirm={async () => {}} />)
    expect(el.querySelector('[role="alert"]')?.textContent).toMatch(/deshecho/i)
  })
})

describe('publicar: errores', () => {
  it('un rechazo (turno en curso) se ve dentro del diálogo, no detrás', async () => {
    const node = { id: 'b', parentId: 'a', summary: 'Borrador actual', createdAt: Date.now(), archived: false, parentPruned: false, messageId: null, pinned: false, hasErrors: false, forkDepth: 0, childCount: 0, fileCount: 1 }
    const el = await render(<PublishDialog node={node} published={null} construction={false} error="busy" onClose={() => {}} onConfirm={async () => {}} />)
    const alert = el.querySelector('dialog [role="alert"]')
    expect(alert?.textContent).toMatch(/turno en curso/i)
  })
})
