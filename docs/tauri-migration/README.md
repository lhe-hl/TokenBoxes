# TokenBoxes Tauri 2 + Rust 重构总大纲

> **目标分支**：`refactor/tauri-rust`（基于 `master` `a9228cd` / PR #11 创建）  
> **工程规范与 Review SOP**：详见 [WORKFLOW.md](./WORKFLOW.md)

---

## 1. 为什么重构（目标与预期收益）

| 维度 | 当前 Electron `portable` 版 | 目标 Tauri 2 + Rust 版 |
| --- | --- | --- |
| **Windows 便携包体积** | ~83.2 MB（含 Chromium + Node 运行时） | **~6–9 MB**（原生单文件，复用系统 WebView2） |
| **冷启动速度** | 慢（每次双击 7z 自解压 ~200 MB 到 `%TEMP%` + Defender 扫描） | **秒开（~0.2–0.5s）**，无自解压开销 |
| **运行内存** | ~150–250 MB | **~30–60 MB** |
| **前端 UI 与图表** | 原生 TS + 液态玻璃 CSS + ECharts 6 | **100% 复用同一套 `src/renderer/`**，零样式分叉 |
| **功能完整度** | 六来源用量扫描 + 增量账本 + Codex/Antigravity 配额查询 | **100% 完整迁移 + 系统托盘常驻 + 单实例** |
| **本地开发兼容** | 本地仅需 Node 即可 `npm run dev` | 保留 `vite` 前端调试 + `style` 分支专管样式；Rust 后端在云端开发、GitHub Actions 出 `.exe` |

---

## 2. 总体目录架构

```text
TokenBoxes/
├── src/renderer/                        # 唯一前端源码（与 master / style 共用，尽量 0 改动）
├── scripts/
│   ├── model-prices.json                # 唯一定价表（Rust 编译期 include_str! 直接复用）
│   ├── pricing-rules.mjs                # 唯一前端归一化与计费规则
│   ├── scan-usage.mjs / scan-quota.mjs  # 现有 Node 版（重构期间保留，用于对拍测试与 Electron 线）
│   └── usage-ledger.mjs
├── electron/                            # 现有 Electron 壳（重构期间保留不动）
├── docs/tauri-migration/                # 本次重构规范、总大纲与 5 份分阶段计划文档
│   ├── WORKFLOW.md
│   ├── README.md
│   ├── phase-1-usage-and-ledger.md
│   ├── phase-2-quota.md
│   ├── phase-3-tauri-shell.md
│   ├── phase-4-ci-and-release.md
│   └── phase-5-windows-verification.md
├── src-tauri/                           # 【新增】Tauri 2 + Rust 后端完整工程
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── build.rs
│   ├── icons/                           # 由 build/icon.png 生成的多尺寸 PNG + icon.ico
│   └── src/
│       ├── main.rs                      # Windows subsystem + 入口
│       ├── lib.rs                       # Tauri App 装配、命令注册、窗口、毛玻璃、托盘
│       ├── bridge.js                    # 通过 initialization_script 注入的 window.widget 与拖拽桥接
│       └── core/                        # 纯 Rust 业务核心（无 GUI 依赖，云端 Linux 直接 cargo test）
│           ├── mod.rs
│           ├── types.rs                 # 与前端 tokens.ts / quota.ts 严格对齐的 Serde 类型
│           ├── pricing.rs               # 嵌入 scripts/model-prices.json
│           ├── ledger.rs                # 增量账本（Schema v1，100% 兼容旧版）
│           ├── protobuf.rs              # 轻量手写 Protobuf varint / bytes 解码器
│           ├── usage/                   # 六来源并行扫描（claude / codex / antigravity / zcode / dsh / workbuddy）
│           └── quota/                   # 配额查询（codex app-server + snapshot / agy CLI / 5m TTL cache）
└── .github/workflows/
    ├── release.yml                      # 现有 Electron 发版工作流（不动）
    └── tauri-preview.yml                # 【新增】Rust Windows 便携版构建与 rust-v* Pre-release 工作流
```

---

## 3. 产品交互与兼容约定

| 项目 | 约定 | 状态 |
| --- | --- | --- |
| **关闭按钮 `×`** | 点击直接彻底退出进程（不留后台） | 已确认 |
| **系统托盘常驻** | 启动即显示托盘图标；左键切换窗口显示/置顶/隐藏，右键提供「显示窗口 / 退出」 | 已确认 |
| **窗口材质** | Windows 11 延续 Acrylic 毛玻璃 + 圆角阴影；不支持的系统自动降级 | 已确认 |
| **配额查询（`scan-quota`）** | 一并迁入 Rust，第一版即满血功能（Codex + Antigravity） | 已确认 |
| **数据目录兼容** | 沿用 `%LOCALAPPDATA%\TokenBoxes\`（支持 `TOKENBOXES_DATA_DIR` 覆盖）下的 `usage-ledger.json` 与 `quota-cache.json` | 已确认 |
| **最小化按钮 `—`** | 点击**隐藏到系统托盘**（左键点托盘图标瞬时唤回） | 已确认 |
| **单实例防多开** | **默认开启**（已运行时双击 `.exe` 直接唤醒并聚焦已有窗口） | 已确认 |
| **子代理 Review 档位** | `Model: "flash"`（每阶段编码后执行对抗式只读审查） | 已确认 |
| **阶段衔接规则** | 每阶段开始前从 `origin/master` 拉取最新代码；每阶段完成后复核下一阶段计划文档并提交 commit | 已确认 |

---

## 4. 五阶段路线图与进度追踪

| 阶段 | 计划文档 | 核心交付物 | 主要验证手段 | 状态 |
| --- | --- | --- | --- | :---: |
| **阶段 1** | [phase-1-usage-and-ledger.md](./phase-1-usage-and-ledger.md) | `src-tauri` 骨架 + `ledger` + 六来源并行 `usage` 扫描 + `pricing` | `cargo test`（26 项单测）+ **Rust vs Node 3 项对拍与互通测试** + `flash` 子代理 Review | `[x] 已完成` |
| **阶段 2** | [phase-2-quota.md](./phase-2-quota.md) | `quota` 配额查询（Codex JSON-RPC + 快照回退 / Antigravity CLI / 缓存去重） | `cargo test`（11 项配额单测 + 3 项 Node 对拍/超时测试）+ `flash` 子代理 Review | `[x] 已完成` |
| **阶段 3** | [phase-3-tauri-shell.md](./phase-3-tauri-shell.md) | Tauri 2 无边框窗口 + Acrylic + 系统托盘 + 单实例 + 零侵入 `window.widget` 桥接 | `cargo check` / `cargo clippy` / `cargo test`（39+6 项）/ `custom-protocol` + `flash` 子代理 Review | `[x] 已完成` |
| **阶段 4** | [phase-4-ci-and-release.md](./phase-4-ci-and-release.md) | `.github/workflows/tauri-preview.yml`（Windows 便携 `.exe` + `rust-v*` Pre-release） | 全量门禁 + `flash` 子代理安全与 CI Review 闭环（已就绪，待用户确认推送） | `[x] 已完成（待推送）` |
| **阶段 5** | [phase-5-windows-verification.md](./phase-5-windows-verification.md) | Windows 真机全面验收、性能对比、微调与发布（`rust-v*` Pre-release / 合入 `master`） | 用户 Windows 真机对比旧版数据、启动耗时、UI 与托盘交互 | `[ ] 待推送打包后验收` |

---

## 5. 阶段依赖关系

```text
阶段 1（账本 + 六来源用量扫描）
   │
   ▼
阶段 2（Codex & Antigravity 配额查询）
   │
   ▼
阶段 3（Tauri 2 壳层 + 毛玻璃 + 托盘 + 零侵入桥接）
   │
   ▼
阶段 4（GitHub Actions Windows 便携版流水线）
   │
   ▼
阶段 5（Windows 真机验收 + 打磨 + 尝鲜发版 / 正式切换）
```

> 说明：阶段 1 与阶段 2 全部为纯 Rust 逻辑，可在云端 Linux 完整编译并跑通 100% 单元测试与 Node 对拍；阶段 3 完成窗口与命令装配后，由阶段 4 在 `windows-latest` 首次产出真实 Windows 便携 `.exe` 交付阶段 5 实机测试。
