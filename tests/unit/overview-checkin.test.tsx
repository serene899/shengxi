import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach } from 'vitest';
import App from '../../src/App';
import { db } from '../../src/lib/db';
import { buildBody, buildExercise, buildSleep, saveBody, saveMeal, saveRecord } from '../../src/lib/records';
import { today } from '../../src/lib/time';
import { dayMetrics, miniSeries, type MiniDayInput } from '../../src/screens/Today';
import type { HealthDay, HealthRecord } from '../../src/lib/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('v0.3.0 今日概览指标（dayMetrics）', () => {
  it('无数据时三项都显示 —，不编造数字', () => {
    const tiles = dayMetrics([]);
    expect(tiles.map((t) => t.value)).toEqual(['—', '—', '—']);
    expect(tiles.map((t) => t.key)).toEqual(['sleep', 'exercise', 'meal']);
  });

  it('睡眠求和、运动求和、饮食计数（沿用记录本身的分钟数）', () => {
    const rows = [
      buildSleep({ date: today(), bedTime: '23:30', wakeTime: '07:15' }), // 465 分钟
      buildExercise({ date: today(), exerciseType: '散步', durationMinutes: 20 }),
      buildExercise({ date: today(), exerciseType: '拉伸', durationMinutes: 10 }),
    ] as HealthRecord[];
    const tiles = dayMetrics(rows);
    expect(tiles[0].value).toBe('7 小时 45 分');
    expect(tiles[1].value).toBe('30');
    expect(tiles[1].unit).toBe('分钟');
    expect(tiles[2].value).toBe('—');
  });

  it('概览卡在界面上回显当天数据', async () => {
    // 先渲染等应用落定（启动迁移完成）再写种子，避免与 App 启动切库竞态（与真实使用顺序一致）
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('metric-sleep')).toBeTruthy(), { timeout: 8000 });
    await saveRecord(buildSleep({ date: today(), bedTime: '23:10', wakeTime: '06:50' })); // 460 分钟
    await saveRecord(buildExercise({ date: today(), exerciseType: '快走', durationMinutes: 30 }));
    await saveMeal({ date: today(), mealType: 'lunch', foodName: '虚构面条' });
    await saveMeal({ date: today(), mealType: 'dinner', foodName: '虚构沙拉' });
    await waitFor(() => {
      expect(screen.getByTestId('metric-sleep').textContent).toContain('7 小时 40 分');
      expect(screen.getByTestId('metric-exercise').textContent).toContain('30');
      expect(screen.getByTestId('metric-meal').textContent).toContain('2');
    }, { timeout: 8000 });
  }, 20000);
});

describe('v0.4.1 近 7 日迷你图数据（miniSeries）', () => {
  const hd = (p: Partial<HealthDay>): HealthDay => ({ date: '2026-01-01', source: 'apple-health', updatedAt: '2026-01-01T00:00:00.000Z', ...p });

  it('睡眠/运动优先手动记录，无手动时用导入值；饮食计数；步数/体重取导入；无数据为 null', () => {
    const days: MiniDayInput[] = [
      // 第 1 天：全空 → 全部 null
      { records: [], health: null },
      // 第 2 天：只有导入（睡眠 420、训练 30 分钟、步数 8000、体重 63.5）
      { records: [], health: hd({ sleepMinutes: 420, workouts: [{ type: '跑步', minutes: 30 }], steps: 8000, weightKg: 63.5 }) },
      // 第 3 天：手动睡眠 480 + 手动运动 20，同时也有导入值 → 手动优先
      {
        records: [
          buildSleep({ date: today(), bedTime: '23:00', wakeTime: '07:00' }),
          buildExercise({ date: today(), exerciseType: '散步', durationMinutes: 20 }),
        ] as HealthRecord[],
        health: hd({ sleepMinutes: 300, workouts: [{ type: '跑步', minutes: 45 }] }),
      },
      // 第 4 天：两条饮食
      {
        records: [
          { kind: 'meal', date: today() },
          { kind: 'meal', date: today() },
        ] as unknown as HealthRecord[],
        health: null,
      },
    ];
    const s = miniSeries(days);
    expect(s.sleep).toEqual([null, 420, 480, null]);
    expect(s.exercise).toEqual([null, 30, 20, null]);
    expect(s.meals).toEqual([null, null, null, 2]);
    expect(s.steps).toEqual([null, 8000, null, null]);
    expect(s.weight).toEqual([null, 63.5, null, null]);
  });

  it('输出与输入等长且顺序一致（7 天窗口逐日对齐）', () => {
    const days: MiniDayInput[] = Array.from({ length: 7 }, (_, i) => ({
      records: [],
      health: hd({ steps: (i + 1) * 1000 }),
    }));
    const s = miniSeries(days);
    for (const arr of Object.values(s)) expect(arr).toHaveLength(7);
    expect(s.steps).toEqual([1000, 2000, 3000, 4000, 5000, 6000, 7000]);
    expect(s.sleep).toEqual([null, null, null, null, null, null, null]);
  });
});

describe('v0.3.0 心理状态打卡（快点保存 + 回显）', () => {
  it('当日已有身体记录时回显分值，点按在其上合并保存（不新增记录、不丢其他维度）', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: '精力 4 分' })).toBeTruthy(), { timeout: 8000 });
    await saveBody({ date: today(), energy: 4, fatigue: 2, bodyFeeling: '肩膀有点紧' });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '精力 4 分' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: '疲劳 2 分' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: '舒适 3 分' }).getAttribute('aria-pressed')).toBe('false');
    }, { timeout: 8000 });

    fireEvent.click(screen.getByRole('button', { name: '舒适 3 分' }));
    await waitFor(async () => {
      const rows = await db.records.where('kind').equals('body').toArray();
      expect(rows).toHaveLength(1);
      const b = rows[0] as ReturnType<typeof buildBody>;
      expect(b.comfort).toBe(3);
      expect(b.energy).toBe(4);
      expect(b.fatigue).toBe(2);
      expect(b.bodyFeeling).toBe('肩膀有点紧'); // 打卡不冲掉文字字段
    }, { timeout: 8000 });
  }, 20000);

  it('空白日三次点按完成打卡，生成恰好一条身体记录', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '精力 5 分' }));
    fireEvent.click(screen.getByRole('button', { name: '舒适 4 分' }));
    fireEvent.click(screen.getByRole('button', { name: '疲劳 1 分' }));
    await waitFor(async () => {
      const rows = await db.records.where('kind').equals('body').toArray();
      expect(rows).toHaveLength(1);
      const b = rows[0] as ReturnType<typeof buildBody>;
      expect([b.energy, b.comfort, b.fatigue]).toEqual([5, 4, 1]);
    }, { timeout: 8000 });
  }, 20000);

  it('再次点按已选分值取消该项；三项全取消且无文字时记录被删除（不留空记录）', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: '精力 3 分' })).toBeTruthy(), { timeout: 8000 });
    await saveBody({ date: today(), energy: 3 });
    await waitFor(() => expect(screen.getByRole('button', { name: '精力 3 分' }).getAttribute('aria-pressed')).toBe('true'), { timeout: 8000 });
    fireEvent.click(screen.getByRole('button', { name: '精力 3 分' }));
    await waitFor(async () => expect(await db.records.count()).toBe(0), { timeout: 8000 });
  }, 20000);
});
