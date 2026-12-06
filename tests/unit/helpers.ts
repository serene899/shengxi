import { Blob as NodeBlob } from 'node:buffer';
/**
 * 虚构的小“照片”字节（不是任何真实图片，但带合法的 JPEG 文件头 FF D8 FF，
 * 以便通过 v0.2.0 起的照片魔数校验）。
 */
export function fakePhoto(seed = 1) {
  const bytes = new Uint8Array(256).map((_, i) => (i * 31 + seed) % 256);
  bytes[0] = 0xff; bytes[1] = 0xd8; bytes[2] = 0xff; bytes[3] = 0xe0;
  return { blob: new NodeBlob([bytes], { type: 'image/jpeg' }) as unknown as Blob, mime: 'image/jpeg', width: 16, height: 16, bytes };
}
/** 虚构的 PNG 文件头字节（魔数与 mime 一致的对照样本） */
export function fakePngPhoto() {
  const bytes = new Uint8Array(256).map((_, i) => (i * 17 + 3) % 256);
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  head.forEach((b, i) => { bytes[i] = b; });
  return { blob: new NodeBlob([bytes], { type: 'image/png' }) as unknown as Blob, mime: 'image/png', width: 16, height: 16, bytes };
}
export async function blobBytes(b: Blob) {
  return new Uint8Array(await b.arrayBuffer());
}
