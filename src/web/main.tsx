import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Fuentes empaquetadas por Vite (sin CDN): Geist y Geist Mono, variables en peso (SIL OFL).
import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import './styles/app.css'
import { App } from './app'
import { applyStoredTheme } from './ui/theme'

applyStoredTheme()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
