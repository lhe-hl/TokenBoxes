# TokenBoxes

Windows 桌面小组件：统计本机各 AI 编程工具的 token 用量。

自动读取这些工具的本地记录（不上传任何数据）：

| 来源 | 读取位置 |
| --- | --- |
| Claude Code | `~/.claude/projects/**/*.jsonl` |
| Codex | `~/.codex/sessions/**/*.jsonl` |
| Antigravity | `~/.gemini/antigravity*/conversations/**/*.db` |
| Zcode | `~/.zcode/cli/db/db.sqlite` |

聚合结果持久化在 `%LOCALAPPDATA%\TokenBoxes\usage-ledger.json`，按天 / 模型查看，支持缓存命中率统计。

## 下载使用

到 [Releases](https://github.com/lhe-hl/TokenBoxes/releases) 页面下载便携版 exe（`TokenBoxes x.x.x.exe`），双击即可运行，无需安装。

## 本地开发

需要 Node.js ≥ 22.5：

```bash
npm install
npm run dev
```

## 本地打包

```bash
npm run dist
```

产物在 `out/` 目录下（便携版单文件 exe）。

## 发布新版本

合并到 master 后打 tag 并推送，GitHub Actions 会自动构建并把 exe 挂到 Releases：

```bash
git tag v0.1.1
git push origin v0.1.1
```
