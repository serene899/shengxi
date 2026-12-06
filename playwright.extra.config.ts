import { defineConfig, devices } from '@playwright/test';

// v0.3.0 附加截图专用配置（与 playwright.config.ts 同口径：本机 Chrome 模拟 iPhone 13，非真机、非 WebKit）。
const iphone = devices['iPhone 13'];
export default defineConfig({
  testDir: 'tests/e2e-extra',
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4314/shengxi/', trace: 'off', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' },
  webServer: { command: 'node scripts/serve.mjs 4314 /shengxi', url: 'http://127.0.0.1:4314/shengxi/', reuseExistingServer: false },
  projects: [
    { name: 'iphone13-chrome', use: { ...iphone, browserName: 'chromium', channel: 'chrome', defaultBrowserType: 'chromium' } },
  ],
});
