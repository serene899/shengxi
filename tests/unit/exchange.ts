// 测试辅助：用协议 v0.1 的 Schema（Ajv 2020-12 strict，与 program/exchange/tooling/validate.mjs 同配置）+ 语义层校验
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import schema from '../fixtures/lifeos-exchange-v0.1.2/03-lifeos-exchange-v0.1.2.schema.json';
import { semantic } from '../fixtures/lifeos-exchange-v0.1.2/exlib.mjs';

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
export const validateSchema = ajv.compile(schema);

export function check(doc: unknown): { schemaOk: boolean; schemaErrors: string[]; semanticErrors: string[] } {
  const ok = validateSchema(doc) as boolean;
  const schemaErrors = ok ? [] : (validateSchema.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
  return { schemaOk: ok, schemaErrors, semanticErrors: ok ? semantic(JSON.parse(JSON.stringify(doc))) : [] };
}
