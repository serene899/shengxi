/**
 * 照片安全校验（v0.2.0 高危修复）：备份导入、数据库迁移、本地保存三个入口共用。
 *
 * 背景：旧版备份导入只校验照片 mime 以 `image/` 开头，攻击者可把脚本文件
 * 伪装成 `image/svg+xml`「照片」混入备份；用户在新标签页打开该「照片」时，
 * 脚本会在 App 域名下执行并读走本机健康记录。
 *
 * 规则：mime 白名单仅 image/jpeg、image/png、image/webp、image/gif，
 * 且文件头魔数必须与 mime 一致；其余一律拒绝（包括 image/svg+xml）。
 */

export const PHOTO_MIME_WHITELIST = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export type PhotoMime = (typeof PHOTO_MIME_WHITELIST)[number];

export function isPhotoMime(mime: unknown): mime is PhotoMime {
  return typeof mime === 'string' && (PHOTO_MIME_WHITELIST as readonly string[]).includes(mime);
}

/** 按文件头魔数识别真实图片类型；识别不出返回 null。 */
export function sniffPhotoMime(bytes: Uint8Array): PhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  ) return 'image/webp';
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 && // GIF8
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61 // 7a / 9a
  ) return 'image/gif';
  return null;
}

export interface PhotoCheck {
  ok: boolean;
  /** 失败原因（给用户看的中文说明） */
  error?: string;
}

/** 校验声明 mime 与字节魔数：两者都必须在白名单内且彼此一致。 */
export function checkPhotoBytes(mime: unknown, bytes: Uint8Array): PhotoCheck {
  if (!isPhotoMime(mime)) {
    return { ok: false, error: `照片类型不受支持（${typeof mime === 'string' && mime ? mime : '未知类型'}），只接受 JPG、PNG、WebP、GIF 图片` };
  }
  const sniffed = sniffPhotoMime(bytes);
  if (!sniffed) return { ok: false, error: '照片数据不是可识别的图片（文件头校验失败）' };
  if (sniffed !== mime) return { ok: false, error: `照片类型与实际内容不一致（声明 ${mime}，实际 ${sniffed}）` };
  return { ok: true };
}

/** 校验一个 Blob 形式照片（只读文件头，不整表读入内存的顾虑可忽略：仅取前 32 字节）。 */
export async function checkPhotoBlob(mime: unknown, blob: Blob): Promise<PhotoCheck> {
  const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  return checkPhotoBytes(mime, head);
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 只解码 base64 的前若干字节（文件头校验用），避免整张照片解码。输入需已通过字符集校验。 */
export function base64HeaderBytes(b64: string, want = 16): Uint8Array {
  const clean = b64.replace(/=+$/, '');
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B64_ALPHABET.indexOf(ch);
    if (v < 0) break;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
      if (out.length >= want) break;
    }
  }
  return new Uint8Array(out);
}

/** 校验备份中 base64 形式照片的声明 mime 与文件头。 */
export function checkPhotoBase64(mime: unknown, dataBase64: string): PhotoCheck {
  return checkPhotoBytes(mime, base64HeaderBytes(dataBase64));
}
