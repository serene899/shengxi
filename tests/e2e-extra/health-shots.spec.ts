import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// v0.4.0 附加截图：健康导入预览 / 含步数与体重的概览 / 体重录入 / 趋势体重图。
// 与 smoke.spec.ts 分开，避免改变既有 e2e 的计数与截图编号。数据全部虚构。
const shot = (page: import('@playwright/test').Page, name: string) => page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage: false });

function shanghaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}
function addDaysStr(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  const p = (x: number) => String(x).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}`;
}

test('v0.4.0 健康导入相关截图', async ({ page }) => {
  const t0 = shanghaiToday();
  const weights = [64.1, 63.9, 64.0, 63.6, 63.4, 63.3, 63.1];
  const steps = [5231, 8904, 3120, 10247, 6745, 7812, 6103];
  const days = weights.map((w, i) => ({
    date: addDaysStr(t0, i - 6),
    steps: steps[i],
    sleepMinutes: 400 + i * 9,
    weightKg: w,
    restingHeartRate: 62 - (i % 3),
    ...(i === 6 ? { workouts: [{ type: '跑步', minutes: 25, kcal: 190 }] } : {}),
  }));
  const tmp = join(tmpdir(), `shengxi-health-shots-${Date.now()}.json`);
  writeFileSync(tmp, JSON.stringify({ format: 'shengxi-health', version: 1, exportedAt: new Date().toISOString(), days }));

  await page.goto('./');
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByLabel('选择健康数据文件').setInputFiles(tmp);
  await expect(page.getByTestId('health-import-preview')).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, '20-health-import-preview');

  await page.getByRole('button', { name: '确认导入' }).tap();
  await expect(page.getByText(/已导入健康数据：写入 7 天/)).toBeVisible();
  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await expect(page.getByTestId('metric-steps')).toContainText('6,103');
  await expect(page.getByTestId('metric-weight')).toContainText('63.1');
  // 等导入 toast 消失后再截图，避免横幅入镜
  await expect(page.getByText(/已导入健康数据/)).toBeHidden({ timeout: 6000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await shot(page, '19-today-overview-health');

  await page.getByRole('button', { name: '记录体重' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel('体重（公斤）')).toHaveValue('63.1');
  await page.waitForTimeout(900); // 等 Sheet 入场动画结束
  await shot(page, '21-weight-entry');
  await page.getByRole('button', { name: '关闭' }).tap();

  await page.getByRole('button', { name: '趋势' }).tap();
  const weightImg = page.getByRole('img', { name: '体重趋势' });
  await expect(weightImg).toBeVisible();
  await expect(page.getByRole('img', { name: '步数趋势' })).toBeVisible();
  // 把体重面板滚到视口内（标题 + 点图一起入镜）
  const box = await weightImg.boundingBox();
  if (box) await page.evaluate((y) => window.scrollTo(0, Math.max(0, window.scrollY + y - 110)), box.y);
  await page.waitForTimeout(400);
  await shot(page, '22-trends-weight');
});
