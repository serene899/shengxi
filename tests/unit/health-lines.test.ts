import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import {
  HEALTH_LINES_HEADER, importHealthDays, parseHealthImportText, validateHealthImport, validateHealthLines,
} from '../../src/lib/health';
import { addDays, today } from '../../src/lib/time';
import type { HealthDay } from '../../src/lib/types';

// 日期一律相对今天计算，避免依赖运行机器的时钟（文本格式会拒绝晚于明天的日期）
const D = (n: number) => addDays(today(), n); // n 为负表示 n 天前
const stripTime = (rows: HealthDay[]) => rows.map(({ updatedAt: _u, ...rest }) => rest);

const linesFile = (rows: string[]) => [HEALTH_LINES_HEADER, ...rows].join('\n');

describe('文本行格式解析', () => {
  it('全字段一行：workoutMinutes 转成一条「体能训练」，其余字段原样', () => {
    const v = validateHealthLines(linesFile([`${D(-1)}|7654|452|25|62.4|60`]));
    expect(v.ok).toBe(true);
    expect(v.sourceFormat).toBe('lines');
    expect(v.file!.days).toEqual([{
      date: D(-1), steps: 7654, sleepMinutes: 452,
      workouts: [{ type: '体能训练', minutes: 25 }],
      weightKg: 62.4, restingHeartRate: 60,
    }]);
  });

  it('尾部空段可省略、中间空段表示无此项', () => {
    const v = validateHealthLines(linesFile([
      `${D(-3)}|7654`, // 只有步数
      `${D(-2)}||450`, // 只有睡眠（中间空段）
      `${D(-1)}|100||30||61`, // 步数 + 运动 + 静息心率，睡眠与体重空
    ]));
    expect(v.ok).toBe(true);
    expect(v.file!.days[0]).toEqual({ date: D(-3), steps: 7654 });
    expect(v.file!.days[1]).toEqual({ date: D(-2), sleepMinutes: 450 });
    expect(v.file!.days[2]).toEqual({ date: D(-1), steps: 100, workouts: [{ type: '体能训练', minutes: 30 }], restingHeartRate: 61 });
  });

  it('BOM、空行、每行首尾空白、标题行前后空白都容忍', () => {
    const text = `﻿\n  ${HEALTH_LINES_HEADER}  \n\n  ${D(-1)} | 7654 | 452  \n\n`;
    const v = validateHealthLines(text);
    expect(v.ok).toBe(true);
    expect(v.file!.days).toEqual([{ date: D(-1), steps: 7654, sleepMinutes: 452 }]);
  });

  it('运动分钟：0 不产生训练；越界 / 小数 / 负数拒绝', () => {
    const zero = validateHealthLines(linesFile([`${D(-1)}|100||0`]));
    expect(zero.ok).toBe(true);
    expect(zero.file!.days[0].workouts).toBeUndefined();
    expect(validateHealthLines(linesFile([`${D(-1)}|100||1441`])).ok).toBe(false);
    expect(validateHealthLines(linesFile([`${D(-1)}|100||1.5`])).ok).toBe(false);
    expect(validateHealthLines(linesFile([`${D(-1)}|100||-5`])).ok).toBe(false);
  });

  it('同文件同日多行：逐字段合并，后行非空覆盖先行', () => {
    const v = validateHealthLines(linesFile([
      `${D(-1)}|5000`,
      `${D(-1)}||440||63.5`,
      `${D(-1)}|6000`,
    ]));
    expect(v.ok).toBe(true);
    expect(v.file!.days).toEqual([{ date: D(-1), steps: 6000, sleepMinutes: 440, weightKg: 63.5 }]);
  });

  it('日期边界：明天可以，后天拒绝并指明行号', () => {
    expect(validateHealthLines(linesFile([`${D(1)}|100`])).ok).toBe(true);
    const v = validateHealthLines(linesFile([`${D(2)}|100`]));
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('第 2 行');
    expect(v.errors.join()).toContain('晚于明天');
  });
});

describe('文本行格式拒绝（整文件、零改动）', () => {
  it('非法行给出正确物理行号（含空行在内计数）', () => {
    const text = [HEALTH_LINES_HEADER, '', `${D(-2)}|100`, `${D(-1)}|200001`].join('\n'); // 坏行是物理第 4 行
    const v = validateHealthLines(text);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('第 4 行');
    expect(v.errors.join()).toContain('steps 无效');
  });

  it('非数字、字段过多、缺标识行都拒绝；全空行不再单独报错（v0.4.3）', () => {
    expect(validateHealthLines(linesFile([`${D(-1)}|abc`])).errors.join()).toContain('步数不是数字');
    expect(validateHealthLines(linesFile([`${D(-1)}|1|2|3|4|5|6`])).errors.join()).toContain('字段过多');
    // v0.4.3 起全空行会被跳过；但整份文件一行有效数据都没有 → 仍以「没有健康数据」拒绝
    expect(validateHealthLines(linesFile([`${D(-1)}`])).errors.join()).toContain('没有健康数据');
    expect(validateHealthLines(linesFile([`${D(-1)}|||||`])).errors.join()).toContain('没有健康数据');
    expect(validateHealthLines(`${D(-1)}|7654`).ok).toBe(false); // 没有标识行（直接调用解析器时）
    expect(validateHealthLines(HEALTH_LINES_HEADER).errors.join()).toContain('没有健康数据');
    expect(validateHealthLines('').ok).toBe(false);
  });

  it('数值越界沿用 JSON 同一套口径', () => {
    const bad = (row: string) => validateHealthLines(linesFile([row]));
    expect(bad(`${D(-1)}|-1`).ok).toBe(false);
    expect(bad(`${D(-1)}|1.5`).ok).toBe(false); // 步数带小数
    expect(bad(`${D(-1)}||1441`).ok).toBe(false); // 睡眠越界
    expect(bad(`${D(-1)}||||19`).ok).toBe(false); // 体重过低
    expect(bad(`${D(-1)}|||||251`).ok).toBe(false); // 静息心率高于 JSON 口径上限 250
    expect(bad(`${D(-1)}|||||250`).ok).toBe(true);
    expect(bad('2026-02-30|100').ok).toBe(false); // 不存在的日期
  });

  it('校验失败后本机 healthDays 零改动', async () => {
    const ok = validateHealthLines(linesFile([`${D(-2)}|5000|430`]));
    expect(ok.ok).toBe(true);
    await importHealthDays(ok.file!.days);
    expect(await db.healthDays.count()).toBe(1);
    const bad = validateHealthLines(linesFile([`${D(-1)}|999999999`]));
    expect(bad.ok).toBe(false);
    expect(await db.healthDays.count()).toBe(1);
  });
});

describe('格式自动判别与双格式一致性', () => {
  const jsonText = () => JSON.stringify({
    format: 'shengxi-health', version: 1, exportedAt: '2026-11-14T13:30:00.000Z',
    days: [{
      date: D(-1), steps: 7654, sleepMinutes: 452,
      workouts: [{ type: '体能训练', minutes: 25 }],
      weightKg: 62.4, restingHeartRate: 60,
    }],
  });
  const txtText = () => linesFile([`${D(-1)}|7654|452|25|62.4|60`]);

  it('parseHealthImportText 按内容分流：JSON 走 JSON、标识行走文本', () => {
    const j = parseHealthImportText(jsonText());
    expect(j.ok).toBe(true);
    expect(j.sourceFormat).toBe('json');
    const t = parseHealthImportText(txtText());
    expect(t.ok).toBe(true);
    expect(t.sourceFormat).toBe('lines');
    // 没有标识行的纯文本行数据不会被误收：会按 JSON 处理并失败
    expect(parseHealthImportText(`${D(-1)}|7654`).ok).toBe(false);
  });

  it('同一天数据：两种格式解析出的 days 深比对一致', () => {
    const j = validateHealthImport(jsonText());
    const t = validateHealthLines(txtText());
    expect(j.ok).toBe(true);
    expect(t.ok).toBe(true);
    expect(t.file!.days).toEqual(j.file!.days);
  });

  it('同一天数据：两种格式分别落库，healthDays 结果一致且重导不重复', async () => {
    const t = parseHealthImportText(txtText());
    await importHealthDays(t.file!.days);
    const fromLines = stripTime(await db.healthDays.toArray());
    await db.healthDays.clear();
    const j = parseHealthImportText(jsonText());
    const r = await importHealthDays(j.file!.days);
    expect(r).toMatchObject({ written: 1, added: 1 });
    expect(stripTime(await db.healthDays.toArray())).toEqual(fromLines);
    const again = await importHealthDays(t.file!.days); // 文本格式重导
    expect(again).toMatchObject({ written: 1, added: 0, updated: 1 });
    expect(await db.healthDays.count()).toBe(1);
    expect(stripTime(await db.healthDays.toArray())).toEqual(fromLines);
  });
});

describe('v0.4.3 回归：空行 / 全空行容忍（真机导出形态）', () => {
  it('(a) 末行是今天、全字段为空：其余 29 天正常导入，今天不建行', async () => {
    const rows: string[] = [];
    for (let n = 29; n >= 1; n--) rows.push(`${D(-n)}|${8000 + n}`);
    rows.push(`${D(0)}|`); // 今天凌晨尚无数据，快捷指令只拼得出「日期|」
    const v = parseHealthImportText(linesFile(rows));
    expect(v.ok).toBe(true);
    expect(v.file!.days).toHaveLength(29);
    expect(v.file!.days.some((d) => d.date === D(0))).toBe(false);
    const r = await importHealthDays(v.file!.days);
    expect(r).toMatchObject({ written: 29, added: 29 });
    expect(await db.healthDays.count()).toBe(29);
    expect(await db.healthDays.get(D(0))).toBeUndefined();
  });

  it('(b) 头后空行、行间空行、仅空白行、尾随多个空行：正常导入', () => {
    const text = [HEALTH_LINES_HEADER, '', `${D(-2)}|5000`, '   ', `${D(-1)}|6000`, '', ''].join('\n') + '\n';
    const v = validateHealthLines(text);
    expect(v.ok).toBe(true);
    expect(v.file!.days).toHaveLength(2);
  });

  it('(c) 每个字段都带首尾空格：trim 后正常解析，数值不变', () => {
    const v = validateHealthLines(linesFile([` ${D(-1)} | 7654 | 452 | 25 | 62.4 | 60 `]));
    expect(v.ok).toBe(true);
    expect(v.file!.days).toEqual([{
      date: D(-1), steps: 7654, sleepMinutes: 452,
      workouts: [{ type: '体能训练', minutes: 25 }],
      weightKg: 62.4, restingHeartRate: 60,
    }]);
  });

  it('全空行夹在同日有数据行之间：合并结果不受影响', () => {
    const v = validateHealthLines(linesFile([`${D(-1)}|5000`, `${D(-1)}|`, `${D(-1)}||440`]));
    expect(v.ok).toBe(true);
    expect(v.file!.days).toEqual([{ date: D(-1), steps: 5000, sleepMinutes: 440 }]);
  });

  it('(d) 严格性不变：坏数值仍拒绝，行号按物理行序（含被跳过的空行 / 全空行）', () => {
    // 物理行：1 标识、2 空行、3 全空行（被跳过）、4 坏行
    const text = [HEALTH_LINES_HEADER, '', `${D(-1)}|`, `${D(-2)}|abc`].join('\n');
    const v = validateHealthLines(text);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('第 4 行');
    expect(v.errors.join()).toContain('步数不是数字');
  });

  it('(d) 严格性不变：全空但日期非法 / 晚于明天仍拒绝', () => {
    expect(validateHealthLines(linesFile(['2026-02-30|'])).ok).toBe(false);
    const future = validateHealthLines(linesFile([`${D(2)}|`]));
    expect(future.ok).toBe(false);
    expect(future.errors.join()).toContain('晚于明天');
  });

  it('文件只有标识行 + 今天全空行 → 没有健康数据', () => {
    const v = validateHealthLines(linesFile([`${D(0)}|`]));
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('没有健康数据');
  });
});
