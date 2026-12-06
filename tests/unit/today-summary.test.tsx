import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/App';
import { MealForm } from '../../src/components/forms';
import { db } from '../../src/lib/db';
import { buildMeal, buildSleep, saveMeal } from '../../src/lib/records';
import { today } from '../../src/lib/time';
import { dayMetrics, mealGroups } from '../../src/screens/Today';
import type { HealthRecord, MealRecord } from '../../src/lib/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('饮食按餐次分组（mealGroups，v0.6.0 合并）', () => {
  const meal = (p: Partial<MealRecord>): MealRecord => buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '占位', ...p });

  it('按餐次顺序（早午晚加餐）分组，组内保持原有顺序', () => {
    const rows = [
      meal({ mealType: 'dinner', foodName: '沙拉' }),
      meal({ mealType: 'lunch', foodName: '牛肉面' }),
      meal({ mealType: 'breakfast', foodName: '豆浆' }),
      meal({ mealType: 'lunch', foodName: '鸡蛋' }),
    ] as HealthRecord[];
    const groups = mealGroups(rows);
    expect(groups.map((g) => g.label)).toEqual(['早餐', '午餐', '晚餐']);
    expect(groups[1].records.map((r) => r.foodName)).toEqual(['牛肉面', '鸡蛋']);
  });

  it('非饮食记录不参与分组；空列表返回空', () => {
    const rows = [buildSleep({ date: '2026-03-02', manualMinutes: 420 })] as HealthRecord[];
    expect(mealGroups(rows)).toEqual([]);
    expect(mealGroups([])).toEqual([]);
  });
});

describe('睡眠卡入睡—起床小字（dayMetrics，v0.5.0）', () => {
  it('手记睡眠填了双时间时小字显示时间段', () => {
    const rows = [buildSleep({ date: today(), bedTime: '23:10', wakeTime: '06:50' })] as HealthRecord[];
    const tiles = dayMetrics(rows);
    expect(tiles[0].sub).toBe('23:10 入睡 · 06:50 起床');
  });

  it('只手填时长（无双时间）时不编造时间段', () => {
    const rows = [buildSleep({ date: today(), manualMinutes: 420 })] as HealthRecord[];
    const tiles = dayMetrics(rows);
    expect(tiles[0].value).toBe('7 小时');
    expect(tiles[0].sub).toBeUndefined();
  });
});

describe('今日页饮食区按餐次分组（v0.6.0 合并）', () => {
  it('独立摘要条已撤除；饮食区内按餐次分组列出食物名，无记录时是轻量空态', async () => {
    render(<App />);
    const diet = await screen.findByRole('region', { name: '饮食' }, { timeout: 8000 });
    expect(screen.queryByTestId('meal-summary')).toBeNull();
    expect(within(diet).getByText('没有记录')).toBeTruthy();
    await saveMeal({ date: today(), mealType: 'lunch', foodName: '虚构面条' });
    await saveMeal({ date: today(), mealType: 'breakfast', foodName: '虚构豆浆' });
    await waitFor(() => {
      expect(screen.getByTestId('meal-groups')).toBeTruthy();
      expect(within(diet).getByText('早餐')).toBeTruthy();
      expect(within(diet).getByText('早餐 · 虚构豆浆')).toBeTruthy();
      expect(within(diet).getByText('午餐')).toBeTruthy();
      expect(within(diet).getByText('午餐 · 虚构面条')).toBeTruthy();
    }, { timeout: 8000 });
    expect(screen.queryByTestId('meal-summary')).toBeNull();
  }, 20000);
});

describe('饮食感受显性化（MealForm，v0.7.0 / D5）', () => {
  it('原「备注」标签改为「饮食感受」并带人话占位提示；填入的内容仍存进 note 字段', async () => {
    const onDone = vi.fn();
    render(<MealForm date="2026-03-01" onDone={onDone} />);
    await waitFor(() => expect(screen.getByLabelText('饮食感受')).toBeTruthy(), { timeout: 8000 });
    const ta = screen.getByLabelText('饮食感受') as HTMLTextAreaElement;
    expect(ta.placeholder).toContain('很满足');
    expect(screen.queryByLabelText('备注')).toBeNull();
    fireEvent.change(screen.getByLabelText('吃了什么'), { target: { value: '虚构拉面' } });
    fireEvent.change(ta, { target: { value: '吃完有点撑' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled(), { timeout: 8000 });
    const rows = (await db.records.toArray()) as MealRecord[];
    const added = rows.filter((r) => r.date === '2026-03-01');
    expect(added).toHaveLength(1);
    expect(added[0].note).toBe('吃完有点撑');
  }, 20000);
});

describe('常用食物一键重记（MealForm，v0.5.0）', () => {
  it('新建时出现常用 chips，点一下直接落库一条新记录', async () => {
    await saveMeal({ date: '2026-02-20', mealType: 'breakfast', foodName: '燕麦粥', time: '07:30' });
    await saveMeal({ date: '2026-02-21', mealType: 'breakfast', foodName: '燕麦粥', time: '07:35' });
    const onDone = vi.fn();
    // 表单日期不是今天 → 餐次沿用这个食物上次的餐次（早餐），可断言
    render(<MealForm date="2026-03-01" onDone={onDone} />);
    const chip = await screen.findByRole('button', { name: '一键重记 燕麦粥' }, { timeout: 8000 });
    fireEvent.click(chip);
    await waitFor(() => expect(onDone).toHaveBeenCalled(), { timeout: 8000 });
    const rows = (await db.records.toArray()) as MealRecord[];
    const added = rows.filter((r) => r.date === '2026-03-01');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ kind: 'meal', mealType: 'breakfast', foodName: '燕麦粥' });
    expect(added[0].time).toMatch(/^\d{2}:\d{2}$/);
  }, 20000);

  it('编辑已有记录时不出现常用 chips', async () => {
    const rec = await saveMeal({ date: '2026-02-20', mealType: 'breakfast', foodName: '燕麦粥' });
    render(<MealForm date="2026-02-20" initial={rec} onDone={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('吃了什么')).toBeTruthy(), { timeout: 8000 });
    expect(screen.queryByRole('button', { name: /一键重记/ })).toBeNull();
  }, 20000);

  it('没有任何历史饮食时不出现常用区', async () => {
    render(<MealForm date="2026-03-01" onDone={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('吃了什么')).toBeTruthy(), { timeout: 8000 });
    expect(screen.queryByRole('button', { name: /一键重记/ })).toBeNull();
  }, 20000);
});
