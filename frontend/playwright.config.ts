import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser',
  use: {
    baseURL: 'http://127.0.0.1:4318',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: [
    {
      command: 'python ../frontend/tests/browser/serve_api.py',
      cwd: '../backend',
      url: 'http://127.0.0.1:4381/api/health',
    },
    {
      command: 'pnpm exec vite --host 127.0.0.1 --port 4318 --strictPort',
      env: { ROOMIFY_API_TARGET: 'http://127.0.0.1:4381' },
      url: 'http://127.0.0.1:4318',
    },
  ],
})
