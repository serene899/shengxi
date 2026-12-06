import { defineConfig, devices } from '@playwright/test';

// iPhone 视口冒烟测试。
// 本机（Debian）缺少 WebKit 运行库，默认用系统 Chrome 模拟 iPhone 13 视口 / 触控 / UA；
// 在装好依赖的机器上可设 PW_WEBKIT=1 追加真正的 WebKit（Safari 引擎）项目。
// v0.2.0 起在子路径 /shengxi/ 下运行（与 GitHub Pages 部署形态一致）。
const iphone = devices['iPhone 13'];
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:4314/shengxi/', trace: 'off', locale: 'zh-CN', timezoneId: 'Asia/Shanghai' },
  webServer: { command: 'node scripts/serve.mjs 4314 /shengxi', url: 'http://127.0.0.1:4314/shengxi/', reuseExistingServer: false },
  projects: [
    { name: 'iphone13-chrome', use: { ...iphone, browserName: 'chromium', channel: 'chrome', defaultBrowserType: 'chromium' } },
    ...(process.env.PW_WEBKIT ? [{ name: 'iphone13-webkit', use: { ...iphone } }] : []),
  ],
});
