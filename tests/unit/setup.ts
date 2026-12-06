import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach } from 'vitest';
import { switchDatabase, db } from '../../src/lib/db';

// jsdom 的 Blob 不支持 arrayBuffer()/结构化克隆；改用 Node 原生实现
(globalThis as unknown as { Blob: unknown }).Blob = NodeBlob;
if (!globalThis.crypto?.subtle) (globalThis as unknown as { crypto: unknown }).crypto = webcrypto;

let n = 0;
beforeEach(() => {
  switchDatabase(`shengxi-test-${process.pid}-${++n}`);
});
afterEach(async () => {
  db.close();
  await db.delete();
});
