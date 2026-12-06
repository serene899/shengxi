import { checkPhotoBytes, isPhotoMime, sniffPhotoMime } from './photo';

/** 在本机压缩照片：最长边 1280px，JPEG 质量 0.8。照片不会上传到任何地方。 */
export interface CompressedImage {
  blob: Blob;
  mime: string;
  width: number;
  height: number;
}

export function fitSize(w: number, h: number, max = 1280): { width: number; height: number } {
  if (w <= max && h <= max) return { width: w, height: h };
  const s = max / Math.max(w, h);
  return { width: Math.round(w * s), height: Math.round(h * s) };
}

async function loadImage(file: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; close?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch {
      /* 落到 <img> 方案 */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('无法读取图片'));
      i.src = url;
    });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function compressImage(file: Blob, max = 1280, quality = 0.8): Promise<CompressedImage> {
  // 保存前安全校验（高危修复）：源文件类型必须在白名单内且文件头魔数一致，
  // svg 等可脚本文件在进入解码/存储之前就被拒。
  const declared = file.type || '';
  if (declared && !isPhotoMime(declared)) {
    throw new Error('只支持 JPG、PNG、WebP、GIF 图片，无法保存这种文件');
  }
  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const sniffed = sniffPhotoMime(head);
  if (!sniffed) throw new Error('无法识别这张图片的格式，请换一张');
  if (declared && !checkPhotoBytes(declared, head).ok) {
    throw new Error('图片类型与实际内容不一致，已取消保存');
  }
  const { src, w, h, close } = await loadImage(file);
  const { width, height } = fitSize(w, h, max);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法压缩图片');
  ctx.drawImage(src, 0, 0, width, height);
  close?.();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
  if (!blob) throw new Error('无法压缩图片');
  return { blob, mime: 'image/jpeg', width, height };
}
