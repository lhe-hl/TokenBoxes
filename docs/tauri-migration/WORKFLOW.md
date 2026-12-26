# TokenBoxes Tauri 2 + Rust 重构开发流程与工程规范

本文档定义 `refactor/tauri-rust` 分支的标准开发流程（SOP）、分支协作规范、Rust/Tauri 编码红线与独立子代理 Code Review 规则。整个迁移周期内所有开发、审查、测试与发版均遵循本规范。

---

## 1. 分支策略与防冲突边界

为了支持**本地持续维护旧版 / 迭代样式**与**云端推进 Rust 重构**双线并行，各分支严格划清边界：

| 分支 | 定位 | 允许修改的目录 | 说明 |
| --- | --- | --- | --- |
| `master` | 稳定生产主干 | 全仓库（仅通过 PR 合并） | 保持现有 Electron 稳定发版，不直接提交重构中的半成品 |
| `dev` | 旧版 Electron/Node 功能开发线 | `electron/`、`scripts/`、`src/renderer/` | 本地可随时 `npm run dev` 调试，稳定后合并进 `master` |
| `style` | 纯前端样式与视觉迭代线 | **仅限 `src/renderer/`**（CSS / UI / 动效） | 不碰任何后端或框架代码；合并到 `master` 与 `refactor/tauri-rust` 基本零冲突（使用前先对齐到最新 `master`） |
| `refactor/tauri-rust` | Rust + Tauri 2 重构线 | **`src-tauri/`**、**`docs/tauri-migration/`**、**`.github/workflows/tauri-preview.yml`** | 重构期间**不删除** `electron/`、`scripts/`、`.github/workflows/release.yml`；**尽量不修改** `src/renderer/` 业务与样式文件 |

### 核心零冲突设计约束
1. **前端唯一一份（`src/renderer/`）**：Tauri 通过窗口 `initialization_script` 注入与 `electron/preload.cjs` 完全同名的 `window.widget` 接口和顶栏拖拽逻辑，避免在 `main.ts` / `styles.css` 中引入与 Electron 分叉的逻辑。
2. **定价表唯一一份（`scripts/model-prices.json`）**：Rust 编译期通过 `include_str!` 直接嵌入，前端继续使用 `scripts/pricing-rules.mjs`。
3. **账本与缓存 Schema 100% 兼容**：Rust 读写与旧版完全相同的路径和 JSON 结构（`usage-ledger.json` schema v1、`quota-cache.json` schema v1），新旧版本切换无数据损失。

---

## 2. 单阶段标准 6 步闭环（SOP）

迁移拆分为 5 个阶段（详见 [README.md](./README.md)）。每个阶段必须完整执行以下 6 步，**禁止跳步**：

```text
[1] 确认阶段计划 ──► [2] 编码 + 单元测试 / 对拍测试 ──► [3] 云端质量门禁全绿
        ▲                                                        │
        │                                                        ▼
[6] 阶段汇报 / CI 交付 ◄── [5] 复核下阶段计划 & 阶段 Commit ◄── [4] 独立子代理 Code Review + 修复复验
```

### Step 1：同步最新 master 并确认阶段计划
- **每阶段开工前必须先执行 `git fetch origin`**：检查 `origin/master` 是否有新提交；若有更新，先将其合入 `refactor/tauri-rust` 并确认现有测试通过。
- 阅读并核对对应 `phase-N-*.md` 文档，明确本阶段的文件清单、数据结构、边界条件和验收标准。
- 获用户确认后再修改代码。

### Step 2：编码实现与测试编写
- 按模块实现功能，并 1:1 迁入原版对应单元测试（`scripts/scan-usage.test.mjs`、`scripts/scan-quota.test.mjs`）。
- 核心数据阶段（阶段 1 / 阶段 2）必须额外编写 **Node vs Rust 输出 JSON 对拍测试**，确保字段名、数值、日期/小时分桶、错误状态完全一致。

### Step 3：云端自动化质量门禁（Quality Gate）
在进入 Code Review 前，以下检查必须全部通过（退出码 0）：

```bash
# Rust 格式、静态分析与测试（在 src-tauri/ 下执行）
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test

# 确保现有前端与 Node 侧零回归（在仓库根目录执行）
npm run typecheck
npm test
npm run build
```

### Step 4：独立子代理 Code Review（对抗式审查）
- 本阶段质量门禁全绿后，拉起一个**全新上下文的只读子代理**（`research` 角色），输入**原版 `.mjs` 源码 + 本阶段 `git diff`** 进行独立审查。
- **审查模型配置**：
  - 用户偏好：`Helium High`，按平台 `invoke_subagent` 支持的档位映射为 **`Model: "flash"`**（已确认）。
- **Review 必查清单**：
  1. **口径与协议一致性**：JSON 序列化字段名（`camelCase`）、`Option` 序列化是 `null` 还是省略（与前端 `types.d.ts` / `tokens.ts` / `quota.ts` 严格对齐）、Parser 版本号常量、去重/舍入规则、中文错误提示文案。
  2. **Windows 平台专项排查**：
     - 路径分隔符：账本 file key 统一用 `/`（`replace("\\", "/")`）；
     - 原子写入覆盖：Windows 上 `std::fs::rename` 在目标文件已存在或被占用时的行为处理（必须使用安全替换或重试策略，避免更新账本失败）；
     - SQLite WAL 只读打开：以只读模式打开正在被目标应用写入的 `.db` / `.sqlite` 文件，配合 `busy_timeout`，遇到锁冲突优雅返回 `None` 保留旧缓存，绝不崩溃或写坏源库；
     - 子进程无黑框：Windows 上所有外部命令（`powershell.exe`、`codex.exe`、`cmd /C *.cmd`、`agy.exe`）必须设置 `CREATE_NO_WINDOW` (`0x08000000`)；
     - 子进程超时必杀：防止超时后残留孤儿/僵尸进程；
     - Unicode / 空格路径：正确使用 `OsStr` / `PathBuf`，不假设路径是纯 ASCII。
  3. **Rust 安全与健壮性**：
     - 运行期日志解析/IO 路径禁止使用 `unwrap()` / `expect()` 导致进程 panic；
     - 避免大文件一次性无限制分配（对齐原版 8 MB protobuf blob 保护上限、2 MB stdout 上限）；
     - 无并发死锁，缓存读写串行保护。
- **问题分级与闭环**：
  - **P0（阻塞）**：功能错误、数据口径不一致、Windows 必现故障、panic 风险 → **必须当场修复并重跑 Step 3 门禁**。
  - **P1（重要）**：边界条件遗漏、性能隐患、资源释放不彻底 → **原则上当场修复**；若涉及跨阶段改动需登记到下阶段计划文档。
  - **P2（建议）**：可读性或微调建议 → 酌情采纳并记录。

### Step 5：复核下一阶段计划 & 阶段 Commit
- **复核下一阶段计划**：本阶段代码与 Review 闭环后，重新审视 `phase-(N+1)-*.md`（校验模块路径、公共接口、依赖与刚落地的实现是否完全吻合，如有偏差同步更新计划文档），并在 [README.md](./README.md) 中勾选本阶段进度。
- **阶段 Commit**（仅在 Step 3 门禁通过 + Step 4 Review 闭环后提交）：
  - 提交粒度：每个阶段结束提交 1 条清晰中文 commit，严禁混入临时测试文件或未跟踪构建产物。

### Step 6：阶段汇报与推送 / CI 交付
- 阶段 1、2：云端测试全绿 + Review 闭环 + 下一阶段计划复核 + 阶段 Commit 完成后，向用户汇报进度、关键验证结果与下一阶段复核结论。
- 阶段 3、4 完成后：推送 `refactor/tauri-rust` 触发 `windows-latest` GitHub Actions，生成免安装单文件 `TokenBoxes.exe` Artifact 供用户 Windows 真机验收。

---

## 3. Rust 编码与架构硬规范

1. **核心逻辑与 GUI 解耦**：
   - 账本、六来源用量扫描、配额查询全部写成不依赖 Tauri/WebView 的纯 Rust 模块（`core` 模块或 workspace crate），确保在无桌面环境的云端 Linux 下 100% 可编译、可运行完整 `cargo test`。
2. **依赖克制（控制体积与编译耗时）**：
   - 仅引入必要依赖：`tauri` (v2)、`window-vibrancy`、`serde` / `serde_json`、`rusqlite` (`bundled`)、`zstd`、`chrono`、`rayon`、`tokio`、`tauri-plugin-single-instance`。
   - 禁止引入 `reqwest` / `openssl` / 重型正则引擎等非必要大依赖（配额查询直接通过本地 CLI 进程完成）。
3. **不阻塞 UI 首屏**：
   - 所有扫盘、SQLite 查询、CLI 子进程调用均在异步后台线程池执行（`tokio::task::spawn_blocking` / async process），并提供同类型请求的并发去重（in-flight deduplication），防止 30 秒自动刷新叠加重跑。
4. **Release 构建优化**：
   - `Cargo.toml` 的 `[profile.release]` 开启体积与速度平衡配置（`opt-level = "s"` 或 `3`、`lto = true`、`codegen-units = 1`、`strip = true`、`panic = "abort"`），力争将单文件 `.exe` 压至 **6～9 MB**。

---

## 4. 发版与回滚规范

1. **测试期（Actions Artifacts）**：推送 `refactor/tauri-rust` 自动打出临时 `TokenBoxes.exe`，保留 7 天自动清理，不污染 GitHub Releases 页面。
2. **公开尝鲜版（Pre-release）**：在 `refactor/tauri-rust` 上打 `rust-v*` 标签（如 `rust-v0.7.0-beta.1`），自动创建 **Pre-release**，不抢占 `master` 的 `Latest` 标签，也不影响官网现有下载链接。
3. **正式切换（合并回 `master`）**：经 Windows 真机充分验收无误后，清理旧版 `electron/` 依赖（按当时决策），将 `refactor/tauri-rust` 通过 PR（`Create a merge commit`）合入 `master` 并发布正式大版本（如 `v1.0.0`）。
4. **安全回滚**：重构全程保留在 `refactor/tauri-rust`，任何时候 `master` 上的 Electron 版本都处于可随时构建、可随时发版的健康状态。
