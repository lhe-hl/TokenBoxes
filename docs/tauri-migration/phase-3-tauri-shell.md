# 阶段 3 计划：Tauri 2 桌面外壳、毛玻璃、系统托盘与零侵入桥接

> **状态**：✅ 已完成（Tauri 2 壳层、系统托盘、单实例、Acrylic 毛玻璃、零侵入 `bridge.js` 全量通过门禁与 `flash` 子代理 Review）  
> **参考原版源码**：[electron/main.cjs](../../electron/main.cjs)、[electron/preload.cjs](../../electron/preload.cjs)、[src/renderer/src/types.d.ts](../../src/renderer/src/types.d.ts)

---

## 1. 本阶段目标

在阶段 1 + 阶段 2 的纯 Rust 核心基础上，接入 **Tauri 2 桌面运行时**，做到：
1. **前端零侵入兼容**：不改动 `src/renderer/src/main.ts` 和 `styles.css`，即可无缝跑通全部 UI、图表、配额与交互；
2. **Windows 原生质感**：无边框圆角窗口 + Acrylic 毛玻璃（老系统优雅降级）+ 阴影 + 边缘缩放 + 顶栏拖拽；
3. **系统托盘常驻 + 单实例** + 关闭按钮 `×` 彻底退出 + 最小化按钮 `—` 隐藏到托盘；
4. **后台异步命令与并发去重**：扫盘与配额查询永不阻塞首屏动画和窗口渲染。

---

## 2. 计划新增 / 更新的文件清单

```text
src-tauri/
├── Cargo.toml                  # 接入 tauri v2（tray-icon, image-png）、tauri-plugin-single-instance；Windows/macOS 条件引入 window-vibrancy
├── build.rs                    # tauri_build::build()
├── tauri.conf.json             # 应用标识 local.tokenboxes.widget、frontendDist: "../dist/renderer"、devUrl: "http://127.0.0.1:1212"
├── capabilities/
│   └── default.json            # 最小权限集（仅主窗口 core:default）
├── icons/                      # 从 build/icon.png 生成：32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.ico
└── src/
    ├── main.rs                 # #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
    ├── lib.rs                  # Tauri Builder、IPC 命令、UsageScanCoordinator 去重、窗口创建、Acrylic、系统托盘
    └── bridge.js               # initialization_script：注入 window.widget + 顶栏 .topbar 拖拽监听
```

---

## 3. 核心设计要点（复核修正）

### 3.1 零侵入前端桥接（`src-tauri/src/bridge.js`）
通过 `WebviewWindowBuilder::initialization_script(include_str!("bridge.js"))` 在页面脚本运行前注入：
1. **注入 `window.widget`**（严格匹配 [types.d.ts](../../src/renderer/src/types.d.ts#L3-L11)）：
   - `minimize()` → `invoke("widget_minimize")`
   - `close()` → `invoke("widget_close")`
   - `setTheme(theme)` → `invoke("widget_set_theme", { theme })`
   - `getWeek()` → `invoke("widget_week")`
   - `getQuota(options)` → `invoke("widget_quota", { options })`
2. **顶栏拖拽桥接（已核对 [styles.css](../../src/renderer/src/styles.css#L569-L777) 实际选择器）**：
   - 实际可拖拽区域为 **`.topbar`**（非旧草稿中的 `.header`）；
   - 监听 `pointerdown`（仅主按键 `e.button === 0` 且 `!e.defaultPrevented`）：
     - 若触发源位于 `.topbar` 内，且**不在**任何交互/禁拖元素内（`button, a, input, select, textarea, [role="button"], [role="tab"], [contenteditable="true"], .window-controls, .droplet-segmented, .popover-backdrop, .toolbar, .sources, .toolbar-end, .dropdown-wrap, .refresh-combo, .popover`），且 `.card` 未处于 `.has-open-popover` 状态，则调用 `invoke("widget_start_dragging")`；
     - 忽略 `e.detail >= 2` 的双击拖拽，避免双击标题栏空白处意外最大化。
3. **不影响 Electron 与浏览器**：该脚本仅由 Tauri 注入（使用 `window.__TAURI_INTERNALS__.invoke`），Electron 和 `vite` 浏览器完全感知不到它的存在。

### 3.2 窗口规格与 Acrylic 毛玻璃
- **窗口参数**：
  - `width: 980`, `height: 720`, `minWidth: 760`, `minHeight: 560`
  - `decorations: false`（无系统原生标题栏）, `transparent: true`（配合 Acrylic）, `resizable: true`, `shadow: true`, `visible: false`
  - **首屏防闪烁展示**：在 `on_page_load(PageLoadEvent::Finished)` 时显示并聚焦主窗口（确保仅首次显示，不打断后续最小化隐藏到托盘），避免白屏闪动。
- **Windows 毛玻璃（`#[cfg(target_os = "windows")]`）**：
  - 使用 `window_vibrancy::apply_acrylic(&window, Some((0, 0, 0, 0)))`（失败时尝试 `apply_mica(&window, None)` 或静默回退透明背景，绝不阻断启动）。
  - `widget_set_theme` 同步调用 `window.set_theme(Some(Theme::Dark | Theme::Light))`，保持原生边框阴影与系统菜单配色一致。

### 3.3 系统托盘常驻 & 窗口生命周期
- **系统托盘**：
  - 启动即在系统托盘注册 TokenBoxes 图标（使用编译期内置 `icons/icon.png`）与提示文字 `"TokenBoxes"`。
  - **左键点击托盘**：
    - 窗口隐藏或最小化 → `show()` + `unminimize()` + `set_focus()` 瞬时唤出；
    - 窗口当前可见 → `hide()` 隐藏到托盘。
  - **右键托盘菜单**：
    - 「显示 / 隐藏窗口」
    - 「退出 TokenBoxes」→ 彻底退出 `app.exit(0)`。
- **窗口按钮语义**：
  - **点击 `×`（`widget_close`）**：**直接彻底退出整个应用**（`app.exit(0)`），不残留后台进程（已确认）。
  - **点击 `—`（`widget_minimize`）**：**隐藏到系统托盘**（`window.hide()`），任务栏不占位置，左键点托盘图标瞬时唤回（已确认）。
- **单实例保护**（已确认默认开启）：
  - 接入 `tauri-plugin-single-instance`（作为首个插件注册）：检测到已有实例运行时，直接 `show()` + `unminimize()` + `set_focus()` 唤醒已有主窗口。

### 3.4 IPC 后台异步与并发去重
- `widget_week`：通过 `UsageScanCoordinator`（复用与阶段 2 相同的 `tokio::sync::watch` + `Drop` 守卫模式）配合 `tokio::task::spawn_blocking(core::usage::run_scan)` 实现可取消安全的 in-flight 去重。
- `widget_quota`：直接复用阶段 2 已验证的 `core::quota::QuotaCoordinator`（`fetch_quota`），按 `(source, force)` 做 in-flight 去重（`cacheOnly: true` 直接读盘不排队）。

---

## 4. 验收标准

- [x] 从 [build/icon.png](../../build/icon.png) 生成完整 Tauri 图标集，`.ico` 包含 7 档常见 Windows 尺寸（16/24/32/48/64/128/256）
- [x] `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`（39 项单测 + 6 项对拍）、`cargo check --features custom-protocol` 全绿
- [x] `npm run typecheck && npm test && npm run build` 全绿
- [x] 验证 `git diff src/renderer/` 为空（零修改）
- [x] 独立 `flash` 子代理源码级核验 `tauri 2.13.1` / `wry` / `tao` / `window-vibrancy` / `single-instance` 并修复 P1/P2 问题（增加 1800ms 主线程首屏显示兜底、拖拽 `preventDefault()` 与锁恢复统一）
- [x] 提交本阶段 commit
