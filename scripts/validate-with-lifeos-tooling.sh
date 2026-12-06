#!/usr/bin/env bash
# 用 LIFEOS 项目组的官方校验器（program/exchange/tooling/validate.mjs，原样、不修改）
# 校验生息生成的交换文件样本（docs/samples/）。validate.mjs 现已支持文件参数。
# 不会写入 /workspace/lifeos/program 下的任何文件。
set -euo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"
PROG="${LIFEOS_PROGRAM:-/workspace/lifeos/program}"
cd "$PROG/exchange/tooling"
exec node validate.mjs "$APP"/docs/samples/*.json
