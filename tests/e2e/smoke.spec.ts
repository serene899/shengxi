import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shot = (page: Page, name: string) => page.screenshot({ path: `docs/screenshots/${name}.png`, fullPage: false });

test.describe.configure({ mode: 'serial' });

// 每个测试是独立的浏览器上下文（本地数据库为空），需要时先载入虚构示例数据
async function loadSample(page: Page) {
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByRole('button', { name: '载入示例数据' }).tap();
  await expect(page.getByText(/已载入 \d+ 条虚构示例记录/)).toBeVisible();
}

test('PWA 基础：manifest、apple-touch-icon、standalone、Service Worker', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: '生息' })).toBeVisible();
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector('link[rel=manifest]')?.getAttribute('href');
    return href ? (await (await window.fetch(href)).json()) : null; // 测试脚本里读取本站 manifest，非应用代码
  });
  expect(manifest).toMatchObject({ display: 'standalone', lang: 'zh-CN', short_name: '生息' });
  expect(await page.locator('link[rel=apple-touch-icon]').getAttribute('href')).toBe('icons/apple-touch-icon.png');
  expect(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('viewport-fit=cover');
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active, null, { timeout: 15000 });
});

test('记录四类数据并在今天页面看到', async ({ page }) => {
  await page.goto('./');
  await shot(page, '01-today-empty');
  // 饮食
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await page.getByRole('button', { name: '午餐', exact: true }).tap();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('番茄炒蛋盖饭');
  await shot(page, '02-meal-form');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('午餐 · 番茄炒蛋盖饭')).toBeVisible();
  // 睡眠（跨午夜）
  await page.getByRole('button', { name: '记录睡眠' }).tap();
  await page.getByLabel('入睡时间').fill('23:30');
  await page.getByLabel('起床时间').fill('07:15');
  await expect(page.getByTestId('sleep-duration')).toContainText('7 小时 45 分');
  await shot(page, '03-sleep-form');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('睡眠 · 7 小时 45 分')).toBeVisible();
  // 运动
  await page.getByRole('button', { name: '记录运动' }).tap();
  await page.getByRole('button', { name: '跑步', exact: true }).tap();
  await page.getByRole('button', { name: '30 分钟', exact: true }).tap();
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('跑步 · 30 分钟')).toBeVisible();
  // 心理状态（原「身体状态」）：从今日记录流分组的「添加」进入表单
  await page.getByRole('button', { name: '添加心理状态' }).tap();
  await page.getByRole('radio', { name: '精力 4' }).tap();
  await page.getByRole('radio', { name: '疲劳感 2' }).tap();
  await shot(page, '04-body-form');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText(/精力 4\/5.*（主观）/)).toBeVisible();
  await shot(page, '05-today-filled');
  // 刷新后仍在（本地持久化）
  await page.reload();
  await expect(page.getByText('午餐 · 番茄炒蛋盖饭')).toBeVisible();
});

test('示例数据 → 历史（按日期 / 按类型）与趋势', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '我的' }).tap();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '载入示例数据' }).tap();
  await expect(page.getByText(/已载入 \d+ 条虚构示例记录/)).toBeVisible();
  await page.getByRole('button', { name: '历史' }).tap();
  await shot(page, '06-history-calendar');
  await page.getByRole('tab', { name: '按类型筛选' }).tap();
  await page.getByRole('button', { name: '睡眠', exact: true }).tap();
  await expect(page.locator('[data-testid=record-sleep]').first()).toBeVisible();
  await expect(page.locator('[data-testid=record-meal]')).toHaveCount(0);
  await shot(page, '07-history-filter');
  await page.getByRole('button', { name: '趋势' }).tap();
  await expect(page.getByRole('img', { name: '睡眠时长趋势' })).toBeVisible();
  await shot(page, '08-trends');
});

test('备份导出 → 清空 → 恢复', async ({ page }) => {
  await page.goto('./');
  await loadSample(page);
  await expect(page.getByText(/本机共 [1-9]\d* 条记录/)).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出完整备份（含照片）' }).tap()]);
  const path = await dl.path();
  const backup = JSON.parse(readFileSync(path!, 'utf8'));
  expect(backup).toMatchObject({ format: 'shengxi-backup', formatVersion: '1', schemaVersion: '1.0' });
  const n = backup.counts.records;
  expect(n).toBeGreaterThan(4);
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '清空全部数据' }).tap();
  await expect(page.getByText('本机共 0 条记录')).toBeVisible();
  await page.getByRole('button', { name: '清空后恢复' }).tap();
  await page.getByLabel('选择备份文件').setInputFiles(path!);
  await expect(page.getByText(`已恢复 ${n} 条记录`)).toBeVisible();
  await shot(page, '09-me-backup');
});

test('人生K线图导出页：生成交换文件（lifeos.shike，敏感，无照片）', async ({ page }) => {
  await page.goto('./');
  await loadSample(page);
  await page.getByRole('button', { name: '选择记录并生成导出文件' }).tap();
  await expect(page.getByRole('heading', { name: '导出给人生K线图 · 健康维度' })).toBeVisible();
  await page.getByRole('button', { name: /生成导出文件/ }).tap();
  await expect(page.getByTestId('lifeos-preview')).toBeVisible();
  await shot(page, '10-lifeos-export');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '保存 / 分享文件' }).tap()]);
  expect(dl.suggestedFilename()).toMatch(/^lifeos-exchange_lifeos\.shike_\d{4}-\d{2}-\d{2}_[0-9a-f]{8}\.json$/);
  const f = JSON.parse(readFileSync((await dl.path())!, 'utf8'));
  expect(f.manifest).toMatchObject({ format: 'lifeos-exchange', protocolVersion: '0.1.2', sourceApp: 'lifeos.shike', synthetic: true });
  expect(f.records.length).toBeGreaterThan(0);
  expect(f.records.every((r: { sensitivity: string }) => r.sensitivity === 'sensitive')).toBe(true);
  expect(JSON.stringify(f)).not.toMatch(/photo|base64|"rating"/i);
});

test('离线：断网后重新打开仍可使用并记录', async ({ page, context }) => {
  await page.goto('./');
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active, null, { timeout: 15000 });
  await page.reload(); // 让页面受 SW 控制
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: '生息' })).toBeVisible();
  await expect(page.getByText('离线 · 照常记录')).toBeVisible();
  await page.getByRole('button', { name: '记录运动' }).tap();
  await page.getByRole('button', { name: '瑜伽', exact: true }).tap();
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('瑜伽').first()).toBeVisible();
  await shot(page, '11-offline');
  await context.setOffline(false);
});


test('饮食、睡眠、运动：添加、编辑、删除，刷新后数据仍在（虚构数据）', async ({ page }) => {
  await page.goto('./');

  // 饮食
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await page.getByRole('button', { name: '加餐', exact: true }).tap();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('虚构水果拼盘');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('加餐 · 虚构水果拼盘')).toBeVisible();
  await page.getByRole('button', { name: '编辑 加餐 · 虚构水果拼盘' }).tap();
  await expect(page.getByRole('heading', { name: '编辑饮食' })).toBeVisible();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('虚构水果拼盘（已改）');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('加餐 · 虚构水果拼盘（已改）')).toBeVisible();

  // 睡眠
  await page.getByRole('button', { name: '记录睡眠' }).tap();
  await page.getByLabel('入睡时间').fill('23:00');
  await page.getByLabel('起床时间').fill('07:00');
  await expect(page.getByTestId('sleep-duration')).toContainText('8 小时');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('睡眠 · 8 小时')).toBeVisible();
  await page.getByRole('button', { name: '编辑 睡眠 · 8 小时' }).tap();
  await expect(page.getByRole('heading', { name: '编辑睡眠' })).toBeVisible();
  await page.getByLabel('起床时间').fill('06:30');
  await expect(page.getByTestId('sleep-duration')).toContainText('7 小时 30 分');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('睡眠 · 7 小时 30 分')).toBeVisible();

  // 运动
  await page.getByRole('button', { name: '记录运动' }).tap();
  await page.getByRole('button', { name: '跑步', exact: true }).tap();
  await page.getByRole('button', { name: '30 分钟', exact: true }).tap();
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('跑步 · 30 分钟')).toBeVisible();
  await page.getByRole('button', { name: '编辑 跑步 · 30 分钟' }).tap();
  await expect(page.getByRole('heading', { name: '编辑运动' })).toBeVisible();
  await page.getByRole('button', { name: '45 分钟', exact: true }).tap();
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('跑步 · 45 分钟')).toBeVisible();

  // 刷新后三项编辑结果都还在
  await page.reload();
  await expect(page.getByText('加餐 · 虚构水果拼盘（已改）')).toBeVisible();
  await expect(page.getByText('睡眠 · 7 小时 30 分')).toBeVisible();
  await expect(page.getByText('跑步 · 45 分钟')).toBeVisible();
  await shot(page, '12-crud-after-reload');

  // 历史「按类型筛选」也能看到删除按钮
  await page.getByRole('button', { name: '历史' }).tap();
  await page.getByRole('tab', { name: '按类型筛选' }).tap();
  await expect(page.getByTestId('record-meal').getByRole('button', { name: '删除' })).toBeVisible();
  await page.getByRole('button', { name: '今日' }).tap();

  page.on('dialog', (d) => d.accept());
  await page.getByTestId('record-meal').getByRole('button', { name: '删除' }).tap();
  await page.getByTestId('record-sleep').getByRole('button', { name: '删除' }).tap();
  await page.getByTestId('record-exercise').getByRole('button', { name: '删除' }).tap();
  await expect(page.getByText('加餐 · 虚构水果拼盘（已改）')).toHaveCount(0);
  await expect(page.getByText('睡眠 · 7 小时 30 分')).toHaveCount(0);
  await expect(page.getByText('跑步 · 45 分钟')).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('加餐 · 虚构水果拼盘（已改）')).toHaveCount(0);
  await expect(page.getByText('睡眠 · 7 小时 30 分')).toHaveCount(0);
  await expect(page.getByText('跑步 · 45 分钟')).toHaveCount(0);
  await expect(page.getByText('没有记录')).toHaveCount(4);
});

test('健康数据导入：预览 → 导入 → 概览出现步数/体重与自动训练 → 重导不重复', async ({ page }) => {
  // 虚构数据：日期取测试时区（Asia/Shanghai）的今天，保证导入后出现在今日概览
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const file = {
    format: 'shengxi-health', version: 1, exportedAt: new Date().toISOString(),
    days: [{
      date: todayStr, steps: 7654, sleepMinutes: 452,
      workouts: [{ type: '跑步', minutes: 25, kcal: 190 }],
      weightKg: 62.4, restingHeartRate: 60,
    }],
  };
  const tmp = join(tmpdir(), `shengxi-health-e2e-${Date.now()}.json`);
  writeFileSync(tmp, JSON.stringify(file));

  await page.goto('./');
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByLabel('选择健康数据文件').setInputFiles(tmp);
  await expect(page.getByTestId('health-import-preview')).toBeVisible();
  await expect(page.getByTestId('health-import-preview')).toContainText('步数：1 天');
  await expect(page.getByTestId('health-import-preview')).toContainText('体能训练：1 条');
  await page.getByRole('button', { name: '确认导入' }).tap();
  await expect(page.getByText(/已导入健康数据：写入 1 天/)).toBeVisible();

  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await expect(page.getByTestId('metric-steps')).toContainText('7,654');
  await expect(page.getByTestId('metric-weight')).toContainText('62.4');
  await expect(page.getByTestId('metric-sleep')).toContainText('自动'); // 无手动睡眠 → 导入值补位并标注
  await expect(page.getByTestId('metric-exercise')).toContainText('25');
  await expect(page.getByTestId('record-imported-workout')).toContainText('跑步 · 25 分钟');
  await expect(page.getByTestId('record-imported-workout')).toContainText('来自苹果健康');

  // 重复导入同一文件：预览显示新增 0 天，导入后仍只有一条自动训练、数值不变
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByLabel('选择健康数据文件').setInputFiles(tmp);
  await expect(page.getByTestId('health-import-preview')).toContainText('更新');
  await page.getByRole('button', { name: '确认导入' }).tap();
  await expect(page.getByText(/已导入健康数据：写入 1 天/)).toBeVisible();
  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await expect(page.getByTestId('record-imported-workout')).toHaveCount(1);
  await expect(page.getByTestId('metric-steps')).toContainText('7,654');
});

test('健康数据导入（文本行格式 .txt）：预览标注文本格式 → 导入 → 概览出现 → 重导不重复', async ({ page }) => {
  // 虚构数据：与上面 JSON 用例同一天同一组数，只是换成一行文本（日期|步数|睡眠分钟|运动分钟|体重|静息心率）
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const tmp = join(tmpdir(), `shengxi-health-lines-e2e-${Date.now()}.txt`);
  writeFileSync(tmp, `shengxi-health-lines v1\n${todayStr}|7654|452|25|62.4|60\n`);

  await page.goto('./');
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByLabel('选择健康数据文件').setInputFiles(tmp);
  await expect(page.getByTestId('health-import-preview')).toBeVisible();
  await expect(page.getByTestId('health-import-preview')).toContainText('文本格式');
  await expect(page.getByTestId('health-import-preview')).toContainText('步数：1 天');
  await expect(page.getByTestId('health-import-preview')).toContainText('体能训练：1 条');
  await page.getByRole('button', { name: '确认导入' }).tap();
  await expect(page.getByText(/已导入健康数据：写入 1 天/)).toBeVisible();

  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await expect(page.getByTestId('metric-steps')).toContainText('7,654');
  await expect(page.getByTestId('metric-weight')).toContainText('62.4');
  await expect(page.getByTestId('metric-sleep')).toContainText('自动');
  await expect(page.getByTestId('metric-exercise')).toContainText('25');
  await expect(page.getByTestId('record-imported-workout')).toContainText('体能训练 · 25 分钟');
  await expect(page.getByTestId('record-imported-workout')).toContainText('来自苹果健康');

  // 重复导入同一 .txt：仍只有一条自动训练、数值不变
  await page.getByRole('button', { name: '我的' }).tap();
  await page.getByLabel('选择健康数据文件').setInputFiles(tmp);
  await expect(page.getByTestId('health-import-preview')).toContainText('更新');
  await page.getByRole('button', { name: '确认导入' }).tap();
  await expect(page.getByText(/已导入健康数据：写入 1 天/)).toBeVisible();
  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await expect(page.getByTestId('record-imported-workout')).toHaveCount(1);
  await expect(page.getByTestId('metric-steps')).toContainText('7,654');
});

test('底栏滑动选择：在底栏上横向拖动 → 指示块跟随 → 松手吸附切换标签（v0.4.4）', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: '生息' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: '主导航' });
  const box = await nav.boundingBox();
  expect(box).toBeTruthy();
  const y = box!.y + box!.height / 2;
  const xOf = (i: number) => box!.x + (box!.width * (i + 0.5)) / 4; // 四个标签的中心
  // 从「今日」(0) 拖到「趋势」(2)
  await page.mouse.move(xOf(0), y);
  await page.mouse.down();
  await page.mouse.move(xOf(2), y, { steps: 12 });
  // 拖动中指示块应已跟随到第 3 段附近（transform 的 translateX > 一段宽）
  const midTransform = await page.getByTestId('nav-pill').evaluate((el) => (el as HTMLElement).style.transform);
  const midX = Number(/translateX\((-?[\d.]+)px\)/.exec(midTransform)?.[1] ?? 0);
  expect(midX).toBeGreaterThan(box!.width / 4);
  await page.mouse.up();
  await expect(page.getByRole('button', { name: '趋势' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('睡眠时长', { exact: true })).toBeVisible();
  // 反向拖回「今日」(0)：拖动不误伤点按逻辑，松手后吸附回第一格
  await page.mouse.move(xOf(2), y);
  await page.mouse.down();
  await page.mouse.move(xOf(0), y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: '今日', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: '生息' })).toBeVisible();
  // 点按切换仍然可用（等过拖动后的 350ms 防误触窗口，模拟真人操作间隔）
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '我的' }).tap();
  await expect(page.getByRole('button', { name: '我的' })).toHaveAttribute('aria-current', 'page');
});

test('宽 390 视口：核心页面无横向溢出（Chrome 模拟，非真机、非 WebKit）', async ({ page }) => {
  const noHScroll = async () => page.evaluate(() => {
    const root = document.documentElement;
    return { client: root.clientWidth, scroll: root.scrollWidth, body: document.body.scrollWidth };
  });
  const assertNoOverflow = async () => {
    const w = await noHScroll();
    expect(w.scroll, `root scrollWidth ${w.scroll} > clientWidth ${w.client}`).toBeLessThanOrEqual(w.client + 1);
    expect(w.body).toBeLessThanOrEqual(w.client + 1);
  };

  await page.goto('./');
  await expect(page.getByRole('heading', { name: '生息' })).toBeVisible();
  const vp = page.viewportSize();
  expect(vp?.width).toBe(390);
  await assertNoOverflow();

  for (const name of ['历史', '趋势', '我的'] as const) {
    await page.getByRole('button', { name }).tap();
    await assertNoOverflow();
  }
  await page.getByRole('button', { name: '今日', exact: true }).tap();
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  await assertNoOverflow();
  await page.getByRole('button', { name: '关闭' }).tap();
  await page.getByRole('button', { name: '添加心理状态' }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  await assertNoOverflow();
  await shot(page, '13-viewport-390');
});

test('v0.6.0 今日饮食合并：独立摘要条已撤，饮食区内按餐次分组显示', async ({ page }) => {
  await page.goto('./');
  // v0.5.0 的独立摘要条已撤除，今日页只留饮食区一个饮食区块
  await expect(page.getByTestId('meal-summary')).toHaveCount(0);
  const diet = page.locator('section[aria-label="饮食"]');
  await expect(diet).toContainText('没有记录');
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await page.getByRole('button', { name: '午餐', exact: true }).tap();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('番茄炒蛋盖饭');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('午餐 · 番茄炒蛋盖饭')).toBeVisible();
  await expect(page.getByTestId('meal-groups')).toBeVisible();
  await expect(diet).toContainText('午餐');
  await expect(diet).toContainText('番茄炒蛋盖饭');
});

test('v0.5.0 常用食物一键重记：表单点一下常用食物直接再记一笔', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await page.getByRole('button', { name: '午餐', exact: true }).tap();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('番茄炒蛋盖饭');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.locator('[data-testid=record-meal]')).toHaveCount(1);
  // 再次打开饮食表单：常用食物出现，点一下直接落库（表单关闭、记录变两条）
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await page.getByRole('button', { name: '一键重记 番茄炒蛋盖饭' }).tap();
  await expect(page.locator('[data-testid=record-meal]')).toHaveCount(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('v0.5.0 跨午夜日期滚动：App 开着跨过 0 点，「今日」自动变成新的一天', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T23:59:00+08:00') });
  await page.goto('./');
  await expect(page.getByText('3月1日')).toBeVisible();
  await page.clock.runFor(180_000); // 跨过午夜并越过每分钟检查点
  await expect(page.getByText('3月2日')).toBeVisible();
  await expect(page.getByText('3月1日')).toHaveCount(0);
});

test('v0.6.0 睡眠新字段：夜间醒来步进器 + 睡眠质量 / 起床精神点选 → 卡片可见 → 趋势出现自评与时刻面板', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '记录睡眠' }).tap();
  await page.getByLabel('入睡时间').fill('23:00');
  await page.getByLabel('起床时间').fill('07:00');
  // 步进器：未记录 → 点＋从 0 次起，再点＋为 1 次
  await page.getByRole('button', { name: '夜间醒来次数增加' }).tap();
  await expect(page.getByText('0 次', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '夜间醒来次数增加' }).tap();
  await expect(page.getByText('1 次', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: '睡眠质量 4' }).tap();
  await page.getByRole('radio', { name: '起床后精神状态 5' }).tap();
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  const card = page.getByTestId('record-sleep');
  await expect(card).toContainText('睡眠质量 4/5');
  await expect(card).toContainText('起床精神 5/5');
  await expect(card).toContainText('夜间醒来 1 次');
  // 编辑回显：重新打开，新字段的值还在
  await page.getByRole('button', { name: '编辑 睡眠 · 8 小时' }).tap();
  await expect(page.getByText('1 次', { exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: '睡眠质量 4' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: '关闭' }).tap();
  // 趋势页：睡眠质量 / 起床精神点图与入睡起床时刻面板出现
  await page.getByRole('button', { name: '趋势' }).tap();
  await expect(page.getByText('睡眠质量（主观自评）')).toBeVisible();
  await expect(page.getByText('起床后精神状态（主观自评）')).toBeVisible();
  await expect(page.getByText('入睡 / 起床时刻')).toBeVisible();
  // 睡眠时长面板可切到按周 / 按月聚合（v0.8.0 起运动面板也有同名切换，定位限定在睡眠面板内）
  const sleepPanel = page.locator('section').filter({ has: page.getByRole('heading', { name: '睡眠时长' }) });
  await sleepPanel.getByRole('button', { name: '按周', exact: true }).tap();
  await expect(sleepPanel.getByText(/近 12 周/)).toBeVisible();
  await sleepPanel.getByRole('button', { name: '按月', exact: true }).tap();
  await expect(sleepPanel.getByText(/近 6 个月/)).toBeVisible();
  await shot(page, '14-sleep-v060-trends');
});

test('v0.7.0 饮食管理：表单标签「饮食感受」+ 趋势页饮食统计（餐次分布 / 常吃食物）', async ({ page }) => {
  await page.goto('./');
  // D5：饮食表单原「备注」标签已改为「饮食感受」，填入内容在记录卡上原样可见（底层仍是 note）
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await expect(page.getByLabel('饮食感受')).toBeVisible();
  await page.getByRole('button', { name: '午餐', exact: true }).tap();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('番茄炒蛋盖饭');
  await page.getByLabel('饮食感受').fill('很满足');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.getByText('午餐 · 番茄炒蛋盖饭')).toBeVisible();
  await expect(page.getByText('很满足')).toBeVisible();
  // 再记一笔早餐，凑出两餐次分布
  await page.getByRole('button', { name: '记录饮食' }).tap();
  await page.getByRole('button', { name: '早餐', exact: true }).tap();
  await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill('燕麦粥');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  await expect(page.locator('[data-testid=record-meal]')).toHaveCount(2);
  // 趋势页饮食面板：统计小结 + 餐次分布（各 1 条 · 50%）+ 常吃食物 Top
  await page.getByRole('button', { name: '趋势' }).tap();
  await expect(page.getByText(/最长连续记录 1 天/)).toBeVisible();
  await expect(page.getByText('餐次分布')).toBeVisible();
  await expect(page.getByText('1 条 · 50%').first()).toBeVisible();
  await expect(page.getByText('常吃的食物（按记录次数统计，与营养无关）')).toBeVisible();
  await expect(page.getByText('番茄炒蛋盖饭')).toBeVisible();
  await expect(page.getByText('燕麦粥')).toBeVisible();
  await shot(page, '15-diet-v070-trends');
});

test('v0.8.0 运动管理：开始时间 → 卡片时段 → 趋势运动面板口径与周 / 月切换', async ({ page }) => {
  await page.goto('./');
  // 表单：开始 / 结束时间成对填写（v0.8.0 新增开始时间，与结束时间对称、都可选）
  await page.getByRole('button', { name: '记录运动' }).tap();
  await page.getByRole('button', { name: '跑步', exact: true }).tap();
  await page.getByRole('button', { name: '30 分钟', exact: true }).tap();
  await page.getByLabel('运动开始时间').fill('19:00');
  await page.getByLabel('运动结束时间').fill('19:30');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  // 记录卡：标题呈现时段
  const card = page.getByTestId('record-exercise');
  await expect(card).toContainText('跑步 · 19:00–19:30 · 30 分钟');
  // 编辑回显：开始 / 结束时间都还在
  await page.getByRole('button', { name: '编辑 跑步 · 19:00–19:30 · 30 分钟' }).tap();
  await expect(page.getByLabel('运动开始时间')).toHaveValue('19:00');
  await expect(page.getByLabel('运动结束时间')).toHaveValue('19:30');
  await page.getByRole('button', { name: '关闭' }).tap();
  // 趋势页运动面板：逐日小结注明统一口径（手记优先 + 导入补位），可切按周 / 按月（定位限定在运动面板内）
  await page.getByRole('button', { name: '趋势' }).tap();
  const exPanel = page.locator('section').filter({ has: page.getByRole('heading', { name: '运动时长' }) });
  await expect(exPanel.getByText(/手记优先，无手记时用苹果健康导入补位/)).toBeVisible();
  await exPanel.getByRole('button', { name: '按周', exact: true }).tap();
  await expect(exPanel.getByText(/近 12 周/)).toBeVisible();
  await exPanel.getByRole('button', { name: '按月', exact: true }).tap();
  await expect(exPanel.getByText(/近 6 个月/)).toBeVisible();
  await shot(page, '16-exercise-v080-trends');
});

test('v0.9.0 每周健康报告：跨两周造数 → 趋势页周报对照正确 → 切上一周', async ({ page }) => {
  // 固定在 2026-03-04（周三）：本周 = 3/2（周一）~ 3/8（周日），上周 = 2/23 ~ 3/1
  await page.clock.install({ time: new Date('2026-03-04T10:00:00+08:00') });
  await page.goto('./');
  const addSleep = async (date: string, bed: string, wake: string, quality?: number) => {
    await page.getByRole('button', { name: '记录睡眠' }).tap();
    await page.getByLabel('起床日期').fill(date);
    await page.getByLabel('入睡时间').fill(bed);
    await page.getByLabel('起床时间').fill(wake);
    if (quality) await page.getByRole('radio', { name: `睡眠质量 ${quality}` }).tap();
    await page.getByRole('button', { name: '保存', exact: true }).tap();
  };
  // 本周睡眠两晚：480 分钟（质量 4）+ 420 分钟（质量 2）→ 平均 7 小时 30 分，质量平均 3.0
  await addSleep('2026-03-02', '23:00', '07:00', 4);
  await addSleep('2026-03-03', '23:00', '06:00', 2);
  // 上周睡眠一晚：360 分钟（6 小时），无质量自评
  await addSleep('2026-02-24', '22:00', '04:00');
  // 本周运动一笔（03-03 跑步 30 分钟）；上周无运动
  await page.getByRole('button', { name: '记录运动' }).tap();
  await page.getByRole('button', { name: '跑步', exact: true }).tap();
  await page.getByRole('button', { name: '30 分钟', exact: true }).tap();
  await page.getByLabel('运动日期').fill('2026-03-03');
  await page.getByRole('button', { name: '保存', exact: true }).tap();
  // 两周各一笔午餐
  const addMeal = async (date: string, food: string) => {
    await page.getByRole('button', { name: '记录饮食' }).tap();
    await page.getByLabel('日期', { exact: true }).fill(date);
    await page.getByRole('button', { name: '午餐', exact: true }).tap();
    await page.getByPlaceholder('例如：燕麦粥、鸡蛋').fill(food);
    await page.getByRole('button', { name: '保存', exact: true }).tap();
  };
  await addMeal('2026-03-02', '面条');
  await addMeal('2026-02-24', '米饭');
  // 趋势页顶部周报小节（定位限定在周报 section 内，避免与下方各面板文案撞名）
  await page.getByRole('button', { name: '趋势' }).tap();
  const report = page.locator('section').filter({ has: page.getByRole('heading', { name: '每周报告' }) });
  await expect(report.getByText('（本周）')).toBeVisible();
  await expect(report.getByText('7 小时 30 分', { exact: true })).toBeVisible(); // 本周平均睡眠
  await expect(report.getByText('上周 6 小时')).toBeVisible();
  await expect(report.getByText('+1 小时 30 分')).toBeVisible(); // 差值只报事实
  await expect(report.getByText('3.0 分')).toBeVisible(); // 睡眠质量周平均（主观自评）
  await expect(report.getByText('30 分钟', { exact: true })).toBeVisible(); // 本周运动总时长
  await expect(report.getByRole('button', { name: '下一周' })).toBeDisabled(); // 不能翻到未来周
  // 切到上一周：平均睡眠变成本周值 6 小时；再上一周无任何记录 → 上周位置写「无记录」
  await report.getByRole('button', { name: '上一周' }).tap();
  await expect(report.getByText('（上周）')).toBeVisible();
  await expect(report.getByText('6 小时', { exact: true })).toBeVisible();
  await expect(report.getByText('上周无记录').first()).toBeVisible();
  // 切回来
  await report.getByRole('button', { name: '下一周' }).tap();
  await expect(report.getByText('（本周）')).toBeVisible();
  await expect(report.getByText('7 小时 30 分', { exact: true })).toBeVisible();
  await shot(page, '17-weekly-report-v090');
});
