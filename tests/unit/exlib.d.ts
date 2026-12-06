declare module '*exlib.mjs' {
  export function jcs(v: unknown): string;
  export function sha(v: unknown): string;
  export function contentHash(r: unknown): string;
  export function semantic(doc: unknown): string[];
}
