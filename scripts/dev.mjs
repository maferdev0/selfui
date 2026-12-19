// `npm run dev`: Vite (consola, :5173) y el servidor (tsx watch, :3000) juntos. El servidor
// reenvía a Vite lo que no es API en el host de admin, así se trabaja en http://admin.localhost:3000.
import { spawn } from 'node:child_process'

const VITE_URL = 'http://localhost:5173'
const children = [
  spawn('npx', ['vite'], { stdio: 'inherit' }),
  spawn('npx', ['tsx', 'watch', 'src/server/index.ts'], { stdio: 'inherit', env: { ...process.env, SELFUI_VITE_URL: VITE_URL } }),
]
const stop = () => children.forEach((c) => c.kill('SIGTERM'))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const c of children) c.on('exit', (code) => { stop(); process.exitCode = code ?? 0 })
