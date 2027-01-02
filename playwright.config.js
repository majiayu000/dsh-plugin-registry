import { defineConfig } from '@playwright/test'

// Parallel checkouts must not reuse each other's development server.
const origin = `http://127.0.0.1:${Number(process.env.E2E_PORT) || 5173}`

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: origin,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { browserName: 'chromium' } },
    { name: 'mobile-chromium', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true } },
  ],
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${new URL(origin).port} --strictPort`,
    url: origin,
    reuseExistingServer: !process.env.CI,
  },
})
