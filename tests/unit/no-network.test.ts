/**
 * 网络审计：生息的源代码不得向任何服务器 / 第三方发送数据。
 * 人生K线图「同步」页只生成文件，由用户手动保存（transport = file）。
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());
function files(dir: string, exts: RegExp): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...files(p, exts));
    else if (exts.test(f)) out.push(p);
  }
  return out;
}

const FORBIDDEN: [string, RegExp][] = [
  ['fetch', /\bfetch\s*\(/],
  ['XMLHttpRequest', /XMLHttpRequest/],
  ['WebSocket', /WebSocket/],
  ['sendBeacon', /sendBeacon/],
  ['EventSource', /EventSource/],
  ['RTCPeerConnection', /RTCPeerConnection/],
  ['axios', /axios/],
  ['外部 URL', /(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i],
  ['动态脚本', /createElement\(\s*['"]script['"]\s*\)/],
];

describe('网络审计（无外发请求）', () => {
  const src = files(join(root, 'src'), /\.(ts|tsx|css)$/);
  it('src 下所有源文件都不包含网络请求 API 或外部地址', () => {
    expect(src.length).toBeGreaterThan(10);
    const hits: string[] = [];
    for (const f of src) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        for (const [name, re] of FORBIDDEN) if (re.test(line)) hits.push(`${f.replace(root + '/', '')}:${i + 1} [${name}] ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('index.html 与 manifest 不引用外部资源', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).not.toMatch(/(src|href)=["']https?:/i);
    const cfg = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    expect(cfg).not.toMatch(/https?:\/\//);
    expect(cfg).not.toContain('runtimeCaching'); // Service Worker 只预缓存本站静态资源
  });

  it('构建产物（如已构建）：应用代码无网络 API；Service Worker 只缓存同源资源', () => {
    const dist = join(root, 'dist');
    if (!existsSync(dist)) return;
    for (const f of files(join(dist, 'assets'), /\.js$/)) {
      const t = readFileSync(f, 'utf8');
      for (const re of [/\bfetch\(/, /XMLHttpRequest/, /new WebSocket/, /sendBeacon/, /new EventSource/]) expect(t, `${f} ${re}`).not.toMatch(re);
    }
    const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
    // 预缓存清单中的 url 都是相对路径（同源）
    const urls = [...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(3);
    for (const u of urls) expect(u).not.toMatch(/^(https?:)?\/\//);
  });
});
