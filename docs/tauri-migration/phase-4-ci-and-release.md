# 阶段 4 计划：Windows 便携版 GitHub Actions 流水线与 Pre-release 发版

> **状态**：✅ 流水线编写与审查已完成（待用户确认后 `git push` 触发首次 `windows-latest` 构建）  
> **参考现有流水线**：[.github/workflows/release.yml](../../.github/workflows/release.yml)

---

## 1. 本阶段目标

在不修改现有 Electron 发版流程（`release.yml`）的前提下，建立一条完全独立的 **Windows 原生 Rust/Tauri 2 自动构建与发版流水线**，实现：
1. **每次推送 `refactor/tauri-rust` 或手动触发**：自动在 `windows-latest` 上跑通全量测试并编译出**免安装单文件 `TokenBoxes.exe`**（无 7z 自解压），作为 Actions Artifact 供你直接下载实测；
2. **推送 `rust-v*` 标签**：自动创建 GitHub **Pre-release**（Rust 极速尝鲜版），不覆盖 `master` 的 `Latest` 正式版标签；
3. **全程 0 费用**：公开仓库使用标准 `windows-latest` runner，完全免费。

---

## 2. 计划新增的文件

```text
.github/workflows/tauri-preview.yml
```

---

## 3. 流水线设计细节（复核确认）

### 3.1 触发条件与并发控制
- `push` 到 `branches: ["refactor/tauri-rust"]`
- `push` 标签 `tags: ["rust-v*"]`
- `workflow_dispatch`（允许在 GitHub 页面一键手动触发）
- `concurrency`：按分支取消进行中的重复分支构建（`tags` 构建不互相取消）。

### 3.2 最小权限拆分
- 顶层 `permissions: contents: read`；
- 构建 job（`build-windows`）仅需 `contents: read`；
- 独立发布 job（`publish-prerelease`，仅在 `startsWith(github.ref, 'refs/tags/rust-v')` 时运行）单独申请 `contents: write`，避免普通分支构建持有写权限。

### 3.3 构建与校验步骤（`runs-on: windows-latest`）
1. `actions/checkout@v4`
2. `actions/setup-node@v4`（Node 22 + npm cache）
3. `dtolnay/rust-toolchain@stable`（带 `components: rustfmt, clippy`）+ `Swatinem/rust-cache@v2`（`workspaces: "src-tauri -> target"`，大幅加速第二次及以后的 Windows 构建到 ~1～2 分钟）
4. 前端与 Node 回归校验（拆分为独立单命令步骤，设置 `ELECTRON_SKIP_BINARY_DOWNLOAD: "1"` 跳过无用的 ~120 MB Electron 二进制下载）：
   - `npm ci`
   - `npm run typecheck`
   - `npm test`
   - `npm run build`（生成 `dist/renderer/`，必须在编译 `custom-protocol` 前完成）
5. 版本一致性校验：Rust/Tauri 线独立使用 `1.0.0-beta.1`（不耦合 Electron `package.json` 的 `0.6.x` 线），仅校验 `src-tauri/tauri.conf.json` 与 `cargo metadata`（`tokenboxes`）一致；`rust-v*` 标签构建时同步校验标签与 Rust 版本号一致。
6. Rust 质量门禁与测试（在 `src-tauri/` 下拆分为独立单命令步骤，包含真实 Windows 路径、`.cmd` 包装与子进程树终止测试）：
   - `cargo fmt --check`
   - `cargo clippy --all-targets --all-features -- -D warnings`
   - `cargo test -- --nocapture`
7. 构建免安装便携单文件 `TokenBoxes.exe`：
   - 执行 `cargo build --release --features custom-protocol`（显式开启 `custom-protocol` 将 `../dist/renderer/` 完整打包进单一 `.exe` 二进制中，不依赖任何外部散文件）
   - 复制 `src-tauri/target/release/tokenboxes.exe`：分支/手动构建命名为 `dist-rust/TokenBoxes-rust-<version>.exe`，`rust-v*` 标签构建命名为 `dist-rust/TokenBoxes-<tag>.exe`，同时以无 BOM UTF-8 + LF 生成 `SHA256SUMS.txt` 并在 Step Summary 输出文件大小与校验值。
8. 产物交付：
   - **所有触发**：`actions/upload-artifact@v4` 上传 `dist-rust/`（含 `.exe` 与 `SHA256SUMS.txt`），设置 `retention-days: 7` 自动清理。
   - **标签构建（`refs/tags/rust-v*`）**：在 `publish-prerelease` job 下载 Artifact 并通过 `gh release create --verify-tag --prerelease --latest=false` 创建或更新 Pre-release，绝不覆盖 `master` 的 `Latest` 标签。

### 3.4 体积优化确认（`src-tauri/Cargo.toml`）
```toml
[profile.release]
panic = "abort"
codegen-units = 1
lto = true
opt-level = "s"
strip = true
```
- 目标：单文件便携 `TokenBoxes.exe` 体积控制在 **10 MB 以内**（对比 Electron 83.2 MB，瘦身 ~90%）。

---

## 4. 验收标准

- [x] `tauri-preview.yml` 结构与表达式合法，权限按 job 最小化拆分且无命令注入风险
- [x] 独立 `flash` 子代理完成 CI/安全 Review 并修复全部 P0/P1/P2 问题（拆分独立单命令步骤避免 `pwsh` 静默吞失败、无 BOM LF `SHA256SUMS.txt`、tag 版本校验、`--verify-tag`、`--all-features` Clippy）
- [x] 复核阶段 5 验收清单并提交本阶段本地 commit（按用户要求暂不推送，待用户确认后再 `git push` 触发首次 Windows 构建进入阶段 5）
