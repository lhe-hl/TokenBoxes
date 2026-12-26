# 阶段 2 计划：Rust 配额查询核心（Codex & Antigravity）

> **状态**：✅ 已完成（11 项配额单测 + 3 项 Node/Rust 配额对拍与超时测试全绿，`flash` 子代理 Review 闭环）  
> **参考原版源码**：[scripts/scan-quota.mjs](../../scripts/scan-quota.mjs)、[scripts/scan-quota.test.mjs](../../scripts/scan-quota.test.mjs)  
> **前端数据契约**：[src/renderer/src/quota.ts](../../src/renderer/src/quota.ts)

---

## 1. 本阶段目标

在 `src-tauri/src/core/quota/` 下 1:1 迁入 Codex 与 Antigravity 实时配额查询、本地快照回退与 5 分钟 TTL 磁盘缓存逻辑，直接复用阶段 1 已落地的路径、原子写入、时间解析与容错 UTF-8 工具，完全对齐前端 `quota.ts` 的全部状态与文案，并确保 Windows 上执行外部 CLI **零黑框闪烁、超时必杀**。

---

## 2. 依赖增补与阶段 1 模块复用（复核确认）

### 2.1 `src-tauri/Cargo.toml` 增补依赖
- 新增最小 feature 集的 `tokio`：
  ```toml
  tokio = { version = "1", features = ["io-util", "macros", "process", "rt-multi-thread", "sync", "time"] }
  ```
- 不引入 `reqwest` / `regex` 等大依赖；自然版本号比较（`compare_version_desc`）与鉴权错误关键词匹配用轻量手写函数实现。

### 2.2 直接复用阶段 1 已有工具（零重复代码）
- `core::ledger::{resolve_data_dir_with, resolve_home_dir, write_atomic_bytes}`：直接用于 `quota-cache.json` 路径解析与 Windows 退避重试原子替换；
- `core::time_util::{now_iso_utc, parse_timestamp_str}`：直接用于 `fetchedAt` / `updatedAt` / TTL 比较 / `reset_time` 解析，并在 `time_util.rs` 补充 `epoch_ms_to_iso_utc(ms: i64) -> Option<String>` 用于 `toIsoFromEpochSeconds` 与快照时间戳；
- `core::usage::read_lossy_utf8`：直接用于 Codex `sessions/` / `archived_sessions/` 快照 JSONL 读取，避免尾部并发写入截断 UTF-8 导致整文件失败。

### 2.3 计划新建的文件清单

```text
src-tauri/
├── src/core/quota/
│   ├── mod.rs            # fetch_quota 统一入口（source: "all" | "codex" | "antigravity", force, cacheOnly）+ in-flight 并发去重
│   ├── types.rs          # SourceQuota, QuotaGroup, QuotaBucket, QuotaExtraInfo, QuotaBatchResponse, QuotaQueryOptions
│   ├── cache.rs          # quota-cache.json Schema v1 读写（容错解析）、5 分钟 TTL 判断、串行原子写、read_cached_quotas
│   ├── discover.rs       # Codex / Agy 可执行文件探测（ENV / PATH / 常见路径 / PowerShell Appx / IDE 扩展自然版本号排序）
│   ├── codex.rs          # `codex app-server` JSON-RPC 2.0 通信、结果解析、会话 JSONL 快照回退
│   └── antigravity.rs    # `agy usage --json` 调用与容错 JSON 提取、桶排序（5h 在 weekly 前）
└── tests/
    └── quota_parity.rs   # 端到端 Node vs Rust 配额与 quota-cache.json 互通对拍测试（mock CLI 脚本）
```

---

## 3. 核心细节与边界对齐清单

### 3.1 JSON 契约细节（复核确认）
- `SourceQuota`、`QuotaGroup`、`QuotaBucket`、`QuotaExtraInfo` 中与原版一致的可空字段（`planType`、`snapshotAt`、`extra`、`errorMessage`、`subtitle`、`windowMinutes`、`resetsAt`、`description`、`creditsBalance`、`resetCreditsAvailable`）在序列化时**保留 `null`**（与 `scripts/scan-quota.mjs` 输出及 `quota.ts` 严格一致）。
- `QuotaBatchResponse.sources` 仅包含存在的来源键（`cacheOnly: true` 时缺失来源省略键，不填 `null`）。
- 百分比四舍五入：`(val.clamp(0.0, 100.0) * 10.0).round() / 10.0`（非负区间与 JS `Math.round(clamp * 10) / 10` 完全等价，且规范化 `-0.0` 为 `0.0`）。

### 3.2 缓存与并发控制（`cache.rs` & `mod.rs`）
- **路径**：`resolve_quota_cache_path`（复用 `resolve_data_dir_with` + `"quota-cache.json"`，支持 `TOKENBOXES_DATA_DIR`）。
- **Schema v1**：`{ schemaVersion: 1, updatedAt, sources: { codex?, antigravity? } }`；默认 TTL `300_000 ms`（5 分钟）；加载时采用与 `ledger.rs` 同级别的容错解析（单源损坏不影响另一源）。
- **串行写入保护**：使用 `tokio::sync::Mutex` 串行化 `load -> update source -> write_atomic_bytes`，防止 `source: "all"` 并发查询 Codex 与 Antigravity 时互相覆盖缓存；只读目录写入失败静默忽略。
- **In-flight 并发去重**（对齐 [electron/main.cjs](../../electron/main.cjs#L105-L114)）：相同 `(source, force)` 正在请求时复用同一异步结果（`cacheOnly: true` 直接读盘不排队），避免连点刷新或切换 Tab 重复拉起多个子进程。
- **`cacheOnly: true`**：不拉起外部 CLI，仅返回磁盘缓存（单源返回 `Option<SourceQuota>`，`all` 返回 `QuotaBatchResponse`）。

### 3.3 Codex 配额查询（`discover.rs` & `codex.rs`）
- **可执行文件查找顺序**（严格对齐原版）：
  1. `CODEX_BIN` 环境变量
  2. `PATH`（兼容 Windows `Path` 大小写）中的 `codex.exe` / `codex.cmd`（非 Windows 为 `codex`）
  3. 常见安装路径（`%APPDATA%\npm\codex.{cmd,exe}`、`%LOCALAPPDATA%\Programs\codex\codex.exe`、`~/.cargo/bin/codex*`、`~/.local/bin/codex*`、非 Windows `/usr/local/bin/codex`）
  4. Windows PowerShell `Get-AppxPackage OpenAI.Codex`（超时 5 秒，结果 `OnceLock` / 内存缓存一次，避免重复调用 PowerShell）
  5. IDE 扩展目录（`~/.vscode/extensions`、`~/.vscode-insiders/extensions`、`~/.cursor/extensions`、`~/.windsurf/extensions` 下 `openai.chatgpt-*`，按数字感知自然版本号降序取最新，含 Windows `windows-x86_64` / `win32-x64` / `windows-arm64` / `win32-arm64` 优先级）
- **JSON-RPC 2.0 交互（`codex app-server`，总超时 12 秒）**：
  1. 写入 `id: 1, method: "initialize"`（`clientInfo: { name: "tokenboxes", version: env!("CARGO_PKG_VERSION") }`）
  2. 收到 `id: 1` 成功后连续发送 `initialized` 通知、`id: 2, method: "account/rateLimits/read"`、`id: 3, method: "account/read"`
  3. 收齐 `id: 2` 和 `id: 3` 后立即关闭 stdin 并终止子进程；若超时或进程提前退出时 `id: 2` 已完成则正常收尾。
- **状态与回退优先级**：
  1. 实时成功 → 写缓存返回 `status: "ready", origin: "live"`
  2. `authMode == "apiKey"` → 返回中性状态 `status: "unsupported", planType: "API Key"`（不展示陈旧缓存或红色报错）
  3. 回退对比：读取 `${CODEX_HOME:-~/.codex}/{sessions,archived_sessions}` 最新非空 `rate_limits` 快照（按 mtime 降序扫描 + 24h 早停）；若上次 `live` 缓存比快照更新，则优先返回上次缓存并附错误说明，否则返回快照（`origin: "snapshot"`）并落盘缓存
  4. 无快照且无缓存：`signedOut` 返回 `status: "missing"`；否则按 `${CODEX_HOME:-~/.codex}` 目录是否存在返回 `error` 或 `missing`

### 3.4 Antigravity 配额查询（`antigravity.rs`）
- **查找顺序**：`AGY_BIN` → `PATH` → Windows `%LOCALAPPDATA%\agy\bin\agy.exe` / `~/.gemini/{,antigravity/,antigravity-cli/}bin/agy.exe`（非 Windows `~/.local/bin/agy`、`~/.gemini/bin/agy`、`/usr/local/bin/agy`）。
- **执行**：`agy usage --json`（超时 28 秒，stdout 读取上限 2 MB，stderr 同样限长避免无限缓冲）。
- **容错解析**：支持从夹杂日志行的输出中截取首 `{` 到尾 `}` 的 JSON；识别 `login|sign in|auth|unauthenticated|credential`（不区分大小写）鉴权错误并输出友好中文提示；分组桶按 `5h → weekly → other` 稳定排序。
- **失败回退**：实时失败或未找到 `agy` 时，若存在 `status == "ready"` 的旧缓存则返回缓存（`cached: true`）并附带错误提示。

### 3.5 Windows 子进程专项规范
- 所有 `tokio::process::Command` 在 `#[cfg(windows)]` 下强制加 `.creation_flags(0x0800_0000)`（`CREATE_NO_WINDOW`）并启用 `.kill_on_drop(true)`。
- 遇到 `.cmd` 脚本时在 Windows 下通过 `cmd.exe /C <script> ...`（正确处理含空格路径）调用并同样设置 `CREATE_NO_WINDOW`。
- 超时或出错时显式 `child.kill().await` 并 `child.wait().await` 回收句柄，绝不遗留孤儿进程。

---

## 4. 测试与验收标准

### 4.1 必须迁入并通过的 Rust 单元测试
对照 [scripts/scan-quota.test.mjs](../../scripts/scan-quota.test.mjs) 全部 7 个核心用例 + Rust 补充用例：
1. `parse_codex_rate_limits_result` 规范化实时 `app-server` 响应（含 5h/7d 窗口、`resetCreditsAvailable`、百分比精度）
2. `parse_codex_snapshot_lines` 查找最新非空 `rate_limits` 并忽略全空的中转记录
3. `parse_antigravity_usage_json` 解析分组、清理 subtitle 前缀、排序 `5h` 在 `weekly` 之前，以及鉴权错误识别
4. `fetch_codex_quota` 缓存 TTL 命中、`force` 绕过缓存、实时失败回退本地快照
5. `fetch_antigravity_quota` 缓存命中与瞬态失败回退旧缓存
6. `fetch_codex_quota` API Key 模式返回 `unsupported`、未登录返回 `missing`
7. `find_codex_in_ide_extensions` 按自然版本号降序选中最新扩展内二进制
8. 补充测试：使用 mock 可执行脚本测试 `codex app-server` JSON-RPC 对话（正常响应、超时终止、异常退出）、`agy usage --json` 夹杂非 JSON 前缀输出、以及 `source: "all"` 并发写缓存无丢数据。

### 4.2 端到端 Node vs Rust 对拍测试（`tests/quota_parity.rs`）
- 构造临时 `HOME` / `TOKENBOXES_DATA_DIR` 与 mock `CODEX_BIN` / `AGY_BIN` 脚本，分别运行 `node scripts/scan-quota.mjs` 与 Rust `fetch_quota`，校验输出 JSON 字段、数值、文案 100% 对等，并验证 `quota-cache.json` 跨语言读写互通。

### 4.3 门禁与 Review 闭环
- [x] `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 全绿（37 项单测 + 6 项端到端对拍测试）
- [x] `npm run typecheck && npm test && npm run build` 全绿（25 项原有单测零回归）
- [x] 独立 `flash` 子代理对抗式 Review 闭环（修复全部 4 项 P0、3 项 P1 与 4 项 P2 改进并补充回归测试）
- [x] 复核阶段 3 计划文档并提交本阶段 commit
