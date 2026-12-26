# 阶段 1 计划：Rust 增量账本与六来源用量扫描核心

> **状态**：✅ 已完成（26 项单测 + 3 项 Node/Rust 对拍与账本互通测试全绿，`flash` 子代理 Review 闭环）  
> **参考原版源码**：[scripts/usage-ledger.mjs](../../scripts/usage-ledger.mjs)、[scripts/scan-usage.mjs](../../scripts/scan-usage.mjs)、[scripts/model-pricing.mjs](../../scripts/model-pricing.mjs)、[scripts/scan-usage.test.mjs](../../scripts/scan-usage.test.mjs)  
> **前端数据契约**：[src/renderer/src/tokens.ts](../../src/renderer/src/tokens.ts)

---

## 1. 本阶段目标

在 `src-tauri/` 下建立纯 Rust 核心 crate / 模块（本阶段先不接入 Tauri GUI 依赖，确保在云端 Linux 下快速编译与迭代），完整实现：
1. 与旧版 **Schema v1 100% 兼容**的增量持久化账本（`usage-ledger.json`）；
2. **六个本地来源**的用量解析与并行增量扫描；
3. 编译期内置 [scripts/model-prices.json](../../scripts/model-prices.json)；
4. 迁入全部原有单测 + **Rust vs Node 真实 fixture 输出 JSON 逐字段对拍测试**。

---

## 2. 计划新建的文件清单

```text
src-tauri/
├── Cargo.toml                   # 本阶段先以纯 Rust 核心 + 测试目标搭建（阶段 3 再接入 tauri 依赖）
└── src/
    ├── lib.rs                   # 导出 core 模块
    └── core/
        ├── mod.rs
        ├── types.rs             # TokenCounts, ModelUsage, ProductReport, UsageReport, ModelPrice
        ├── pricing.rs           # include_str!("../../../scripts/model-prices.json")
        ├── time_util.rs         # local_day(ms), local_hour(ms), ISO8601/RFC3339 解析（对齐 JS Date.parse）
        ├── ledger.rs            # Schema v1 读写、原子替换、sync_file_source、sync_sqlite_source
        ├── protobuf.rs          # 轻量手写 varint / bytes / text / timestamp 解码器
        └── usage/
            ├── mod.rs           # run_scan 入口（rayon 并行六来源 + 汇总 + 写账本）
            ├── collect.rs       # collect_files（含 WAL mtime/size 合并，rel key 统一用 "/"）
            ├── claude.rs        # Claude Code JSONL（CLAUDE_PARSER_VERSION = 2）
            ├── codex.rs         # Codex JSONL（CODEX_PARSER_VERSION = 2）
            ├── antigravity.rs   # Antigravity SQLite + Protobuf（ANTIGRAVITY_PARSER_VERSION = 3）
            ├── zcode.rs         # Zcode SQLite（ZCODE_PARSER_VERSION = 2）
            ├── dsh.rs           # DeepSeek Harness 多帧容错 zstd + JSONL（DSH_PARSER_VERSION = 1）
            └── workbuddy.rs     # WorkBuddy JSONL（WORKBUDDY_PARSER_VERSION = 1）
```

> 备注：为方便跨平台与对拍测试，额外提供一个临时或集成测试辅助入口（如 `tests/parity.rs` 或示例 CLI），能直接用相同环境变量与临时目录分别调用 `node scripts/scan-usage.mjs` 和 Rust `run_scan`，校验两份输出 JSON 完全一致。

---

## 3. 核心依赖选型（最小化）

- `serde` + `serde_json`：JSON 序列化/反序列化（全部结构使用 `#[serde(rename_all = "camelCase")]` 对齐前端）
- `rusqlite`（features: `["bundled"]`）：内置 SQLite C 源码，跨平台免依赖系统动态库
- `zstd`：解压 DeepSeek Harness 的 `.jsonl.zstd` 多帧压缩日志
- `chrono`：本地时区 `YYYY-MM-DD`、小时 `0..23` 与时间戳解析
- `rayon`：六来源及多文件解析并行加速
- `tempfile`（仅 `[dev-dependencies]`）：单元测试隔离临时目录

---

## 4. 关键口径与边界对齐清单（严格对齐原版 JS）

### 4.1 账本与路径兼容（`ledger.rs`）
- **路径解析 `resolve_ledger_path`**：
  - `TOKENBOXES_DATA_DIR` 优先 → `<dir>/usage-ledger.json`
  - Windows：`%LOCALAPPDATA%\TokenBoxes\usage-ledger.json`（回退 `<home>\AppData\Local\TokenBoxes\usage-ledger.json`）
  - macOS：`~/Library/Application Support/TokenBoxes/usage-ledger.json`
  - Linux：`${XDG_DATA_HOME:-~/.local/share}/tokenboxes/usage-ledger.json`
- **Schema v1 结构**：`{ schemaVersion: 1, updatedAt, sources }`；文件不存在或损坏 JSON 时自动降级为空账本，不抛崩溃。
- **原子写入（Windows 重点防坑）**：
  - 写入同目录唯一临时文件后替换目标文件；
  - Windows 上若目标文件已存在，`std::fs::rename` 可能失败或遇短时占用，需实现安全覆盖替换（如调用 Windows `ReplaceFileW` / `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` 或带短退避的安全回退），并保证失败时清理 `.tmp`。
- **增量同步语义**：
  - 文件源：`(mtimeMs, size, parserVersion)` 命中直接复用缓存；文件消失后将其 `days` 合并进 `archivedDays` 再删除 `files[key]`；读取/锁异常返回 `None` 保留旧缓存。
  - SQLite 源：对比 `(mtimeMs, size, walMtimeMs, walSize, parserVersion)`；库删除时将 `liveDays` 归档进 `archivedDays`；按天对比消失的历史日期并归档。
  - 保留 `antigravity` 账本上的扩展字段 `modelNames: HashMap<String, String>`（防止反序列化丢失）。

### 4.2 六来源逐一对齐

| 来源 | 目录与环境变量 | Parser 版本 | 关键解析规则 |
| --- | --- | :---: | --- |
| **Claude Code** | `${CLAUDE_CONFIG_DIR:-~/.claude}/projects/**/*.jsonl` | `2` | 过滤 `type == "assistant"` 且存在 `message.usage`；按 `message.id \|\| timestamp` + `sessionId \|\| fileKey` 去重；主链路优先于 `isSidechain == true`，同链路保留总 Token 更大者 |
| **Codex** | `${CODEX_HOME:-~/.codex}/sessions/**/*.jsonl` | `2` | 追踪 `turn_context.payload.model`；解析 `event_msg` + `token_count`；处理 `total_token_usage` 重复跳过、单调递增求差、会话重置回退 `last_token_usage`；`splitInclusiveInput` 拆分 |
| **Antigravity** | `~/.gemini/{antigravity,antigravity-cli,antigravity-ide}/conversations/**/*.db`（含 `-wal` 签名） | `3` | 只读打开 SQLite；先增量扫 `gen_metadata` 表更新 `modelNames`；再扫 `steps.metadata` Protobuf：field 9 用量（`output = max(totalOutput, visible + reasoning)`）、field 8/1 时间戳、field 24 模型名（回退 `modelNames[modelId]` → `model-{id}` → `unknown`）；超 8MB blob 跳过 |
| **Zcode** | `~/.zcode/cli/db/db.sqlite`（单库 + `-wal`） | `2` | 只读 SQLite 查询 `model_usage WHERE status = 'completed' AND started_at < ?`；`splitInclusiveInput` 拆分；读库异常且无历史归档时报错文案对齐 `"Zcode 本地数据库读取失败"` |
| **DeepSeek Harness** | `${DSH_HOME:-~/.dsh}/sessions/**/session.v*.jsonl[.zstd]` | `1` | `choose_dsh_session_files` 每目录只取最高版本号（同版本取更大 size，再优先 `.zstd`）；多帧 zstd 逐帧容错解压（跳过尾部撕裂帧）；解析 `assistant/message`（按 `m:{id}` 去重）和 `compaction/summary`（按 `c:{compactionId}` 去重） |
| **WorkBuddy** | `${WORKBUDDY_CONFIG_DIR}/projects` 或 `~/.workbuddy/projects` + `~/.workbuddy-ai/projects` | `1` | 跳过 `role == "user"`；优先 `providerData.rawUsage`（`cacheRead` / `cacheWrite` 多字段取最大值），回退 `type == "message" && role == "assistant"` 的 `providerData.usage`；`custom-*:` 模型前缀剥离；按 `record.id` 去重保留最大总量 |

### 4.3 输出 JSON 契约（`UsageReport`）
- 顶层：`{ rangeStart, rangeEnd, products, pricing }`
- `products` 顺序固定：`claude`、`codex`、`antigravity`、`zcode`、`dsh`、`workbuddy`
- `TokenCounts`：`freshInput`、`cacheRead`、`cacheWrite`、`output`、`requests`、可选 `hours`（无小时桶时省略字段，不输出 `hours: null`）
- `ProductReport.errorMessage`：无错误时省略字段，不输出 `errorMessage: null`

---

## 5. 测试与验收标准

### 5.1 必须迁入并通过的 Rust 单元测试
对照 [scripts/scan-usage.test.mjs](../../scripts/scan-usage.test.mjs) 全部相关用例：
1. `parseAntigravityUsage` 包含 reasoning tokens 与 `visible + reasoning > totalOutput` 场景
2. `parseCodexLines` 单调递增求差、重复事件跳过、会话重置处理
3. `parseClaudeLines` 流式块去重、sidechain 优先级、全量历史保留
4. `syncFileSource` 未修改文件走缓存、删除文件自动归档不重复计数
5. `syncSqliteSource` 未修改 DB 走缓存、删除 DB 保留归档历史
6. `ledger` 原子写入/读取、损坏文件恢复
7. `splitInclusiveInput` 与 `earliestDayAcross` 边界
8. `loadModelPricing` 校验内置 `250` 个模型定价
9. `addDayModel` 每日汇总与同小时合并
10. `parseDshLines` 助手消息与 compaction 去重
11. `decompressDshLog` 多帧 zstd 拼接与撕裂尾部容错
12. `chooseDshSessionFiles` 每目录选择最高版本会话文件
13. `parseWorkbuddyLines` 消息/函数调用计数与 credit 忽略

### 5.2 端到端 Node vs Rust 对拍测试
- 构造包含全部 6 个来源（JSONL + SQLite + 多帧 zstd + Protobuf）的临时主目录；
- 在相同 `HOME` / `TOKENBOXES_DATA_DIR` 下分别用 Node `scripts/scan-usage.mjs` 和 Rust `run_scan` 运行；
- 校验两者的 `rangeStart`、`rangeEnd`、`products`（逐来源、逐日、逐模型、逐小时桶）和 `pricing` **完全相等**；
- 验证**跨语言账本互通**：Node 生成的 `usage-ledger.json` 能被 Rust 直接读取命中缓存，Rust 写回的 `usage-ledger.json` 也能被 Node 正常读取。

### 5.3 门禁与 Review 闭环
- [x] `cargo fmt --check` 通过
- [x] `cargo clippy --all-targets -- -D warnings` 零警告
- [x] `cargo test` 全绿（26 项单元测试 + 3 项端到端 Node/Rust 对拍与账本互通测试）
- [x] `npm run typecheck && npm test && npm run build` 全绿（25 项原有单测零回归）
- [x] 独立 `flash` 子代理对抗式 Review 闭环（0 项 P0，已修复全部 5 项 P1 与 2 项 P2 改进并补充回归测试）
- [x] 提交本阶段 commit
