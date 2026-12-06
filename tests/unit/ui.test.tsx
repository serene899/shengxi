import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach } from 'vitest';
import App from '../../src/App';
import { db } from '../../src/lib/db';
import type { ExerciseRecord } from '../../src/lib/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function remount() {
  cleanup();
  render(<App />);
}

describe('界面冒烟（jsdom）', () => {
  it('首页概览卡是饮食/睡眠/运动的记录入口，心理状态可从记录流添加，空白日显示“没有记录”', async () => {
    render(<App />);
    // v0.4.1：快速添加行已删除，入口并入概览卡（记录流分组的「添加」承担心理状态入口）
    for (const l of ['记录饮食', '记录睡眠', '记录运动', '添加心理状态']) expect(await screen.findByRole('button', { name: l })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('没有记录')).toHaveLength(4));
  });

  it('记录一餐：填食物名称 → 保存 → 出现在当天列表', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录饮食' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '午餐' }));
    fireEvent.change(within(dialog).getByPlaceholderText('例如：燕麦粥、鸡蛋'), { target: { value: '番茄炒蛋' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('午餐 · 番茄炒蛋')).toBeTruthy());
    expect(await db.records.count()).toBe(1);
  });

  it('睡眠表单实时显示跨午夜时长', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录睡眠' }));
    fireEvent.change(screen.getByLabelText('入睡时间'), { target: { value: '23:30' } });
    fireEvent.change(screen.getByLabelText('起床时间'), { target: { value: '07:15' } });
    expect(screen.getByTestId('sleep-duration').textContent).toContain('7 小时 45 分');
  });

  it('空白保存给出提示而不是写入空记录', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录运动' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })); });
    expect((await screen.findByRole('alert')).textContent).toContain('至少');
    expect(await db.records.count()).toBe(0);
  });

  it('心理状态页面标明“主观感受”与非医学指标', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '添加心理状态' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByText('（主观感受）')).toHaveLength(3);
    expect(within(dialog).getByText(/不是医学指标/)).toBeTruthy();
  });
});

describe('饮食 / 睡眠 / 运动：添加、编辑、删除，卸载重挂后仍在（IndexedDB）', () => {
  it('饮食记录可添加、编辑、删除，重挂后数据仍在', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录饮食' }));
    const add = screen.getByRole('dialog');
    fireEvent.click(within(add).getByRole('button', { name: '加餐' }));
    fireEvent.change(within(add).getByPlaceholderText('例如：燕麦粥、鸡蛋'), { target: { value: '虚构水果拼盘' } });
    await act(async () => { fireEvent.click(within(add).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('加餐 · 虚构水果拼盘')).toBeTruthy());

    await remount();
    await waitFor(() => expect(screen.getByText('加餐 · 虚构水果拼盘')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '编辑 加餐 · 虚构水果拼盘' }));
    const edit = screen.getByRole('dialog');
    expect(within(edit).getByRole('heading', { name: '编辑饮食' })).toBeTruthy();
    fireEvent.change(within(edit).getByPlaceholderText('例如：燕麦粥、鸡蛋'), { target: { value: '虚构水果拼盘（已改）' } });
    await act(async () => { fireEvent.click(within(edit).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('加餐 · 虚构水果拼盘（已改）')).toBeTruthy());

    await remount();
    await waitFor(() => expect(screen.getByText('加餐 · 虚构水果拼盘（已改）')).toBeTruthy());
    expect(screen.queryByText('加餐 · 虚构水果拼盘', { exact: true })).toBeNull();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { fireEvent.click(within(screen.getByTestId('record-meal')).getByRole('button', { name: '删除' })); });
    await waitFor(() => expect(screen.queryByText('加餐 · 虚构水果拼盘（已改）')).toBeNull());
    expect(await db.records.count()).toBe(0);

    await remount();
    await waitFor(() => expect(screen.getAllByText('没有记录')).toHaveLength(4));
    expect(screen.queryByText(/虚构水果拼盘/)).toBeNull();
  });

  it('睡眠记录可添加、编辑、删除，重挂后数据仍在', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录睡眠' }));
    const add = screen.getByRole('dialog');
    fireEvent.change(within(add).getByLabelText('入睡时间'), { target: { value: '23:00' } });
    fireEvent.change(within(add).getByLabelText('起床时间'), { target: { value: '07:00' } });
    await act(async () => { fireEvent.click(within(add).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('睡眠 · 8 小时')).toBeTruthy());

    await remount();
    await waitFor(() => expect(screen.getByText('睡眠 · 8 小时')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '编辑 睡眠 · 8 小时' }));
    const edit = screen.getByRole('dialog');
    expect(within(edit).getByRole('heading', { name: '编辑睡眠' })).toBeTruthy();
    fireEvent.change(within(edit).getByLabelText('起床时间'), { target: { value: '06:30' } });
    await waitFor(() => expect(within(edit).getByTestId('sleep-duration').textContent).toContain('7 小时 30 分'));
    await act(async () => { fireEvent.click(within(edit).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('睡眠 · 7 小时 30 分')).toBeTruthy());

    await remount();
    await waitFor(() => expect(screen.getByText('睡眠 · 7 小时 30 分')).toBeTruthy());
    expect(screen.queryByText('睡眠 · 8 小时')).toBeNull();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { fireEvent.click(within(screen.getByTestId('record-sleep')).getByRole('button', { name: '删除' })); });
    await waitFor(() => expect(screen.queryByText('睡眠 · 7 小时 30 分')).toBeNull());

    await remount();
    await waitFor(() => expect(screen.getAllByText('没有记录')).toHaveLength(4));
    expect(screen.queryByText(/睡眠 ·/)).toBeNull();
  });

  it('运动记录可添加、编辑、删除，重挂后数据仍在', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录运动' }));
    const add = screen.getByRole('dialog');
    fireEvent.click(within(add).getByRole('button', { name: '跑步' }));
    fireEvent.click(within(add).getByRole('button', { name: '30 分钟' }));
    await act(async () => { fireEvent.click(within(add).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('跑步 · 30 分钟')).toBeTruthy());

    await remount();
    await waitFor(() => expect(screen.getByText('跑步 · 30 分钟')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '编辑 跑步 · 30 分钟' }));
    const edit = screen.getByRole('dialog');
    expect(within(edit).getByRole('heading', { name: '编辑运动' })).toBeTruthy();
    fireEvent.click(within(edit).getByRole('button', { name: '45 分钟' }));
    await act(async () => { fireEvent.click(within(edit).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('跑步 · 45 分钟')).toBeTruthy());

    await remount();
    await waitFor(() => expect(screen.getByText('跑步 · 45 分钟')).toBeTruthy());
    expect(screen.queryByText('跑步 · 30 分钟')).toBeNull();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { fireEvent.click(within(screen.getByTestId('record-exercise')).getByRole('button', { name: '删除' })); });
    await waitFor(() => expect(screen.queryByText('跑步 · 45 分钟')).toBeNull());

    await remount();
    await waitFor(() => expect(screen.getAllByText('没有记录')).toHaveLength(4));
    expect(screen.queryByText(/跑步 ·/)).toBeNull();
  });

  it('运动开始时间（v0.8.0）：表单填开始 / 结束时间 → 卡片显示时段 → 落库带 startTime，编辑回显', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录运动' }));
    const add = screen.getByRole('dialog');
    fireEvent.click(within(add).getByRole('button', { name: '跑步' }));
    fireEvent.change(within(add).getByLabelText('运动时长（分钟）'), { target: { value: '40' } });
    fireEvent.change(within(add).getByLabelText('运动开始时间'), { target: { value: '19:00' } });
    fireEvent.change(within(add).getByLabelText('运动结束时间'), { target: { value: '19:40' } });
    await act(async () => { fireEvent.click(within(add).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('跑步 · 19:00–19:40 · 40 分钟')).toBeTruthy());
    const [r] = (await db.records.toArray()) as ExerciseRecord[];
    expect(r).toMatchObject({ startTime: '19:00', endTime: '19:40', durationMinutes: 40 });

    fireEvent.click(screen.getByRole('button', { name: '编辑 跑步 · 19:00–19:40 · 40 分钟' }));
    const edit = screen.getByRole('dialog');
    expect((within(edit).getByLabelText('运动开始时间') as HTMLInputElement).value).toBe('19:00');
    expect((within(edit).getByLabelText('运动结束时间') as HTMLInputElement).value).toBe('19:40');
  });

  it('历史「按类型筛选」列表也能删除记录', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '记录饮食' }));
    const add = screen.getByRole('dialog');
    fireEvent.click(within(add).getByRole('button', { name: '早餐' }));
    fireEvent.change(within(add).getByPlaceholderText('例如：燕麦粥、鸡蛋'), { target: { value: '虚构燕麦' } });
    await act(async () => { fireEvent.click(within(add).getByRole('button', { name: '保存' })); });
    await waitFor(() => expect(screen.getByText('早餐 · 虚构燕麦')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '历史' }));
    fireEvent.click(screen.getByRole('tab', { name: '按类型筛选' }));
    await waitFor(() => expect(screen.getByText('早餐 · 虚构燕麦')).toBeTruthy());
    const card = screen.getByTestId('record-meal');
    expect(within(card).getByRole('button', { name: '删除' })).toBeTruthy();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { fireEvent.click(within(card).getByRole('button', { name: '删除' })); });
    await waitFor(() => expect(screen.queryByText('早餐 · 虚构燕麦')).toBeNull());
    expect(await db.records.count()).toBe(0);
  });
});
