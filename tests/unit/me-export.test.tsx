import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MeScreen } from '../../src/screens/Me';
import { db } from '../../src/lib/db';
import { saveTextFile } from '../../src/lib/share';

vi.mock('../../src/lib/share', () => ({ saveTextFile: vi.fn() }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('我的页 · 导出备份的「上次导出」标记（v0.4.4 回归）', () => {
  it('用户在分享面板取消导出时，不写 lastBackupAt', async () => {
    vi.mocked(saveTextFile).mockResolvedValue('cancelled');
    render(<MeScreen toast={() => undefined} openSync={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: '导出完整备份（含照片）' }));
    await waitFor(() => expect(vi.mocked(saveTextFile)).toHaveBeenCalled());
    // 给 doExport 的后续写入留出完成时间
    await new Promise((r) => setTimeout(r, 50));
    expect(await db.meta.get('lastBackupAt')).toBeUndefined();
  });

  it('真正导出成功时，写入 lastBackupAt', async () => {
    vi.mocked(saveTextFile).mockResolvedValue('downloaded');
    render(<MeScreen toast={() => undefined} openSync={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: '导出完整备份（含照片）' }));
    await waitFor(async () => expect(await db.meta.get('lastBackupAt')).toBeTruthy());
  });
});
