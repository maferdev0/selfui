import { api } from './api'

/**
 * «Ver el sitio»: pide un enlace de un uso y abre el sitio público en otra pestaña con el acceso del
 * dueño, así se ve también con «Sitio en construcción» encendido. El esquema y el puerto son los de
 * la consola; solo cambia el host. Devuelve false si no se pudo.
 */
export async function openSite(): Promise<boolean> {
  // La pestaña se abre ya, dentro del clic: después de esperar al servidor la bloquearía el navegador.
  const tab = window.open('about:blank', '_blank')
  // El sitio no recibe una referencia a la consola.
  if (tab) tab.opener = null
  try {
    const { token, host } = await api<{ token: string; host: string }>('/api/owner-link', { method: 'POST' })
    const { protocol, port } = window.location
    const url = `${protocol}//${host}${port ? `:${port}` : ''}/_owner?t=${encodeURIComponent(token)}`
    if (tab) tab.location.replace(url)
    else window.location.assign(url)
    return true
  } catch {
    tab?.close()
    return false
  }
}
