# TokenBoxes

[![Release](https://img.shields.io/github/v/release/lhe-hl/TokenBoxes?display_name=tag&style=flat-square)](https://github.com/lhe-hl/TokenBoxes/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue?style=flat-square)](https://github.com/lhe-hl/TokenBoxes/releases)
[![Tauri 2](https://img.shields.io/badge/Tauri%202-Rust-orange?logo=tauri&logoColor=white&style=flat-square)](https://v2.tauri.app/)
[![Website](https://img.shields.io/badge/官网-tokenboxes.netlify.app-10b981?style=flat-square)](https://tokenboxes.netlify.app)

**简体中文** | [English](./README.en.md)

**一款 Windows 桌面小组件：把本机 AI 编程工具的 Token 用量与实时账户配额，装进一张 5.5 MB 液态玻璃卡片。**

它只读取你电脑上已有的本地日志——Claude Code、Codex、Antigravity、Zcode、DeepSeek Harness、WorkBuddy 各家 CLI 干了多少活、烧了多少缓存、花了多少钱，一目了然；切到「用量情况」还能按需直查 Codex 与 Antigravity 的实时剩余配额与重置倒计时。1.0 起桌面端改用 Tauri 2 + Rust 原生重写，复用系统自带的 Edge WebView2，单个约 5.5 MB 的便携 exe 双击就能跑，不修改任何原始日志。

| 日光全景 · 浅色玻璃 | 暗夜全景 · Obsidian Mica |
| :---: | :---: |
| ![使用统计日光主题](website/assets/preview-light.jpg) | ![使用统计暗夜主题](website/assets/preview-dark.jpg) |

## 📸 新功能实机预览

### 实时账户配额（「用量情况」）

顶栏水滴胶囊一键切换至「用量情况」，直观展示 **Codex**（5 小时 / 7 天周窗口）与 **Antigravity**（Gemini Models / Claude and GPT models 分组）的剩余水位、精确重置倒计时与订阅档位：

| 用量情况 · 日光浅色 | 用量情况 · 暗夜 Mica |
| :---: | :---: |
| ![用量情况日光主题](website/assets/quota-light.jpg) | ![用量情况暗夜主题](website/assets/quota-dark.jpg) |

### 分模型每小时趋势 & 占比环形图

多条平滑曲线对比主力模型在 0–23 时的真实消耗脉冲，悬停弹出按用量降序排列的模型明细，下方环形图与右侧列表双向联动高亮：

| 分模型趋势与环形图 · 日光浅色 | 分模型趋势与环形图 · 暗夜 Mica |
| :---: | :---: |
| ![分模型趋势日光主题](website/assets/model-trends-light.jpg) | ![分模型趋势暗夜主题](website/assets/model-trends-dark.jpg) |

### 年度热力图 + 全量模型占比总览

自动剥离思考等级（High / XHigh 等）与别名，将同一模型的消耗归一化统计；默认展示前 5 主力模型，一键展开全部 40+ 模型明细：

![近一年热力图与全量模型占比总览](website/assets/model-overview.jpg)

<details>
<summary>展开查看更多经典实机视图（单日每小时脉冲 / 多日趋势 / 自定义日历区间）</summary>

<br />

| 单日每小时脉冲（0–23 时） | 多日连续趋势（近 7 / 14 / 30 天） | 自定义日历区间拖选 |
| :---: | :---: | :---: |
| ![每小时用量曲线](website/assets/chart-hourly.jpg) | ![每日用量趋势](website/assets/chart-daily.jpg) | ![自定义日历选择](website/assets/calendar-picker.jpg) |

</details>

## ✨ 功能

- **六个来源一键切换**：Claude Code / Codex / Antigravity / Zcode / DeepSeek Harness / WorkBuddy，或看全部汇总
- **按模型细分**：下拉选择单个模型，按当前视图的活跃用量排序；自动合并同一模型的思考等级和别名
- **灵活的日期范围**：今天 / 近 7 天 / 近 14 天 / 近 30 天 / 全部历史，或日历上拖选任意区间
- **核心指标**：真实消耗（新输入 / 输出 / 缓存写入 / 缓存命中）、缓存命中率、按模型定价估算的成本
- **多维图表与明细**：总用量每小时折线 / 每日趋势 / 年度热力图（四分位分 5 档深浅）、分模型每小时趋势折线、模型占比环形图与明细列表
- **配额查询（「用量情况」）**：顶栏水滴胶囊切到「用量情况」即可查看 Codex 和 Antigravity 的实时配额与重置倒计时，按需拉取、带 5 分钟本地缓存、离线快照兜底与 API Key 中性识别
- **增量扫描 + 本地账本**：文件没变直接走缓存，原始日志被清理后历史数据依然保留；从旧版 0.x 升级会直接读取原账本
- **液态玻璃界面 & 托盘常驻**：环境光场底色、指针跟随高光、清透高亮水晶工具栏、浅色 / 深色主题切换；支持最小化到系统托盘，默认单实例防重复打开

## 📊 数据来源与统计口径

应用扫描以下本机文件（均可通过环境变量重定向）：

| 来源 | 读取位置 | 覆盖变量 | 实时配额 |
| --- | --- | --- | :---: |
| Claude Code | `~/.claude/projects/**/*.jsonl` | `CLAUDE_CONFIG_DIR` | — |
| Codex | `~/.codex/sessions/**/*.jsonl` | `CODEX_HOME` | 支持 |
| Antigravity | `~/.gemini/antigravity*/conversations/**/*.db` | — | 支持 |
| Zcode | `~/.zcode/cli/db/db.sqlite`（`model_usage` 表） | — | — |
| DeepSeek Harness | `~/.dsh/sessions/session.v*.jsonl(.zstd)`，支持 zstd 压缩日志 | `DSH_HOME` | — |
| WorkBuddy | `~/.workbuddy/projects/**/*.jsonl`（兼容 `~/.workbuddy-ai`） | `WORKBUDDY_CONFIG_DIR` | — |

**为什么有四种输入**：各家的 `input_tokens` 都把缓存部分算在内，直接求和会重复计费口径。TokenBoxes 把它拆成三块——`新输入`（真正发给模型的）、`缓存命中`（读缓存的）、`缓存写入`（写缓存的），`真实消耗 = 新输入 + 缓存写入 + 缓存命中 + 输出`，缓存命中率 = 缓存命中 ÷ 全部输入。

**成本怎么算的**：定价参考各模型官方公布的每百万 token 单价（内置 `scripts/model-prices.json` 250 个模型价格表）；没配定价的模型显示「未定价」。

## 🔒 隐私

- 用量统计纯读本地文件，**不上传数据、不联网**；只有切到「用量情况」页时，才会通过本机已装好的 `codex.exe app-server` / `agy` CLI 查配额，**绝不读取本地账号密码或 `auth.json` 凭据**
- 聚合账本和配额缓存放在 `%LOCALAPPDATA%\TokenBoxes\`（`usage-ledger.json`、`quota-cache.json`，可用 `TOKENBOXES_DATA_DIR` 重定向），删除即彻底清零
- 不写入、不修改任何原始日志

## 📥 下载使用

到 [Releases](https://github.com/lhe-hl/TokenBoxes/releases) 下载最新版便携 exe（如 `TokenBoxes-1.0.0.exe`，约 5.5 MB），**双击即可运行**，无需安装、不写注册表（依赖 Windows 10/11 系统自带的 Edge WebView2，一般已预装）。更多图文介绍也可访问官网 [tokenboxes.netlify.app](https://tokenboxes.netlify.app)。

> 首次运行时 Windows SmartScreen 可能提示「已保护你的电脑」——这是无代码签名应用的正常现象，点「更多信息 → 仍要运行」即可。介意的话可以核对 Release 里的 `SHA256SUMS.txt` 或自行从源码构建。

## 🤖 让你的 AI 助手一键部署

不想手动下载？把下面这句话直接发给你的 AI 助手（豆包、DeepSeek、通义、Cursor、Claude Code、Codex 等均可），它就能帮你完成下载、运行甚至本地调试：

```
帮我部署 TokenBoxes：从 https://github.com/lhe-hl/TokenBoxes/releases 下载最新的便携版
exe 并运行；如果你有命令行权限，也可以 clone 该仓库到本地后 npm install && npm run dev 启动开发版。
仓库 README 里有前端调试和 Rust 桌面端的完整构建说明。
```

有命令行权限的 Agent（如 CLI 编程助手）也可以直接一条命令拉起前端调试版：

```bash
git clone https://github.com/lhe-hl/TokenBoxes.git && cd TokenBoxes && npm install && npm run dev
```

## 🧰 本地开发

如果只改前端页面和样式，只需要 Windows + Node.js ≥ 22.5（内置 `node:sqlite`），不用装 Rust 也能直接跑：

```bash
git clone https://github.com/lhe-hl/TokenBoxes.git
cd TokenBoxes
npm install
npm run dev
```

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 前端开发模式：Vite（1212 端口）+ Electron 窗口 |
| `npm run typecheck` | TypeScript 严格类型检查 |
| `npm test` | Node 扫描与配额回归测试 |
| `npm run build` | 构建渲染层到 `dist/renderer` |

如果本机装了 Rust（stable + MSVC 工具链），构建完前端就能直接编 1.0 的 Tauri 2 桌面端：

```bash
npm run build
cd src-tauri
cargo test
cargo build --release --features custom-protocol
```

构建好的单文件 exe 在 `src-tauri/target/release/tokenboxes.exe`。旧版 Electron 打包命令 `npm run dist` 仍保留用于 0.x 维护。

## 📦 发布新版本

同步更新 `src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 里的版本号（跑一次 `cargo check` 同步 `Cargo.lock`），合并到 `master` 后打 `v1.*` 标签推送：

```bash
git tag -a v1.0.0 -m "v1.0.0"
git push origin master --tags
```

推送 `v1.*` 标签后，GitHub Actions 会自动跑测试、编译单文件便携 exe 和 `SHA256SUMS.txt`，直接发布到 [Releases](https://github.com/lhe-hl/TokenBoxes/releases)（旧版 0.x 仍走 `v0.*` 标签）。

## 🗂 项目结构

```
src-tauri/           Tauri 2 + Rust 桌面端（1.0+ 正式版）
  src/lib.rs               窗口、毛玻璃材质、托盘与单实例、IPC 命令
  src/bridge.js            把前端 window.widget 调用转接到 Tauri IPC
  src/core/usage/          六来源并行扫描（含 protobuf 解码、zstd 解压、SQLite）
  src/core/quota/          Codex / Antigravity 配额查询与本地缓存
  src/core/ledger.rs       增量账本（与旧版 Schema v1 互通）
  src/core/pricing.rs      内嵌模型定价表（读取 scripts/model-prices.json）
src/renderer/src/    渲染层（原生 TS + DOM，无框架，两套桌面壳共用）
  main.ts                  界面渲染与交互状态
  usage-chart.ts           ECharts 总用量折线 / 热力图
  model-charts.ts          分模型趋势折线与模型占比环形图
  quota.ts                 「用量情况」配额页
  tokens.ts                统计口径、模型归一化与格式化
scripts/             Node 版扫描 / 配额脚本与定价规则（开发调试及对照测试基准）
electron/            旧版 0.x Electron 壳（用于本地预览前端与 0.x 维护）
website/             官网静态页与实机截图资源（Netlify 部署）
docs/                架构迁移文档与历史资源
```

## 🧱 技术栈

[Tauri 2](https://v2.tauri.app/) · [Rust](https://www.rust-lang.org/) · [Vite 7](https://vite.dev/) · TypeScript（strict）· [ECharts 6](https://echarts.apache.org/) · GitHub Actions

桌面端在 Windows 上用 WebView2 渲染 `src/renderer/`，通过 Tauri IPC 调 Rust 后端读日志和查配额；`electron/` 目录目前留作无 Rust 环境下的前端调试和 0.x 维护。

## ❓ FAQ

**从旧版 0.x 升级到 1.0，原来的历史数据会丢吗？**
不会。1.0 沿用同一个 `%LOCALAPPDATA%\TokenBoxes\usage-ledger.json` 账本格式，直接双击新版就能接着统计。

**点右上角最小化和关闭有什么区别？**
点 `—` 会缩到系统托盘后台常驻，左键点托盘图标就能唤回来；点 `×` 或按 `Alt+F4` 会彻底退出进程，不留后台。

**为什么我的某个来源显示「未检测到本地记录」？**
该工具的日志目录不存在（没装过或没产生过会话），属正常状态。

**历史日志被工具自动清理了，数据会丢吗？**
不会。扫描采用增量账本：文件消失时其历史并入归档，既不丢也不重复计数。

**会出 Mac / Linux 版吗？**
窗口材质（亚克力）和各来源日志路径目前都按 Windows 设计，暂无跨平台计划。

**成本数字和官方账单对不上？**
估算基于本地日志与各模型官方公布的单价，缓存折扣口径可能与平台账单略有出入，仅供参考。
