import { expect, test, type Page } from '@playwright/test';

// v0.3.0 附加截图：折叠头 / 玻璃底栏特写 / 我的设置式列表 / 深色模式。
// 与 smoke.spec.ts 分开，避免改变既有 8 项 e2e 的计数与截图编号。
const shot = (page: Page, name: string) => page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage: false });

test('附加截图（新 UI 结构证据）', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByRole('button', { name: '载入示例数据' }).tap();
  await expect(page.getByText(/已载入 \d+ 条虚构示例记录/)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await shot(page, '17-me-settings');

  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByTestId('metric-sleep')).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, '14-today-overview-filled');

  // 玻璃底栏特写：只截导航区域
  const nav = page.getByRole('navigation', { name: '主导航' });
  const box = await nav.boundingBox();
  if (box) {
    await page.screenshot({
      path: 'docs/screenshots/16-nav-glass-closeup.png',
      clip: { x: box.x, y: Math.max(0, box.y - 26), width: box.width, height: box.height + 26 },
    });
  }

  // 滚动到底：大标题收起，紧凑玻璃条标题出现（仅 opacity/transform 动画）
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(600);
  await shot(page, '15-today-collapsed-header');
  const compactOpacity = await page.evaluate(() => {
    const el = document.querySelector('header span');
    return el ? Number(getComputedStyle(el).opacity) : -1;
  });
  expect(compactOpacity).toBeGreaterThan(0.9);

  // 深色模式（系统配色模拟）：玻璃与令牌应随深色成立
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await shot(page, '18-today-dark');
});
