# TokenBoxes

[![Release](https://img.shields.io/github/v/release/lhe-hl/TokenBoxes?display_name=tag&style=flat-square)](https://github.com/lhe-hl/TokenBoxes/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue?style=flat-square)](https://github.com/lhe-hl/TokenBoxes/releases)
[![Electron](https://img.shields.io/badge/Electron-39-9feaf9?logo=electron&logoColor=9feaf9&style=flat-square)](https://www.electronjs.org/)

**一款 Windows 桌面小组件：把本机 AI 编程工具的 token 用量装进一张玻璃卡片。**

它只读取你电脑上已有的本地日志——Claude Code、Codex、Antigravity、Zcode、DeepSeek Harness、WorkBuddy 各家 CLI 干了多少活、烧了多少缓存、花了多少钱，一目了然。不需要登录，不需要联网，不修改任何原始日志。

| 浅色主题 · 每日用量热力图 | 深色主题 · 每小时用量趋势 |
| :---: | :---: |
| ![浅色主题](docs/preview-light.png) | ![深色主题](docs/preview-dark.png) |

## ✨ 功能

- **六个来源一键切换**：Claude Code / Codex / Antigravity / Zcode / DeepSeek Harness / WorkBuddy，或看全部汇总
- **按模型细分**：下拉选择单个模型，按当前视图的活跃用量排序
- **灵活的日期范围**：今天 / 近 7 天 / 近 14 天 / 近 30 天 / 全部历史，或日历上拖选任意区间
- **核心指标**：真实消耗（新输入 / 输出 / 缓存写入 / 缓存命中）、缓存命中率、按模型定价估算的成本
- **两种图表**：短区间看每小时折线，长区间自动切每日热力图（按当前视图四分位分 5 档深浅）
- **增量扫描 + 本地账本**：文件没变直接用缓存，几万条日志也能秒级刷新；原始日志被清理后历史数据依然保留
- **液态玻璃界面**：环境光场底色、指针跟随高光、棱镜开场动画，浅色 / 深色主题随系统或手动切换

## 📊 数据来源与统计口径

应用扫描以下本机文件（均可通过环境变量重定向）：

| 来源 | 读取位置 | 覆盖变量 |
| --- | --- | --- |
| Claude Code | `~/.claude/projects/**/*.jsonl` | `CLAUDE_CONFIG_DIR` |
| Codex | `~/.codex/sessions/**/*.jsonl` | `CODEX_HOME` |
| Antigravity | `~/.gemini/antigravity*/conversations/**/*.db` | — |
| Zcode | `~/.zcode/cli/db/db.sqlite`（`model_usage` 表） | — |
| DeepSeek Harness | `~/.dsh/sessions/session.v*.jsonl(.zstd)`，支持 zstd 压缩日志 | `DSH_HOME` |
| WorkBuddy | `~/.workbuddy/projects/**/*.jsonl`（兼容 `~/.workbuddy-ai`） | `WORKBUDDY_CONFIG_DIR` |

**为什么有四种输入**：各家的 `input_tokens` 都把缓存部分算在内，直接求和会重复计费口径。TokenBoxes 把它拆成三块——`新输入`（真正发给模型的）、`缓存命中`（读缓存的）、`缓存写入`（写缓存的），`真实消耗 = 新输入 + 缓存写入 + 缓存命中 + 输出`，缓存命中率 = 缓存命中 ÷ 全部输入。

**成本怎么算的**：定价参考各模型官方公布的每百万 token 单价；没配定价的模型显示「未定价」。

## 🔒 隐私

- 只读本地文件，**不上传任何数据，也不发起任何网络请求**
- 聚合结果缓存在 `%LOCALAPPDATA%\TokenBoxes\usage-ledger.json`（可用 `TOKENBOXES_DATA_DIR` 重定向），删除即彻底清零
- 不写入、不修改任何原始日志

## 📥 下载使用

到 [Releases](https://github.com/lhe-hl/TokenBoxes/releases) 下载最新版便携 exe（如 `TokenBoxes-0.1.1.exe`），**双击即可运行**，无需安装、不写注册表。

> 首次运行时 Windows SmartScreen 可能提示「已保护你的电脑」——这是无代码签名应用的正常现象，点「更多信息 → 仍要运行」即可。介意的话可以自行校验后使用。

## 🤖 让你的 AI 助手一键部署

不想手动下载？把下面这句话直接发给你的 AI 助手（豆包、DeepSeek、通义、Cursor、Claude Code、Codex 等均可），它就能帮你完成下载、运行甚至开发调试：

```
帮我部署 TokenBoxes：从 https://github.com/lhe-hl/TokenBoxes/releases 下载最新的便携版
exe 并运行；如果你有命令行权限，也可以 clone 该仓库到本地后 npm install && npm run dev 启动开发版。
仓库 README 里有完整的开发与打包说明（npm run dist 可自行打包便携 exe）。
```

有命令行权限的 Agent（如 CLI 编程助手）也可以直接一条命令拉起开发版：

```bash
git clone https://github.com/lhe-hl/TokenBoxes.git && cd TokenBoxes && npm install && npm run dev
```

## 🧰 本地开发

要求：Windows + Node.js ≥ 22.5（需要内置 `node:sqlite`）。

```bash
git clone https://github.com/lhe-hl/TokenBoxes.git
cd TokenBoxes
npm install
npm run dev
```

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式：Vite 开发服务（1212 端口）+ Electron 窗口 |
| `npm run typecheck` | TypeScript 严格类型检查 |
| `npm test` | 单元测试（扫描解析与增量账本逻辑） |
| `npm run build` | 构建渲染层到 `dist/renderer` |
| `npm run dist` | 一键打包便携版 exe 到 `out/` |

## 📦 发布新版本

```bash
npm version minor          # 例如 0.1.1 -> 0.2.0，产生 commit
git push origin master --tags
```

推送 `v*` 标签后 GitHub Actions 自动构建（typecheck → 测试 → vite build → electron-builder），产物挂到 Releases 的 **Draft** 里，去 [Releases 页面](https://github.com/lhe-hl/TokenBoxes/releases) 确认无误后点 Publish 即可公开发布。

## 🗂 项目结构

```
electron/        主进程与 preload（窗口、IPC 数据通道）
scripts/         扫描与账本（纯 Node，可独立测试）
  scan-usage.mjs       六来源扫描与解析（含 protobuf 手解码、zstd 解压）
  usage-ledger.mjs     增量账本：缓存、归档、原子写入
  model-pricing.mjs    模型定价读取（官方单价）
src/renderer/    渲染层（原生 TS + DOM，无框架）
  main.ts              界面渲染与交互状态
  usage-chart.ts       ECharts 折线 / 热力图
  tokens.ts            统计口径与格式化
website/         官网静态页（Netlify 部署）
docs/            README 截图
```

## 🧱 技术栈

[Electron 39](https://www.electronjs.org/) · [Vite 7](https://vite.dev/) · TypeScript（strict）· `node:sqlite` · [ECharts 6](https://echarts.apache.org/) · [electron-builder](https://www.electron.build/)（portable 目标）· GitHub Actions

渲染进程与数据通道通过 IPC 隔离（`contextIsolation` + `sandbox` 开启，无 `nodeIntegration`）；扫描逻辑跑在主进程内，开发时也可直接 `node scripts/scan-usage.mjs` 输出 JSON 调试。

## ❓ FAQ

**为什么我的某个来源显示「未检测到本地记录」？**
该工具的日志目录不存在（没装过或没产生过会话），属正常状态。

**历史日志被工具自动清理了，数据会丢吗？**
不会。扫描采用增量账本：文件消失时其历史并入归档，既不丢也不重复计数。

**会出 Mac / Linux 版吗？**
窗口材质（亚克力）和各来源日志路径目前都按 Windows 设计，暂无跨平台计划。

**成本数字和官方账单对不上？**
估算基于本地日志与各模型官方公布的单价，缓存折扣口径可能与平台账单略有出入，仅供参考。
