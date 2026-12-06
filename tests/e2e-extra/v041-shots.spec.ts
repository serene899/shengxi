import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// v0.4.1 附加截图：顶部无缝一体（修复 1）+ 苹果健康式概览卡片组（修复 2/3 + 追加 B），深浅两模式。
// 数据全部虚构：示例记录（近 7 日手动记录）+ 健康导入文件（步数 / 体重 / 睡眠）。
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

test('v0.4.1 概览卡片组与顶部（深浅两模式）', async ({ page }) => {
  const t0 = shanghaiToday();
  const weights = [64.1, 63.9, 64.0, 63.6, 63.4, 63.3, 63.1];
  const steps = [5231, 8904, 3120, 10247, 6745, 7812, 6103];
  const days = weights.map((w, i) => ({
    date: addDaysStr(t0, i - 6),
    steps: steps[i],
    sleepMinutes: 400 + i * 9,
    weightKg: w,
    ...(i === 6 ? { workouts: [{ type: '跑步', minutes: 25, kcal: 190 }] } : {}),
  }));
  const tmp = join(tmpdir(), `shengxi-health-v041-${Date.now()}.json`);
  writeFileSync(tmp, JSON.stringify({ format: 'shengxi-health', version: 1, exportedAt: new Date().toISOString(), days }));

  await page.goto('./');
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByRole('button', { name: '载入示例数据' }).tap();
  await expect(page.getByText(/已载入 \d+ 条虚构示例记录/)).toBeVisible();
  await page.getByLabel('选择健康数据文件').setInputFiles(tmp);
  await expect(page.getByTestId('health-import-preview')).toBeVisible();
  await page.getByRole('button', { name: '确认导入' }).tap();
  await expect(page.getByText(/已导入健康数据：写入 7 天/)).toBeVisible();
  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await expect(page.getByTestId('metric-steps')).toContainText('6,103');
  await expect(page.getByText(/已导入健康数据/)).toBeHidden({ timeout: 6000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);

  const overviewClip = async (name: string) => {
    const box = await page.getByTestId('overview').boundingBox();
    if (box) {
      await page.screenshot({
        path: `docs/screenshots/${name}.png`,
        clip: { x: Math.max(0, box.x - 6), y: Math.max(0, box.y - 6), width: box.width + 12, height: box.height + 12 },
      });
    }
  };
  const topClip = (name: string) => page.screenshot({ path: `docs/screenshots/${name}.png`, clip: { x: 0, y: 0, width: 390, height: 200 } });

  // 浅色：顶部裁剪（状态栏下方区域与大标题区应与页面背景同色、无色带）→ 概览卡片组 → 今日整页
  await topClip('27-top-light');
  await overviewClip('23-overview-cards-light');
  await shot(page, '25-today-v041-light');

  // 深色：同三张
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await topClip('28-top-dark');
  await overviewClip('24-overview-cards-dark');
  await shot(page, '26-today-v041-dark');
});
