# 阶段 4 计划：Windows 便携版 GitHub Actions 流水线与 Pre-release 发版

> **状态**：待阶段 3 完成后启动  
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

## 3. 流水线设计细节

### 3.1 触发条件
- `push` 到 `branches: ["refactor/tauri-rust"]`（带 `paths` 或每次推送均可，开发期先全触发方便随时出包）
- `push` 标签 `tags: ["rust-v*"]`
- `workflow_dispatch`（允许在 GitHub 页面一键手动触发）

### 3.2 构建与校验步骤（`runs-on: windows-latest`）
1. `actions/checkout@v4`
2. `actions/setup-node@v4`（Node 22 + npm cache）
3. `dtolnay/rust-toolchain@stable` + `Swatinem/rust-cache@v2`（指定 `workspaces: src-tauri -> target`，大幅加速第二次及以后的 Windows 构建到 ~1～2 分钟！）
4. 前端与 Node 回归校验：
   - `npm ci`
   - `npm run typecheck`
   - `npm test`
   - `npm run build`（生成 `dist/renderer/`）
5. Rust 质量门禁与测试（在 `src-tauri/` 下执行，包含真实 Windows 路径与子进程行为测试）：
   - `cargo fmt --check`
   - `cargo clippy --all-targets -- -D warnings`
   - `cargo test`
6. 构建免安装便携单文件 `TokenBoxes.exe`：
   - 使用 Tauri 2 构建（`cargo build --release --manifest-path src-tauri/Cargo.toml` 或 `tauri build --no-bundle`，确保前端 `dist/renderer/` 通过 `custom-protocol` 完整打包进单一 `.exe` 二进制中，不依赖外部散文件！）
   - 复制并重命名为 `TokenBoxes-rust-<version>.exe`（同时打印文件字节数与 SHA-256 校验值方便追踪瘦身成果）。
7. 产物交付：
   - **分支构建 / 手动触发**：`actions/upload-artifact@v4` 上传 `TokenBoxes-rust-*.exe`，设置 `retention-days: 7` 自动清理。
   - **标签构建（`startsWith(github.ref, 'refs/tags/rust-v')`）**：通过 `gh release create` 创建 **Pre-release**（`--prerelease`）并挂载便携 `.exe` 与中文说明。

### 3.3 体积优化确认（`src-tauri/Cargo.toml`）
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

- `tauri-preview.yml` 语法规范且权限最小化（`contents: read`；仅在 `rust-v*` 发布 job 或顶层按需申请 `contents: write`）
- 独立子代理 Review CI 配置（重点查：前端资源是否正确嵌入单文件 `.exe`、`custom-protocol` feature 是否开启、`rust-v*` 不会误盖 `Latest`、缓存键设置是否正确）
- 推送 `refactor/tauri-rust` 后，在 GitHub Actions 上实跑一次 `windows-latest` 构建，**全绿通过并成功生成可下载的 `TokenBoxes.exe` Artifact**
- 记录首次构建出的 `.exe` 实际大小和 CI 耗时，交付给用户进入阶段 5 真机验收
