# 生息 → 人生K线图 数据接口（LIFEOS 交换文件）

- 生息版本：v0.2.0（2026-11-13；原名食刻，本版起改名。来源 ID `lifeos.shike` 本版**不切换**，等负责人登记 `lifeos.shengxi` 别名后另行小版本切换）
- 来源 ID：`lifeos.shike`
- 遵循：《LIFEOS 数据交换协议 草案 v0.1.2》 `/workspace/lifeos/program/03-LIFEOS数据交换协议-草案v0.1.2.md`，Schema `03-lifeos-exchange-v0.1.2.schema.json`
- **状态：协议仍是草案，尚未经 camellia 批准**（也未经 ChatGPT 审核）。来源 ID、字段与候选指标在协议冻结时都可能调整；生息会随协议更新。

## 1. 一句话

生息只在你点击「生成导出文件 → 保存 / 分享文件」时，在本机生成一个 JSON 文件；你自己把它交给人生K线图导入。生息**没有任何网络同步**，不调用任何服务器。

## 2. 硬性规则（生息一侧）

| 规则 | 实现 |
|---|---|
| 只导出用户选择的记录 | 导出页按 日期范围 + 类型 + 逐条勾选；`consent.layers / dateFrom / dateTo` 写进文件 |
| 只用文件传输 | `consent.transport = "file"`；源码无 fetch / XHR / WebSocket / sendBeacon / EventSource（自动化测试 `tests/unit/no-network.test.ts`） |
| 全部敏感 | 每条记录 `sensitivity = "sensitive"`（协议 Schema 强制） |
| 不评分 | `scoringPolicy = "facts-never-produce-scores"`；文件里没有 rating / score / 六维 / 整体状态 |
| 感受不伪装成指标 | 身体状态自评放在 **feeling 层**（`aspect + scale "1-5" + value`），**没有 `rating` 字段**；睡眠 / 运动的文字感受不导出 |
| 不含照片 | 交换文件里没有照片、照片 ID、也没有“有照片”标记；照片只在生息自己的完整备份里 |
| 不补数据 | 没有时长的睡眠 / 运动不导出（在预览中列出原因），不写 0 |
| 不提供 logicalDate | 由人生K线图用 `occurredAt + tz + 本机日界` 自己算；`attributes.localDate` 只作展示参考 |
| 保留原始数据 | 入睡 / 起床的本地时间、时长来源、运动类型、餐次、食物等放在 `data.attributes` |
| 默认不带文字 | 「同时导出饮食备注和身体感受文字」默认关闭 |

## 3. 文件结构

文件名：`lifeos-exchange_lifeos.shike_<导出日期>_<exportId前8位>.json`

```json
{
  "container": "plain",
  "manifest": {
    "format": "lifeos-exchange",
    "protocolVersion": "0.1.2",
    "sourceApp": "lifeos.shike",
    "appVersion": "0.1.0",
    "exportId": "42daee39-c8e1-4e33-acf9-c67412a5f479",
    "exportedAt": "2026-11-10T18:13:35Z",
    "exportDeviceId": "d7263a98-f1c3-4a4f-aeb8-56646fe8efbd",
    "timezone": "Asia/Shanghai",
    "synthetic": true,
    "scoringPolicy": "facts-never-produce-scores",
    "consent": { "grantedBy": "user", "grantedAt": "2026-11-10T18:13:35Z", "transport": "file",
                 "layers": ["fact"], "dateFrom": "2030-01-01", "dateTo": "2030-01-10" },
    "counts": { "records": 4, "writes": 3, "voids": 1 },
    "checksum": { "alg": "SHA-256", "canonicalization": "RFC8785-JCS", "value": "d92a7d20…" }
  },
  "records": [ … ]
}
```

- `synthetic`：所选记录**全部**来自「载入示例数据」时为 `true`，否则为 `false`。
- `exportDeviceId` / `sourceDeviceId`：生息首次导出时在本机生成的安装 ID（保存在 IndexedDB `meta.deviceId`）。
- `consent.layers`：选了睡眠 / 运动 / 饮食 → 含 `fact`；选了身体状态 → 含 `feeling`。
- `checksum.value = SHA-256(JCS(records))`；每条 `contentHash = SHA-256(JCS(记录去掉 contentHash、sourceRevision、sourceUpdatedAt、sourceDeviceId、ext))`，与协议参考实现 `exlib.mjs` 逐字节一致（有测试）。

## 4. 本地记录 → 交换记录 映射

| 生息记录 | layer | sourceRecordType | data | occurredAt | 备注 |
|---|---|---|---|---|---|
| 睡眠（有时长） | fact | sleepLog | `metricKey: "sleepMinutes"`（**V1 正式指标**），`unit: "min"`，整数 0–1440 | 起床时刻（UTC）；`periodStart` = 入睡时刻 | 只有手填时长、没有起床时间：occurredAt = 当天 12:00（本地），记录级 `timePrecision: "date"`（X14：occurredAt 必须是当地 12:00:00） |
| 运动（有时长） | fact | exerciseLog | `metricKey: "x-exercise-minutes"`（**候选指标**，人生K线图 V1 只进台账） | 填了结束时间 → 该时刻，`periodStart` = 结束 − 时长；没填 → 当天当地 12:00 + 记录级 `timePrecision: "date"` | `attributes.exerciseType` |
| 饮食 | fact | mealLog | `metricKey: "x-meal-logged"`，`value: 1`，`unit: "count"`（候选） | 饮食时间；没填 → 当天当地 12:00 + 记录级 `timePrecision: "date"` | `attributes.slot`（breakfast/lunch/dinner/snack）、`attributes.foods`（按、，, ; 拆分）；备注 → `note`（≤200 字，需勾选“导出文字”） |
| 身体状态 | feeling | bodyState | 每个填写了的自评一条：`身体舒适程度 → aspect "bodyState"`、`精力 → "energy"`、`疲劳感 → "fatigue"`；`scale "1-5"`，`value` 为原始自评 | 当天当地 12:00，`timePrecision: "date"` | `sourceRecordId = <记录ID>:<aspect>`；身体感受 + 每日备注合并到第一条的 `text`（≤500 字，需勾选“导出文字”） |

不会导出（预览里会列出原因）：没有时长的睡眠 / 运动、只有文字没有 1–5 自评的身体状态、睡眠感受标签与文字、运动感受文字、所有照片。

时区：`occurredAt` 由记录保存时的 IANA 时区（`tz`）把本地墙钟时间换算成 UTC；`tz` 原样写入每条记录。

### 示例记录（虚构数据，摘自 `docs/samples/`）

```json
{"sourceApp":"lifeos.shike","sourceDeviceId":"d7263a98-…","sourceRecordId":"bc88a95d-3131-46f2-83be-17ac644fe05b",
 "sourceRecordType":"sleepLog","sourceUpdatedAt":"2026-11-10T18:13:35.888Z","op":"write",
 "occurredAt":"2030-01-09T23:00:00Z","tz":"Asia/Shanghai","layer":"fact","dimensionHint":"health","sensitivity":"sensitive",
 "data":{"metricKey":"sleepMinutes","value":470,"unit":"min","periodStart":"2030-01-09T15:10:00Z",
         "attributes":{"durationSource":"computed","wakeAtLocal":"2030-01-10T07:00","bedAtLocal":"2030-01-09T23:10","crossesMidnight":true,"localDate":"2030-01-10"}},
 "contentHash":"f77c0a69…"}
```

```json
{"sourceRecordId":"f8d68af2-dd24-46db-88bd-45da8e45214f","sourceRecordType":"mealLog","op":"write",
 "occurredAt":"2029-12-31T23:40:00Z","tz":"Asia/Shanghai","layer":"fact","dimensionHint":"health","sensitivity":"sensitive",
 "data":{"metricKey":"x-meal-logged","value":1,"unit":"count","attributes":{"slot":"breakfast","localDate":"2030-01-01","foods":["燕麦粥"]}}, "…":"…"}
```

```json
{"sourceRecordId":"9e8b7133-e4ed-4fce-b1d0-e4e18f6cd51d:energy","sourceRecordType":"bodyState","op":"write",
 "occurredAt":"2030-01-10T04:00:00Z","tz":"Asia/Shanghai","layer":"feeling","dimensionHint":"health","sensitivity":"sensitive",
 "data":{"aspect":"energy","scale":"1-5","value":1}, "…":"…"}
```

## 5. 修改与撤回

- 去重键（人生K线图一侧）=`(sourceApp, sourceRecordId)`。生息的 `sourceRecordId` 是本地 UUID（身体状态加 `:aspect` 后缀），永不复用。
- 修订：生息用 `sourceUpdatedAt`（记录最后修改的 UTC 时刻），不提供 `sourceRevision`。内容不变 → contentHash 不变（重复导入幂等）。
- 撤回（`op: "void"`，不带 data，带 `reason`）：生息在本机记录每次保存了哪些交换记录（IndexedDB `syncLog.refs`）。下次导出时，**之前导出过、现在已删除**（或修改后该项不再存在，例如删掉了精力自评）的记录会生成 void。**只是没勾选的记录不会被撤回**。撤回只发一次。
- 「已导出过」标记：导出页在曾经导出过的记录旁显示。

## 6. 与人生K线图冻结规范（V0.3.3）的关系

- 只有 `sleepMinutes` 属于 V0.3.3 冻结的 V1 指标字典；人生K线图按协议第 6 节映射成 lifeos-export-v1 的 fact（`timeContext.capturedAt = occurredAt`）。
- `x-exercise-minutes`、`x-meal-logged` 与 feeling 层在人生K线图 V1 只进导入台账，待审核。
- 生息不修改人生K线图的任何规范、Schema 或数据。

## 7. 校验

- 单元测试 `tests/unit/lifeos.test.ts`：用协议 Schema（Ajv 2020-12 strict，与官方 validate.mjs 同配置）+ 官方语义层 `exlib.mjs`（X1–X12）校验生成的文件。
- `scripts/validate-with-lifeos-tooling.sh`：把 `docs/samples/` 放进临时镜像目录，原样运行 `program/exchange/tooling/validate.mjs`（不修改 program 目录）。结果见 `docs/TEST_REPORT.md`。
- 样本：`docs/samples/sample-a-all-types.json`、`sample-b-sleep-body-with-text.json`、`sample-c-exercise-with-void.json`（全部虚构，`synthetic: true`）。重新生成：`npx vite-node scripts/gen-samples.ts`。

## 8. 生息完整备份（不是交换文件）

`shengxi-backup` 格式只用于生息自己的备份与恢复；旧版 `shike-backup` 备份仍可导入（双认）：`formatVersion "1"`、`schemaVersion "1.0"`、`counts`、`checksum = SHA-256(规范化 JSON {records, photos})`，照片以 base64 保存。它**不应**交给人生K线图。
