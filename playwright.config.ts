import { defineConfig, devices } from '@playwright/test'

/**
 * Pruebas de punta a punta. `tests/e2e/global-setup.ts` compila la consola, arranca el servidor en
 * :3100 con DATA_DIR temporal y el proveedor simulado, y deja la clave de instalación en
 * `TEST_INSTALL_TOKEN`. `*.localhost` se mapea a 127.0.0.1 y no pasa por ningún proxy.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'off',
    // Antes de entrar la consola sigue el idioma del navegador: las pruebas la ven en español.
    locale: 'es-UY',
    launchOptions: {
      args: ['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--no-proxy-server'],
    },
  },
})
