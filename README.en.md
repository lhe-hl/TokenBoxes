# TokenBoxes

[![Release](https://img.shields.io/github/v/release/lhe-hl/TokenBoxes?display_name=tag&style=flat-square)](https://github.com/lhe-hl/TokenBoxes/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue?style=flat-square)](https://github.com/lhe-hl/TokenBoxes/releases)
[![Tauri 2](https://img.shields.io/badge/Tauri%202-Rust-orange?logo=tauri&logoColor=white&style=flat-square)](https://v2.tauri.app/)
[![Website](https://img.shields.io/badge/website-tokenboxes.netlify.app-10b981?style=flat-square)](https://tokenboxes.netlify.app)

[简体中文](./README.md) | **English**

**A lightweight Windows desktop widget that brings your local AI coding tools' token usage and live account quotas into a single 5.5 MB liquid-glass card.**

TokenBoxes reads only the logs already stored on your machine—giving you a clear view of how many tokens **Claude Code**, **Codex**, **Antigravity**, **Zcode**, **DeepSeek Harness**, and **WorkBuddy** have consumed, how much cache they hit, and what the estimated cost is. Switch to the **Quota** tab to inspect live remaining windows and reset countdowns for **Codex** and **Antigravity** on demand. Rewritten from the ground up in **Tauri 2 + Rust** starting with v1.0, it reuses Windows' built-in Edge WebView2, ships as a ~5.5 MB single-file portable `.exe`, and never modifies any source log.

| Daylight Overview · Light Glass | Night Overview · Obsidian Mica |
| :---: | :---: |
| ![Usage Overview Light Theme](website/assets/preview-light.jpg) | ![Usage Overview Dark Theme](website/assets/preview-dark.jpg) |

## 📸 Screenshots

### Real-Time Account Quota

Toggle the top water-droplet pill to switch from Usage Stats to **Account Quota**, showing 5-hour and weekly quota levels, exact reset countdowns, and subscription tiers for **Codex** and **Antigravity** (grouped by Gemini Models and Claude & GPT models):

| Account Quota · Light Theme | Account Quota · Dark Mica |
| :---: | :---: |
| ![Account Quota Light Theme](website/assets/quota-light.jpg) | ![Account Quota Dark Theme](website/assets/quota-dark.jpg) |

### Per-Model Hourly Trends & Share Donut

Compare hourly spikes across your active models from 00:00 to 23:00 with sorted hover breakdowns, paired with an interactive donut chart and model list that highlight in sync:

| Per-Model Trends & Donut · Light Theme | Per-Model Trends & Donut · Dark Mica |
| :---: | :---: |
| ![Per-Model Trends Light Theme](website/assets/model-trends-light.jpg) | ![Per-Model Trends Dark Theme](website/assets/model-trends-dark.jpg) |

### Annual Heatmap & Full Model Breakdown

Automatically strips reasoning effort tiers (e.g., `High`, `XHigh`) and aliases to normalize model variants, displaying the top 5 models by default with one-click expansion across all 40+ normalized models:

![Annual Heatmap and Full Model Breakdown](website/assets/model-overview.jpg)

<details>
<summary>Show more classic views (Single-day hourly pulse / Multi-day trend / Custom calendar range picker)</summary>

<br />

| Single-Day Hourly Pulse (0–23h) | Multi-Day Trend (7 / 14 / 30 Days) | Custom Calendar Range Picker |
| :---: | :---: | :---: |
| ![Hourly Usage Curve](website/assets/chart-hourly.jpg) | ![Daily Usage Trend](website/assets/chart-daily.jpg) | ![Calendar Range Picker](website/assets/calendar-picker.jpg) |

</details>

## ✨ Features

- **Six Sources, One Click**: Switch seamlessly between Claude Code, Codex, Antigravity, Zcode, DeepSeek Harness, WorkBuddy, or view the combined total
- **Per-Model Drill-Down**: Filter by any individual model ordered by active usage; automatically merges reasoning-level suffixes and aliases
- **Flexible Date Ranges**: Today, Last 7 / 14 / 30 Days, All Time, or drag-select any custom range on the built-in calendar picker
- **Core Metrics**: Actual token consumption (Fresh Input / Output / Cache Write / Cache Read), Cache Hit Rate, and estimated cost based on bundled model pricing
- **Multi-Dimensional Charts**: Total hourly curve, daily trend line, 5-level quantile annual heatmap, per-model hourly trend lines, and interactive model-share donut chart
- **On-Demand Account Quota**: Check live Codex and Antigravity remaining quotas and reset timers with a 5-minute local cache, manual refresh, offline snapshot fallback, and neutral API Key mode detection
- **Incremental Scan + Persistent Ledger**: Unchanged files hit cache instantly; historical data stays intact even after tools rotate or delete old logs, with seamless upgrade from v0.x ledgers
- **Liquid-Glass Desktop UX & System Tray**: Ambient light field, pointer-following sheen, crystal glass toolbar pills, light/dark themes, minimize-to-tray background residency, and single-instance protection

## 📊 Data Sources & Accounting

TokenBoxes scans the following local paths (all overridable via environment variables):

| Source | Local Path | Override Env Var | Live Quota |
| --- | --- | --- | :---: |
| Claude Code | `~/.claude/projects/**/*.jsonl` | `CLAUDE_CONFIG_DIR` | — |
| Codex | `~/.codex/sessions/**/*.jsonl` | `CODEX_HOME` | Supported |
| Antigravity | `~/.gemini/antigravity*/conversations/**/*.db` | — | Supported |
| Zcode | `~/.zcode/cli/db/db.sqlite` (`model_usage` table) | — | — |
| DeepSeek Harness | `~/.dsh/sessions/session.v*.jsonl(.zstd)` (zstd-compressed logs supported) | `DSH_HOME` | — |
| WorkBuddy | `~/.workbuddy/projects/**/*.jsonl` (also supports `~/.workbuddy-ai`) | `WORKBUDDY_CONFIG_DIR` | — |

**Why four token categories?** Most providers include cached tokens inside `input_tokens`, so summing fields naively double-counts usage. TokenBoxes separates input into **Fresh Input** (newly sent to the model), **Cache Read**, and **Cache Write**:

- `Actual Tokens = Fresh Input + Cache Write + Cache Read + Output`
- `Cache Hit Rate = Cache Read / (Fresh Input + Cache Write + Cache Read)`

**How cost is estimated**: Pricing is derived from official published per-million-token rates bundled in `scripts/model-prices.json` (250 models). Models without bundled pricing are labeled as unpriced.

## 🔒 Privacy

- Usage statistics are **100% local and offline**—no telemetry, no uploads, and no outbound network requests. Only when you explicitly switch to the **Quota** view does TokenBoxes invoke your locally installed `codex.exe app-server` or `agy` CLI—**it never reads passwords or `auth.json` credentials**
- The aggregated ledger and quota cache live in `%LOCALAPPDATA%\TokenBoxes\` (`usage-ledger.json` and `quota-cache.json`, redirectable via `TOKENBOXES_DATA_DIR`); delete that folder to wipe all local state cleanly
- Original tool logs and databases are strictly opened read-only and never modified

## 📥 Download & Usage

Download the latest portable executable (e.g., `TokenBoxes-1.0.0.exe`, ~5.5 MB) from [Releases](https://github.com/lhe-hl/TokenBoxes/releases) and **double-click to run**—no installer and no registry writes required (uses the Edge WebView2 runtime pre-installed on Windows 10/11). You can also visit the project website at [tokenboxes.netlify.app](https://tokenboxes.netlify.app).

> On first launch, Windows SmartScreen may show "Windows protected your PC"—this is normal for unsigned open-source binaries. Click **More info → Run anyway** to proceed, or verify `SHA256SUMS.txt` from the release assets / build directly from source.

## 🤖 One-Click Setup with Your AI Assistant

Prefer not to download manually? Paste this prompt into your AI assistant (Cursor, Claude Code, Codex, DeepSeek, etc.) and let it download, launch, or run the dev build for you:

```
Set up TokenBoxes for me: download and run the latest portable Windows .exe from
https://github.com/lhe-hl/TokenBoxes/releases. If you have terminal access, you can also
clone the repository locally and run `npm install && npm run dev` for the development build.
Full frontend debugging and Rust/Tauri desktop build instructions are in the README.
```

Coding agents with shell access can launch the frontend dev preview in one line:

```bash
git clone https://github.com/lhe-hl/TokenBoxes.git && cd TokenBoxes && npm install && npm run dev
```

## 🧰 Local Development

To iterate on the UI and styles, you only need Windows + **Node.js ≥ 22.5** (built-in `node:sqlite`)—no Rust toolchain required:

```bash
git clone https://github.com/lhe-hl/TokenBoxes.git
cd TokenBoxes
npm install
npm run dev
```

| Command | Description |
| --- | --- |
| `npm run dev` | Frontend dev mode: Vite (port 1212) + Electron window |
| `npm run typecheck` | Strict TypeScript type checking |
| `npm test` | Node usage scanner & quota regression tests |
| `npm run build` | Build renderer bundle into `dist/renderer` |

With **Rust** (`stable` + MSVC toolchain) installed, build the native v1.0 Tauri 2 desktop binary after building the renderer:

```bash
npm run build
cd src-tauri
cargo test
cargo build --release --features custom-protocol
```

The compiled single-file executable is written to `src-tauri/target/release/tokenboxes.exe`. The legacy Electron packaging script (`npm run dist`) remains available for v0.x maintenance.

## 📦 Releasing a New Version

Update the version number in both `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` (run `cargo check` once to sync `Cargo.lock`), merge into `master`, and push a `v1.*` tag:

```bash
git tag -a v1.0.0 -m "v1.0.0"
git push origin master --tags
```

Pushing a `v1.*` tag triggers GitHub Actions to run tests, compile the portable single-file `.exe`, generate `SHA256SUMS.txt`, and publish them to [Releases](https://github.com/lhe-hl/TokenBoxes/releases) (legacy `v0.*` tags still trigger the Electron workflow).

## 🗂 Project Structure

```
src-tauri/           Tauri 2 + Rust desktop runtime (v1.0+ release)
  src/lib.rs               Window, Mica/Acrylic vibrancy, tray, single-instance & IPC commands
  src/bridge.js            Adapts frontend `window.widget` calls to Tauri IPC
  src/core/usage/          Parallel 6-source scanner (protobuf decoding, zstd, read-only SQLite)
  src/core/quota/          Codex / Antigravity quota queries & local TTL cache
  src/core/ledger.rs       Incremental ledger (100% compatible with v0.x Schema v1)
  src/core/pricing.rs      Bundled model pricing table (reads `scripts/model-prices.json`)
src/renderer/src/    Renderer UI (vanilla TypeScript + DOM, shared across both shells)
  main.ts                  Layout rendering & interactive state
  usage-chart.ts           ECharts total usage line chart & annual heatmap
  model-charts.ts          Per-model hourly trend chart & model-share donut chart
  quota.ts                 Account Quota tab view
  tokens.ts                Token accounting formulas, model normalization & formatting
scripts/             Node scanner / quota scripts & pricing table (dev & parity test baseline)
electron/            Legacy v0.x Electron shell (used for Rust-free UI preview & v0.x maintenance)
website/             Static marketing website & screenshot assets (deployed on Netlify)
docs/                Migration guides & documentation assets
```

## 🧱 Tech Stack

[Tauri 2](https://v2.tauri.app/) · [Rust](https://www.rust-lang.org/) · [Vite 7](https://vite.dev/) · TypeScript (strict) · [ECharts 6](https://echarts.apache.org/) · GitHub Actions

On Windows, the desktop app renders `src/renderer/` inside Edge WebView2 and invokes the Rust backend over Tauri IPC for parallel log scanning and on-demand quota queries. The `electron/` directory is retained for Rust-free local UI iteration and v0.x maintenance.

## ❓ FAQ

**Will upgrading from v0.x to v1.0 erase my historical usage data?**
No. v1.0 reads and writes the exact same `%LOCALAPPDATA%\TokenBoxes\usage-ledger.json` schema—just double-click the new `.exe` and continue seamlessly.

**What is the difference between clicking Minimize and Close?**
Clicking `—` hides the window to the system tray (left-click the tray icon to restore it instantly). Clicking `×` or pressing `Alt+F4` exits the process completely with no background process left behind.

**Why does a source show "No local records detected"?**
That tool's log directory does not exist on your machine yet (either not installed or no sessions recorded). This is completely normal.

**Will my stats disappear if a CLI tool rotates or cleans up old logs?**
No. TokenBoxes maintains an incremental ledger: when an underlying log file disappears, its historical usage is folded into the archive so nothing is lost or double-counted.

**Are macOS or Linux builds planned?**
Window vibrancy materials and local log path discovery are currently tailored specifically for Windows, with no cross-platform release planned at this time.

**Why doesn't the estimated cost match my official provider invoice exactly?**
Costs are estimated from local logs using published per-million-token pricing; provider-specific cache discounts, promotional credits, or billing rounding may cause slight differences. Treat the cost figure as a reference estimate.
