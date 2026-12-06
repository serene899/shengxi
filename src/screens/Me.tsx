import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { backupFileName, clearAll, exportBackup, restoreBackup, validateBackup } from '../lib/backup';
import { importHealthDays, parseHealthImportText, previewHealthImport, type HealthImportFile, type HealthImportPreview } from '../lib/health';
import { readBlobText } from '../lib/blob';
import { saveTextFile } from '../lib/share';
import { loadSampleData } from '../lib/sample';
import { MIGRATION_META_KEY, type MigrationMarker } from '../lib/migrate';
import { APP_VERSION } from '../lib/types';
import { Sheet } from '../components/ui';

export function Disclaimer() {
  return (
    <section className="card p-4 text-sm leading-relaxed text-ink/70" aria-label="说明">
      <h3 className="mb-1 font-semibold text-ink">关于生息</h3>
      <p>生息只用来记录你的饮食、睡眠、运动和身体感受，帮助你了解自己的生活习惯。</p>
      <p className="mt-1">它<b>不是医疗工具</b>：不做医疗诊断，不判断疾病，不提供治疗建议。精力、舒适度、疲劳感等分数是你自己的主观感受，不是医学指标。身体不适请咨询医生。</p>
      <p className="mt-1">所有数据只保存在这台设备的浏览器里，不上传任何服务器，没有统计或广告代码。</p>
    </section>
  );
}

/** iOS 设置式分组行：彩色图标块 + 标签 + chevron；按钮可访问名只含标签文本 */
function SettingRow({ icon, color, label, onClick, danger, disabled }: {
  icon: string;
  color: string;
  label: string;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2 text-left transition active:bg-ink/5 disabled:opacity-40"
    >
      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] text-[15px] text-white" style={{ background: color }} aria-hidden>{icon}</span>
      <span className={`flex-1 text-[15px] ${danger ? 'text-red-600 dark:text-red-400' : ''}`}>{label}</span>
      <span className="text-lg leading-none text-ink/25" aria-hidden>›</span>
    </button>
  );
}

function Group({ title, foot, children }: { title?: string; foot?: string; children: React.ReactNode }) {
  return (
    <div>
      {title && <h2 className="px-2 pb-1.5 text-[13px] font-medium uppercase tracking-wide text-ink/40">{title}</h2>}
      <section className="card divide-y divide-ink/[0.06] overflow-hidden">{children}</section>
      {foot && <p className="px-2 pt-1.5 text-xs leading-relaxed text-ink/45">{foot}</p>}
    </div>
  );
}

export function MeScreen({ toast, openSync }: { toast: (m: string) => void; openSync: () => void }) {
  const counts = useLiveQuery(async () => ({ records: await db.records.count(), photos: await db.photos.count(), healthDays: await db.healthDays.count() }), []);
  const persisted = useLiveQuery(async () => (navigator.storage?.persisted ? navigator.storage.persisted() : false), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const healthFileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [healthPending, setHealthPending] = useState<{ file: HealthImportFile; preview: HealthImportPreview; sourceFormat: 'json' | 'lines' } | null>(null);

  const doHealthPick = async (f?: File) => {
    if (!f) return;
    setMsg(undefined);
    setBusy(true);
    try {
      const text = await readBlobText(f);
      const v = parseHealthImportText(text);
      if (!v.ok || !v.file) {
        setMsg(`无法导入健康数据：\n${v.errors.slice(0, 5).join('\n')}`);
        return;
      }
      const preview = await previewHealthImport(v.file.days);
      setHealthPending({ file: v.file, preview, sourceFormat: v.sourceFormat ?? 'json' });
    } catch (e) {
      setMsg(`导入健康数据失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
      if (healthFileRef.current) healthFileRef.current.value = '';
    }
  };

  const doHealthConfirm = async () => {
    if (!healthPending) return;
    setBusy(true);
    try {
      const r = await importHealthDays(healthPending.file.days);
      setHealthPending(null);
      toast(`已导入健康数据：写入 ${r.written} 天`);
    } catch (e) {
      setMsg(`导入健康数据失败：${(e as Error).message}`);
      setHealthPending(null);
    } finally {
      setBusy(false);
    }
  };

  const doExport = async () => {
    setBusy(true);
    try {
      const b = await exportBackup();
      const r = await saveTextFile(backupFileName(), JSON.stringify(b, null, 1));
      // v0.4.4 修复：用户在分享面板取消时不算「已导出」，不写上次导出时间（旧实现取消也会写，会误导以为备过份了）
      if (r !== 'cancelled') await db.meta.put({ key: 'lastBackupAt', value: b.exportedAt });
      toast(r === 'cancelled' ? '已取消' : `已导出 ${b.counts.records} 条记录、${b.counts.photos} 张照片`);
    } catch (e) {
      toast(`导出失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const doImport = async (f?: File) => {
    if (!f) return;
    setMsg(undefined);
    setBusy(true);
    try {
      const text = await readBlobText(f);
      const v = await validateBackup(text);
      if (!v.ok) {
        setMsg(`无法恢复：\n${v.errors.slice(0, 5).join('\n')}`);
        return;
      }
      const n = v.backup!.counts;
      const ok = window.confirm(mode === 'replace'
        ? `将清空本机全部记录，并用备份中的 ${n.records} 条记录、${n.photos} 张照片替换。确定吗？`
        : `将把备份中的 ${n.records} 条记录合并到本机（同一条记录以较新的为准）。确定吗？`);
      if (!ok) return;
      const r = await restoreBackup(v.backup, mode);
      const healthSuffix = r.healthDays > 0 ? `，健康数据 ${r.healthDays} 天` : '';
      setMsg(mode === 'replace' ? `已恢复 ${r.added} 条记录、${r.photos} 张照片${healthSuffix}` : `新增 ${r.added} 条，更新 ${r.updated} 条，跳过 ${r.skipped} 条${healthSuffix}`);
    } catch (e) {
      setMsg(`恢复失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const lastBackup = useLiveQuery(() => db.meta.get('lastBackupAt'), []);
  const migration = useLiveQuery(() => db.meta.get(MIGRATION_META_KEY), []);
  const migrationMarker = migration?.value as MigrationMarker | undefined;

  return (
    <div className="space-y-4">
      <section className="glass-card p-4" aria-label="本机状态">
        <p className="text-sm leading-relaxed">
          本机共 {counts?.records ?? 0} 条记录、{counts?.photos ?? 0} 张照片。
          {(counts?.healthDays ?? 0) > 0 && ` 另有 ${counts!.healthDays} 天健康数据（步数 / 体重等）。`}
          {lastBackup?.value ? ` 上次导出：${new Date(String(lastBackup.value)).toLocaleString('zh-CN')}` : ' 还没有导出过备份。'}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-ink/50">
          {persisted ? '已获得持久化存储。' : 'Safari 可能在长期不用时清理网页数据，建议添加到主屏幕并定期导出备份。'}
        </p>
        {migrationMarker && migrationMarker.from !== 'none' && (
          <p className="mt-1 text-xs leading-relaxed text-ink/50">
            已从旧版（食刻）迁移数据：{migrationMarker.counts.records} 条记录、{migrationMarker.counts.photos} 张照片
            {migrationMarker.droppedPhotos > 0 ? `；${migrationMarker.droppedPhotos} 张照片因格式不合规未迁移，已跳过` : ''}。旧版数据仍保留在本机，未删除。
          </p>
        )}
      </section>

      <Group title="连接人生K线图" foot="选择要提供给人生K线图健康维度的记录，在本机生成一个文件，由你自己保存后到人生K线图导入。只包含你勾选的内容，不联网发送，不会变成评分。">
        <SettingRow icon="⇄" color="#5856d6" label="选择记录并生成导出文件" onClick={openSync} />
      </Group>

      <Group title="健康数据" foot="步数、睡眠、训练、体重先由小米运动健康同步到苹果「健康」，再用快捷指令导出成文件，在这里导入。一周导一次即可，重复导入不会重复记，也不会动你手动记的记录。">
        <SettingRow icon="♥" color="#ff2d55" label="导入健康数据" onClick={() => healthFileRef.current?.click()} disabled={busy} />
      </Group>
      <input ref={healthFileRef} type="file" accept=".json,.txt,application/json,text/plain" className="hidden" aria-label="选择健康数据文件" onChange={(e) => doHealthPick(e.target.files?.[0])} />

      <Group title="备份与恢复">
        <SettingRow icon="⬆" color="#007aff" label="导出完整备份（含照片）" onClick={doExport} disabled={busy} />
        <div className="px-3.5 py-3">
          <span className="label">恢复方式</span>
          <div className="flex gap-2">
            <button className={mode === 'merge' ? 'chip-on' : 'chip'} onClick={() => setMode('merge')}>合并到本机</button>
            <button className={mode === 'replace' ? 'chip-on' : 'chip'} onClick={() => setMode('replace')}>清空后恢复</button>
          </div>
        </div>
        <SettingRow icon="⬇" color="#34c759" label="从备份文件恢复" onClick={() => fileRef.current?.click()} disabled={busy} />
      </Group>
      <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="选择备份文件" onChange={(e) => doImport(e.target.files?.[0])} />
      {msg && <p className="whitespace-pre-wrap rounded-xl bg-ink/5 px-3 py-2 text-sm" role="status">{msg}</p>}

      <Disclaimer />

      <Group title="其他" foot="示例数据是虚构的，仅用于体验。">
        <SettingRow icon="✦" color="#ff9500" label="载入示例数据" onClick={async () => { const n = await loadSampleData(); toast(`已载入 ${n} 条虚构示例记录`); }} />
        <SettingRow icon="⚠" color="#ff3b30" label="清空全部数据" danger onClick={async () => {
          if (window.confirm('将删除本机全部生息记录和照片，且无法撤销。建议先导出备份。确定删除吗？')) { await clearAll(); toast('已清空'); }
        }} />
      </Group>
      <p className="px-2 text-center text-xs text-ink/40">生息 v{APP_VERSION} · LIFEOS 项目04</p>

      {healthPending && (
        <Sheet title="导入健康数据" onClose={() => setHealthPending(null)}>
          <div data-testid="health-import-preview">
            <p className="text-sm leading-relaxed">
              文件共 <b>{healthPending.preview.days}</b> 天（{healthPending.preview.from} ~ {healthPending.preview.to}），
              将新增 <b>{healthPending.preview.added}</b> 天、更新 <b>{healthPending.preview.updated}</b> 天。
            </p>
            <p className="mt-1 text-xs text-ink/50">文件格式：{healthPending.sourceFormat === 'lines' ? '文本格式' : 'JSON 格式'}</p>
            <ul className="mt-3 space-y-1.5 text-sm text-ink/70">
              <li>步数：{healthPending.preview.counts.steps} 天</li>
              <li>睡眠：{healthPending.preview.counts.sleep} 天</li>
              <li>体能训练：{healthPending.preview.counts.workouts} 条</li>
              <li>体重：{healthPending.preview.counts.weight} 天</li>
              <li>静息心率：{healthPending.preview.counts.restingHeartRate} 天</li>
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-ink/50">按日期合并：文件里有的字段才覆盖，手动记录的饮食 / 睡眠 / 运动 / 心理状态不会被改动。重复导入同一文件不会重复记。</p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-ghost flex-1" onClick={() => setHealthPending(null)} disabled={busy}>取消</button>
              <button type="button" className="btn-primary flex-1" onClick={() => void doHealthConfirm()} disabled={busy}>确认导入</button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}
