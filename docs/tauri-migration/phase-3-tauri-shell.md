# 阶段 3 计划：Tauri 2 桌面外壳、毛玻璃、系统托盘与零侵入桥接

> **状态**：待阶段 2 完成后启动  
> **参考原版源码**：[electron/main.cjs](../../electron/main.cjs)、[electron/preload.cjs](../../electron/preload.cjs)、[src/renderer/src/types.d.ts](../../src/renderer/src/types.d.ts)

---

## 1. 本阶段目标

在阶段 1 + 阶段 2 的纯 Rust 核心基础上，接入 **Tauri 2 桌面运行时**，做到：
1. **前端零侵入兼容**：不改动 `src/renderer/src/main.ts` 和 `styles.css`，即可无缝跑通全部 UI、图表、配额与交互；
2. **Windows 原生质感**：无边框圆角窗口 + Acrylic 毛玻璃（老系统优雅降级）+ 阴影 + 边缘缩放 + 顶栏拖拽；
3. **系统托盘常驻 + 单实例** + 关闭按钮 `×` 彻底退出；
4. **后台异步命令与并发去重**：扫盘与配额查询永不阻塞首屏动画和窗口渲染。

---

## 2. 计划新增 / 更新的文件清单

```text
src-tauri/
├── Cargo.toml                  # 接入 tauri v2（tray-icon, image-png）、window-vibrancy、tauri-plugin-single-instance
├── build.rs                    # tauri_build::build()
├── tauri.conf.json             # 应用标识 local.tokenboxes.widget、frontendDist: "../dist/renderer"、devUrl
├── capabilities/
│   └── default.json            # 最小权限集（core:default、窗口控制、拖拽、主题）
├── icons/                      # 从 build/icon.png 生成：32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.ico
└── src/
    ├── main.rs                 # #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
    ├── lib.rs                  # Tauri Builder、IPC 命令、并发去重状态、窗口创建、Acrylic、系统托盘
    └── bridge.js               # initialization_script：注入 window.widget + 顶栏 .header 拖拽监听
```

> 说明：如在云端 Linux 环境验证 Tauri 编译依赖（`libwebkit2gtk` / `libayatana-appindicator` 等），需在 `Cargo.toml` 合理配置条件依赖（`window-vibrancy` 仅 Windows/macOS，Linux 仅用于 `cargo check`/`cargo test` 或通过纯 core crate + Tauri feature 检查）。

---

## 3. 核心设计要点

### 3.1 零侵入前端桥接（`src-tauri/src/bridge.js`）
通过 `WebviewWindowBuilder::initialization_script(include_str!("bridge.js"))` 在页面脚本运行前注入：
1. **注入 `window.widget`**（严格匹配 [types.d.ts](../../src/renderer/src/types.d.ts#L3-L11)）：
   - `minimize()` → `invoke("widget_minimize")`
   - `close()` → `invoke("widget_close")`
   - `setTheme(theme)` → `invoke("widget_set_theme", { theme })`
   - `getWeek()` → `invoke("widget_week")`
   - `getQuota(options)` → `invoke("widget_quota", { options })`
2. **顶栏拖拽桥接**：
   - 监听 `pointerdown`（仅主按键 `button === 0`）：
     - 若触发源位于 `.header` 内，且**不**在任何交互元素内（`button, a, input, select, textarea, [role="button"], [role="tab"], .toolbar, .window-controls, .popover`），且 `.card` 未处于 `.has-open-popover` 状态，则调用 `invoke("widget_start_dragging")`；
     - 双击标题栏空白处不意外最大化（对齐当前小组件行为，或在实机体验后按需调整）。
3. **不影响 Electron 与浏览器**：该脚本仅由 Tauri 注入，Electron 和 `vite` 浏览器完全感知不到它的存在。

### 3.2 窗口规格与 Acrylic 毛玻璃
- **窗口参数**：
  - `width: 980`, `height: 720`, `minWidth: 760`, `minHeight: 560`
  - `decorations: false`（无系统原生标题栏）, `transparent: true`（配合 Acrylic）, `resizable: true`, `shadow: true`, `visible: false`（首帧就绪后再 `show()` + `set_focus()`，避免白屏闪动）
- **Windows 毛玻璃（`#[cfg(target_os = "windows")]`）**：
  - 使用 `window_vibrancy::apply_acrylic(&window, Some((0, 0, 0, 0)))`（若失败自动尝试 `apply_mica` 或静默回退透明背景，绝不阻断启动）。
  - `widget_set_theme` 同步调用 `window.set_theme(Some(Theme::Dark | Theme::Light))`，保持原生边框阴影与系统菜单配色一致。

### 3.3 系统托盘常驻 & 窗口生命周期
- **系统托盘**：
  - 启动即在系统托盘注册 TokenBoxes 图标（使用内置 `icons/icon.png`）与提示文字 `"TokenBoxes"`。
  - **左键点击托盘**：
    - 窗口隐藏或最小化 → `show()` + `unminimize()` + `set_focus()` 瞬时唤出；
    - 窗口已可见且置前 → 隐藏窗口（或置顶聚焦，按最小化交互定稿统一）。
  - **右键托盘菜单**：
    - 「显示 / 隐藏窗口」
    - 「退出 TokenBoxes」→ 彻底退出 `app.exit(0)`。
- **窗口按钮语义**：
  - **点击 `×`（`widget_close`）**：**直接彻底退出整个应用**（`app.exit(0)`），不残留后台进程（已确认）。
  - **点击 `—`（`widget_minimize`）**：**隐藏到系统托盘**（`window.hide()`），任务栏不占位置，左键点托盘图标瞬时唤回（已确认）。
- **单实例保护**（已确认默认开启）：
  - 接入 `tauri-plugin-single-instance`：检测到已有实例运行时，不新开第二个窗口，直接唤醒并聚焦已有主窗口。

### 3.4 IPC 后台异步与并发去重
- `widget_week`：通过 `tokio::task::spawn_blocking` 在后台线程运行 `core::usage::run_scan`，共享 `in-flight` 广播通道（对齐 [electron/main.cjs](../../electron/main.cjs#L51-L67) 的 `inFlightScan` 去重）。
- `widget_quota`：异步运行 `core::quota::fetch_quota`，按 `(source, force)` 做 `in-flight` 去重（`cacheOnly: true` 跳过并发等待直接读缓存）。

---

## 4. 验收标准

- 从 [build/icon.png](../../build/icon.png) 生成完整 Tauri 图标集，`.ico` 包含常见 Windows 尺寸（16/32/48/64/128/256）
- `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 全绿
- `npm run typecheck && npm test && npm run build` 全绿
- 验证 `git diff src/renderer/` 为空（或仅含零冲突最小必要项）
- 独立子代理完成安全权限（`capabilities/default.json`）、窗口拖拽边界、托盘生命周期、并发去重与 Windows 兼容 Review 并修复所有 P0/P1 问题
- 提交本阶段 commit
