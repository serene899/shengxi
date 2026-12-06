import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { buildBody, buildSleep, saveMeal, saveRecord } from '../../src/lib/records';
import { exportBackup, payloadChecksum, restoreBackup, validateBackup } from '../../src/lib/backup';
import { checkPhotoBytes, sniffPhotoMime } from '../../src/lib/photo';
import { APP_VERSION } from '../../src/lib/types';
import { blobBytes, fakePhoto } from './helpers';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

async function seed() {
  const m = await saveMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '虚构盖饭' }, fakePhoto(7));
  await saveRecord(buildSleep({ date: '2026-03-02', bedTime: '23:10', wakeTime: '06:50' }));
  await saveRecord(buildBody({ date: '2026-03-02', energy: 4 }));
  return m;
}

const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

describe('v0.2.0 改名兼容：备份双认', () => {
  it('旧格式备份（shike-backup / app=shike）在新版恢复成功且数据一致', async () => {
    const m = await seed();
    const before = await db.records.toArray();
    const legacy = clone(await exportBackup()) as unknown as Record<string, unknown>;
    // 换回旧版（食刻 v0.1.1）的信封标识；checksum 只覆盖 records+photos，换标识后仍然有效
    legacy.format = 'shike-backup';
    legacy.app = 'shike';
    legacy.appVersion = '0.1.1';
    expect((await validateBackup(legacy)).ok).toBe(true);
    await db.records.clear();
    await db.photos.clear();
    const rep = await restoreBackup(legacy, 'replace');
    expect(rep).toMatchObject({ added: 3, photos: 1 });
    const after = await db.records.toArray();
    expect(after.sort((a, b) => a.id.localeCompare(b.id))).toEqual(before.sort((a, b) => a.id.localeCompare(b.id)));
    const p = await db.photos.get(m.photoId!);
    expect(await blobBytes(p!.blob)).toEqual(fakePhoto(7).bytes);
  });

  it('新格式备份信封标识为 shengxi，往返后校验和不变', async () => {
    await seed();
    const b = await exportBackup();
    expect(b).toMatchObject({ format: 'shengxi-backup', app: 'shengxi', appVersion: APP_VERSION });
    const json = JSON.stringify(b);
    await db.records.clear();
    await db.photos.clear();
    await restoreBackup(json, 'replace');
    const again = await exportBackup();
    expect(again.checksum).toBe(b.checksum);
    expect(await db.records.count()).toBe(3);
  });

  it('未知 app 标识的备份被拒绝', async () => {
    await seed();
    const b = clone(await exportBackup()) as unknown as Record<string, unknown>;
    b.app = 'someone-else';
    expect((await validateBackup(b)).ok).toBe(false);
  });
});

describe('v0.2.0 高危修复：照片安全校验', () => {
  it('svg 伪装照片的备份被拒，且本机数据零改动', async () => {
    const m = await seed();
    const b = clone(await exportBackup());
    b.photos[0].mime = 'image/svg+xml';
    b.photos[0].dataBase64 = toB64(svgBytes);
    b.checksum = await payloadChecksum(b.records, b.photos); // 攻击者可重算校验和，必须靠内容校验挡住
    const v = await validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('照片');
    await expect(restoreBackup(b, 'replace')).rejects.toThrow();
    expect(await db.records.count()).toBe(3);
    const p = await db.photos.get(m.photoId!);
    expect(p?.mime).toBe('image/jpeg');
    expect(await blobBytes(p!.blob)).toEqual(fakePhoto(7).bytes);
  });

  it('mime 与文件头魔数不符的备份被拒', async () => {
    await seed();
    const b = clone(await exportBackup());
    b.photos[0].mime = 'image/png'; // 实际字节是 jpeg
    b.checksum = await payloadChecksum(b.records, b.photos);
    const v = await validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('照片');
  });

  it('魔数识别：jpeg/png/webp/gif 可识别，svg 与随机字节不可', () => {
    expect(sniffPhotoMime(fakePhoto(1).bytes)).toBe('image/jpeg');
    expect(sniffPhotoMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe('image/png');
    const webp = new Uint8Array(16); webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    expect(sniffPhotoMime(webp)).toBe('image/webp');
    expect(sniffPhotoMime(new TextEncoder().encode('GIF89a......'))).toBe('image/gif');
    expect(sniffPhotoMime(svgBytes)).toBeNull();
    expect(checkPhotoBytes('image/svg+xml', svgBytes).ok).toBe(false);
    expect(checkPhotoBytes('image/jpeg', fakePhoto(1).bytes).ok).toBe(true);
    expect(checkPhotoBytes('image/png', fakePhoto(1).bytes).ok).toBe(false);
  });
});
