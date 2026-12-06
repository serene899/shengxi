> 注记（2026-11-13）：本报告为食刻 v0.1.1 的历史测试报告，原文保留。自 v0.2.0 起本项目改名为「生息」（内部标识 shengxi），见 deliverables/04-shengxi-v0.2.0 现状报告。

# 食刻 v0.1.1 测试报告

- 运行时间：2026-11-11 17:51（Asia/Shanghai，UTC+8），本机 Debian · Node v24.22.1 · Vitest 2.1.9 + fake-indexeddb 6 + jsdom · Playwright（系统 Chrome，iPhone 13 视口宽 390）
- 全部测试数据为**虚构**，没有使用任何真实健康数据，也没有把健康数据发给在线 AI。
- 本机预览（仅回环，不对外）：http://127.0.0.1:4304 。开发服务器端口仍为 5304。没有公开测试网址，未开任何隧道。
- Playwright 结果是电脑上用系统 Chrome 模拟 iPhone 13 视口 / 触控 / UA，**不是 iPhone 真机，也不是 Safari/WebKit**。本机缺少 WebKit 运行库。

## 汇总

| 范围 | 文件 | 通过 / 总数 |
|---|---|---|
| 饮食记录 | tests/unit/diet.test.ts | 7 / 7 |
| 睡眠记录 | tests/unit/sleep.test.ts | 12 / 12 |
| 运动记录 + 身体状态 | tests/unit/exercise.test.ts | 9 / 9 |
| 历史查询 / 筛选 / 趋势 | tests/unit/history.test.ts | 7 / 7 |
| 导入导出（完整备份） | tests/unit/backup.test.ts | 7 / 7 |
| LIFEOS 交换文件（协议草案 v0.1.2） | tests/unit/lifeos.test.ts | 16 / 16 |
| 界面冒烟 + 增删改持久化（jsdom） | tests/unit/ui.test.tsx | 9 / 9（原 5 项 + 新增 4 项） |
| 网络审计（无外发请求） | tests/unit/no-network.test.ts | 3 / 3 |
| **单元 / 组件合计** | 8 个文件 | **70 / 70** |
| iPhone 13 视口端到端（Chrome 模拟，非真机、非 WebKit） | tests/e2e/smoke.spec.ts | **8 / 8**（原 6 项 + 新增 2 项） |

## ① 本次完成内容

在 v0.1.0 代码上补界面与交互缺口，版本升为 v0.1.1。没有推倒重来，也没有改交换协议逻辑。

- 写了中文《本地运行说明》（docs/LOCAL_RUN.md），并在 README、iPhone 使用说明里引用。预览仍只绑 127.0.0.1:4304，开发仍只绑 127.0.0.1:5304。
- 补齐可用交互：历史「按类型筛选」列表现在可以删除；按日期查看时可以从分区「添加」记到当天；不是今天时可点「今天」回到当天；编辑并改日期后，视图会跟到保存后的日期。
- 390 宽界面打磨：列表不再出现「睡眠 睡眠」这类重复标题；删除按钮对比度提高、点击区域不小于 44px；月历圆点缩小以免挤出格子；餐次等按钮从包裹型 `<label>` 中取出，避免第一个按钮的无障碍名称被污染；长表单的保存栏在底部固定，表单层会跟随 iOS 可视视口，减轻键盘挡住保存按钮的问题；照片按钮允许换行。
- 饮食、睡眠、运动均支持添加、编辑、删除，数据在 IndexedDB，刷新或卸载重挂后还在。身体状态原有能力保留。
- 维持 PWA：manifest、apple-touch-icon、standalone、安全区、Service Worker。餐食照片仍是可选的本机压缩，未作为本次重点，jsdom 里仍未测压缩效果。
- 协议导出（Sync / lifeos.ts）保持可用，仅因应用版本号变为 0.1.1，交换文件信封里的 `appVersion` 跟着变；协议版本仍是草案 v0.1.2。

## ② 修改了哪些文件

- 版本：`package.json`、`src/lib/types.ts`（`APP_VERSION`）
- 界面：`src/App.tsx`、`src/screens/Today.tsx`、`src/screens/History.tsx`、`src/components/RecordCard.tsx`、`src/components/forms.tsx`、`src/components/ui.tsx`
- 测试：`tests/unit/ui.test.tsx`、`tests/unit/lifeos.test.ts`（断言改为使用 `APP_VERSION`）、`tests/e2e/smoke.spec.ts`
- 文档：新增 `docs/LOCAL_RUN.md`；更新 `README.md`、`docs/IPHONE_GUIDE.md`、`docs/TEST_REPORT.md`；更新/新增 `docs/screenshots/`（含 12-crud-after-reload、13-viewport-390）
- 未改：`src/lib/lifeos.ts` 的协议映射逻辑、其他 LIFEOS 项目目录、`program/`

## ③ 当前版本号

**v0.1.1**（上一版 v0.1.0 标签 `04-v0.1.0` 仍指向 `4803c75`，保持不动）

## ④ 测试了什么

- Vitest：原有饮食 / 睡眠 / 运动 / 身体状态 / 历史 / 备份 / 交换文件 / 无外发请求测试，加上界面层饮食、睡眠、运动的添加→编辑→卸载重挂→删除→再重挂，以及历史筛选列表删除。
- Playwright（系统 Chrome 模拟 iPhone 13 视口，宽 390）：原有 6 项冒烟，加上饮食/睡眠/运动增删改并 `page.reload()` 后断言，以及记录 / 历史 / 趋势 / 我的 / 饮食表单 / 身体状态表单无横向溢出。
- 本机预览绑定检查：`ss` 与 `curl`。
- 全部使用虚构数据（如「虚构水果拼盘」）。

## ⑤ 测试结果（附实际输出）

Vitest：`npx vitest run --reporter=verbose` → **70 / 70 通过**。

```

 RUN  v2.1.9 /workspace/lifeos/apps/04-shike

 ✓ tests/unit/exercise.test.ts > 运动记录 > 保存类型、时长、日期、感受
 ✓ tests/unit/exercise.test.ts > 运动记录 > 只填类型或只填时长都可以
 ✓ tests/unit/exercise.test.ts > 运动记录 > 时长必须是 1~1440 的整数分钟
 ✓ tests/unit/exercise.test.ts > 运动记录 > 全部为空被拒绝
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 跨过午夜：23:30 入睡、07:15 起床 = 465 分钟，入睡日期为前一天
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 午夜后入睡：00:40 → 07:00 = 380 分钟，同一天
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 白天小睡：13:00 → 13:40 = 40 分钟
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 跨月、跨年
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 按墙钟计算，不受夏令时影响（8 小时就是 480 分钟）
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 入睡与起床时间相同：拒绝，不猜测 0 或 24 小时
 ✓ tests/unit/exercise.test.ts > 运动记录 > 编辑保留 id 与 createdAt，更新 updatedAt
 ✓ tests/unit/exercise.test.ts > 身体状态记录（主观感受） > 精力、舒适、疲劳为 1~5，可只填一部分
 ✓ tests/unit/exercise.test.ts > 身体状态记录（主观感受） > 超出 1~5 被拒绝
 ✓ tests/unit/exercise.test.ts > 身体状态记录（主观感受） > 全部为空被拒绝
 ✓ tests/unit/exercise.test.ts > 身体状态记录（主观感受） > 记录中不产生任何诊断 / 评分字段
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 保存后时长自动计算并标记 computed
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 只填一个时间：如实保存该时间，不推算时长
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 没有时间时可手填时长；超出 24 小时或非法被拒绝
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 只记感受也可以；全部为空被拒绝
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 导入校验能发现时长与时间不一致的记录
 ✓ tests/unit/sleep.test.ts > 睡眠记录 > 时长显示
 ✓ tests/unit/diet.test.ts > 饮食记录 > 四种餐次都能保存，字段原样保留
 ✓ tests/unit/diet.test.ts > 饮食记录 > 只填食物名称即可，未填写的字段保持空白（不写默认值）
 ✓ tests/unit/diet.test.ts > 饮食记录 > 完全空白的饮食记录被拒绝
 ✓ tests/unit/diet.test.ts > 饮食记录 > 非法餐次、时间、日期被拒绝
 ✓ tests/unit/diet.test.ts > 饮食记录 > 可选照片以 Blob 存入 IndexedDB，字节不变
 ✓ tests/unit/diet.test.ts > 饮食记录 > 编辑时更换照片会删除旧照片；删除记录会删除照片
 ✓ tests/unit/diet.test.ts > 饮食记录 > 编辑时移除照片
 ✓ tests/unit/backup.test.ts > 导入导出 > 导出包含版本、计数、校验和，照片为 base64
 ✓ tests/unit/history.test.ts > 历史查询 > 按日期范围查询，日期倒序
 ✓ tests/unit/history.test.ts > 历史查询 > 按类型筛选（单类型、多类型、不筛选）
 ✓ tests/unit/history.test.ts > 历史查询 > 查看每日记录：睡眠 → 饮食（按时间）→ 运动 → 身体状态
 ✓ tests/unit/history.test.ts > 历史查询 > 按日分组与日历标记
 ✓ tests/unit/history.test.ts > 历史查询 > 趋势：没有数据的日子为 null（不补 0、不插值），同日多条求和
 ✓ tests/unit/history.test.ts > 历史查询 > 30 天趋势长度为 30，范围外数据不计入
 ✓ tests/unit/history.test.ts > 历史查询 > 虚构示例数据中留空的日子确实没有任何记录
 ✓ tests/unit/backup.test.ts > 导入导出 > 往返：导出 → 清空 → 恢复，记录与照片字节完全一致
 ✓ tests/unit/backup.test.ts > 导入导出 > 合并恢复：新增缺失的、较新的覆盖、较旧的跳过；重复导入幂等
 ✓ tests/unit/backup.test.ts > 导入导出 > 校验：被修改的文件（校验和不符）被拒绝
 ✓ tests/unit/backup.test.ts > 导入导出 > 校验：非 JSON、非食刻文件、未来版本、缺失照片、计数不符、坏记录都被拒绝
 ✓ tests/unit/backup.test.ts > 导入导出 > 校验失败时不改动本机任何数据
 ✓ tests/unit/backup.test.ts > 导入导出 > 空数据库也能导出并恢复
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 通过协议 Schema（Ajv strict）与语义层 X1–X12 校验
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 信封：lifeos.shike、协议 0.1.2、文件传输、不评分、虚构标记
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 每条记录都是 sensitive、dimensionHint=health、sourceApp=lifeos.shike，没有 logicalDate
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 睡眠 → sleepMinutes（V1 指标），occurredAt=起床，periodStart=入睡，原始时间在 attributes
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 运动 → x-exercise-minutes（候选指标）；没有结束时间时 occurredAt=当天 12:00 并标 timePrecision=date（记录级字段，X14）
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 饮食 → x-meal-logged，foods 拆分，照片绝不出现（连照片 ID / 标记都没有）
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 身体状态 → feeling 层（原始 1~5 自评），没有 rating 字段
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 默认不导出文字（备注 / 感受描述）
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 用户选择：日期范围、类型、逐条勾选
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > contentHash 与 checksum 和协议参考实现（exlib.mjs）逐字节一致
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 同一记录未修改时 contentHash 稳定（去重幂等）；修改后变化
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 撤回：导出过的记录被删除 → 下次导出 op=void；未勾选的不撤回；撤回只发一次
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 包含真实（非示例）记录时 synthetic=false
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 篡改后本机自检与参考语义层都能发现
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 时区换算：本地墙钟 → UTC
 ✓ tests/unit/lifeos.test.ts > LIFEOS 交换文件（协议草案 v0.1.2） > 协议自带的食刻示例与反例：本测试使用的校验器判断与协议报告一致
 ✓ tests/unit/ui.test.tsx > 界面冒烟（jsdom） > 首页有四个快捷记录入口，空白日显示“没有记录”
 ✓ tests/unit/ui.test.tsx > 界面冒烟（jsdom） > 记录一餐：填食物名称 → 保存 → 出现在当天列表
 ✓ tests/unit/ui.test.tsx > 界面冒烟（jsdom） > 睡眠表单实时显示跨午夜时长
 ✓ tests/unit/no-network.test.ts > 网络审计（无外发请求） > src 下所有源文件都不包含网络请求 API 或外部地址
 ✓ tests/unit/no-network.test.ts > 网络审计（无外发请求） > index.html 与 manifest 不引用外部资源
 ✓ tests/unit/no-network.test.ts > 网络审计（无外发请求） > 构建产物（如已构建）：应用代码无网络 API；Service Worker 只缓存同源资源
 ✓ tests/unit/ui.test.tsx > 界面冒烟（jsdom） > 空白保存给出提示而不是写入空记录
 ✓ tests/unit/ui.test.tsx > 界面冒烟（jsdom） > 身体状态页面标明“主观感受”与非医学指标
 ✓ tests/unit/ui.test.tsx > 饮食 / 睡眠 / 运动：添加、编辑、删除，卸载重挂后仍在（IndexedDB） > 饮食记录可添加、编辑、删除，重挂后数据仍在
 ✓ tests/unit/ui.test.tsx > 饮食 / 睡眠 / 运动：添加、编辑、删除，卸载重挂后仍在（IndexedDB） > 睡眠记录可添加、编辑、删除，重挂后数据仍在
 ✓ tests/unit/ui.test.tsx > 饮食 / 睡眠 / 运动：添加、编辑、删除，卸载重挂后仍在（IndexedDB） > 运动记录可添加、编辑、删除，重挂后数据仍在
 ✓ tests/unit/ui.test.tsx > 饮食 / 睡眠 / 运动：添加、编辑、删除，卸载重挂后仍在（IndexedDB） > 历史「按类型筛选」列表也能删除记录

 Test Files  8 passed (8)
      Tests  70 passed (70)
   Start at  17:51:31
   Duration  1.79s (transform 436ms, setup 416ms, collect 907ms, tests 1.31s, environment 2.91s, prepare 866ms)
```

Playwright：`npx playwright test --reporter=list`（需先 `npm run build`；webServer 为 `node scripts/serve.mjs 4314`，只绑 127.0.0.1）→ **8 / 8 通过**。

```
Running 8 tests using 1 worker

  ✓  1 [iphone13-chrome] › tests/e2e/smoke.spec.ts:15:1 › PWA 基础：manifest、apple-touch-icon、standalone、Service Worker (313ms)
  ✓  2 [iphone13-chrome] › tests/e2e/smoke.spec.ts:28:1 › 记录四类数据并在今天页面看到 (1.7s)
  ✓  3 [iphone13-chrome] › tests/e2e/smoke.spec.ts:65:1 › 示例数据 → 历史（按日期 / 按类型）与趋势 (875ms)
  ✓  4 [iphone13-chrome] › tests/e2e/smoke.spec.ts:83:1 › 备份导出 → 清空 → 恢复 (671ms)
  ✓  5 [iphone13-chrome] › tests/e2e/smoke.spec.ts:102:1 › 人生K线图导出页：生成交换文件（lifeos.shike，敏感，无照片） (643ms)
  ✓  6 [iphone13-chrome] › tests/e2e/smoke.spec.ts:119:1 › 离线：断网后重新打开仍可使用并记录 (600ms)
  ✓  7 [iphone13-chrome] › tests/e2e/smoke.spec.ts:137:1 › 饮食、睡眠、运动：添加、编辑、删除，刷新后数据仍在（虚构数据） (1.8s)
  ✓  8 [iphone13-chrome] › tests/e2e/smoke.spec.ts:206:1 › 宽 390 视口：核心页面无横向溢出（Chrome 模拟，非真机、非 WebKit） (676ms)

  8 passed (8.2s)
```

构建：`npm run build`（shike@0.1.1）成功，Vite 5.4.21，PWA generateSW，预缓存 15 entries。

本机预览绑定（重启后，2026-11-11 17:51 Asia/Shanghai）：

```
$ ss -tlnp | grep 4304
LISTEN 0      511        127.0.0.1:4304       0.0.0.0:*    users:(("MainThread",pid=224474,fd=22))

$ curl -sI http://127.0.0.1:4304
HTTP/1.1 200 OK
Content-Type: text/html
Cache-Control: no-cache
```

监听地址是 `127.0.0.1:4304`，不是 `0.0.0.0`。

## ⑥ 尚未完成内容

- iPhone 真机 Safari 验证（本机没有可访问的公网地址，也没有 WebKit 运行库）。添加到主屏幕、Safari 日期/时间控件、真实键盘遮挡，都还没在真机上核对。
- 餐食照片压缩与拍照流程未在 jsdom 中测试，也未经真机验证；第一版仍是「可选、本机压缩、只存在本机」。
- 加密导出未做。
- 正式托管方案未定，因此没有可在 iPhone 上打开的测试网址。
- 交换协议仍是草案 v0.1.2，正式批准前可能还会调整（本次未改协议映射）。

## ⑦ 已知问题

- Playwright / 截图使用的是系统 Chrome 模拟 iPhone 13，不是真机，也不是 WebKit。iOS Safari 的 `input[type=date|time]` 外观、键盘与 fixed 层行为可能与模拟结果不同。
- 身体状态表单较长，小屏上仍需滚动才能看完所有项；保存栏已改为吸附在表单底部，但真机键盘场景未验证。
- 交换文件里的 `appVersion` 会写成 `0.1.1`。已导出的 v0.1.0 / 协议 0.1.2 文件不必重导（此前验收结论仍然适用）。
- 提示条（Toast）约 2 秒，有时会叠在刚打开的表单或列表上，不阻挡操作，但可能挡住一小块内容。

## ⑧ 是否影响其他项目

不影响。只改了 `apps/04-shike` 与 `deliverables/04-食刻/` 下本项目文档。没有修改其他 App，也没有改 `program/`。提交时只 `git add` 上述目录，不用 `commit -a`。

## ⑨ 下一步建议

- 正式托管方案确定后，再做 iPhone Safari 真机验收（添加到主屏幕、离线、日期时间控件、键盘与保存按钮、安全区）。
- 真机上抽查一次餐食拍照 / 选图与压缩。
- 协议定稿后再核对 Sync 导出，不必因此挡住界面使用。
- 可考虑备份加密、更稳妥的 Safari 持久化提示，但这不是第一阶段阻塞项。
