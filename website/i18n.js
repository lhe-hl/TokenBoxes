(() => {
  const LANG_KEY = "tokenboxes-site-lang-v1";

  const LANG_OPTIONS = [
    { id: "zh-CN", label: "简体中文", short: "中文" },
    { id: "en", label: "English", short: "EN" }
  ];

  function normalizeLocale(raw) {
    if (typeof raw !== "string") return "";
    const v = raw.trim().toLowerCase();
    if (v === "en" || v.startsWith("en-")) return "en";
    if (v === "zh" || v.startsWith("zh-")) return "zh-CN";
    return "";
  }

  function resolveInitialLocale() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = normalizeLocale(params.get("lang"));
      if (fromUrl) return fromUrl;
    } catch {
      /* ignore */
    }
    try {
      const saved = window.localStorage.getItem(LANG_KEY);
      if (saved === "en" || saved === "zh-CN") return saved;
    } catch {
      /* ignore */
    }
    const nav =
      (typeof navigator !== "undefined" &&
        (navigator.language || (navigator.languages && navigator.languages[0]))) ||
      "zh-CN";
    return /^zh\b/i.test(nav) ? "zh-CN" : "en";
  }

  const TEXT = {
    "zh-CN": {
      "meta.title": "TokenBoxes — 本地 AI Token 用量与配额桌面液态玻璃小组件",
      "meta.description":
        "TokenBoxes v1.0.0 基于 Tauri 2 + Rust 原生重构，仅约 5.5 MB 单文件便携运行。自动聚合 6 大本机 AI 编程工具的 Token 用量、模型占比与离线成本估算，并支持按需查看 Codex 与 Antigravity 实时账户配额。",
      "nav.aria": "主导航",
      "nav.showcase": "实机预览",
      "nav.quota": "账户配额",
      "nav.visuals": "多维图表",
      "nav.sources": "六大来源",
      "nav.accounting": "统计口径",
      "nav.download": "下载部署",
      "nav.langAria": "切换网页语言",
      "nav.langHeading": "网页语言",
      "nav.themeAria": "切换日光 / 暗夜主题",
      "nav.githubAria": "打开 GitHub 仓库",
      "nav.releases": "Releases",

      "hero.pillPrefix": "全新",
      "hero.pillSuffix": " · Tauri 2 + Rust 原生重构，便携版仅 5.5 MB，新增实时配额与分模型图表",
      "hero.titleLine1": "本机 AI Token 用量与实时配额，",
      "hero.titleAccent": "装进一张 5.5 MB 液态玻璃",
      "hero.subtitleHtml":
        "用 Rust 并行扫描电脑上已有的 6 款 AI 编程工具日志——<strong>Claude Code</strong>、<strong>Codex</strong>、<strong>Antigravity</strong>、<strong>Zcode</strong>、<strong>DeepSeek Harness</strong> 与 <strong>WorkBuddy</strong>；还能按需一眼看清 <strong>Codex</strong> 与 <strong>Antigravity</strong> 的 5 小时及每周剩余配额。",
      "hero.ctaDownload": "下载 Windows 便携版",
      "hero.ctaAiDeploy": "让 AI 助手一键部署",
      "hero.ctaReleases": "查看 Releases",
      "hero.factsAria": "核心保障",
      "hero.fact1": "Rust + Tauri 2 单文件秒开 · 托盘常驻与单实例唤回",
      "hero.fact2": "增量账本自动归档 · 0.x 升级无缝继承全部历史",
      "hero.fact3": "统计纯本地离线 · 配额零凭据按需直查",

      "showcase.switcherAria": "实机主题切换",
      "showcase.tabLight": "日光全景 · 浅色玻璃",
      "showcase.tabDark": "暗夜全景 · Obsidian Mica",
      "showcase.zoomChip": "点击 0.20s 原位放大细看",
      "showcase.stageAria": "点击原位放大查看实机高清截图",
      "showcase.altLight":
        "TokenBoxes 浅色日光主题全窗实机截图，显示水滴胶囊双视图、六大来源图标、55.28 亿累计用量与近一年五档热力图",
      "showcase.altDark":
        "TokenBoxes 深色暗夜主题全窗实机截图，显示 Obsidian Mica 玻璃质感、双视图胶囊与五档热力图",

      "quota.kicker": "v1.0.0 全新「用量情况」视图",
      "quota.title": "账户还剩多少额度，切一下胶囊就看清",
      "quota.descHtml":
        "顶栏水滴胶囊一键从「使用统计」切至「用量情况」：实时掌握 <strong>Codex</strong> 与 <strong>Antigravity</strong> 的 5 小时与每周窗口水位、精确重置倒计时与订阅档位。",
      "quota.switcherAria": "切换配额页浅色或深色截图",
      "quota.tabLight": "日光浅色",
      "quota.tabDark": "暗夜 Mica",
      "quota.zoomChip": "点击放大",
      "quota.stageAria": "点击原位放大查看用量情况实机截图",
      "quota.altLight":
        "TokenBoxes 用量情况浅色实机截图：展示 Codex Plus 5 小时 46% 剩余、7 天 92% 剩余，以及 Antigravity 双分组实时配额",
      "quota.altDark":
        "TokenBoxes 用量情况深色暗夜实机截图：Obsidian Mica 玻璃卡片呈现 Codex 与 Antigravity 实时剩余配额与重置倒计时",
      "quota.p1Title": "零凭据直查 · 绝不读取 auth.json",
      "quota.p1DescHtml":
        "不碰本地账号密码或 OAuth Token：Codex 自动发现 Desktop / CLI / VS Code &amp; Cursor 扩展内置的 <code>codex.exe</code> 走官方 <code>app-server</code> 协议；Antigravity 直接调用本机已登录的 <code>agy</code> CLI，安全又省心。",
      "quota.p2Title": "按需拉取 · 5 分钟缓存 · 独立异步刷新",
      "quota.p2DescHtml":
        "平时停留在「使用统计」页零联网、零额外进程开销；切到「用量情况」先秒出本地缓存，再按来源并发刷新并每 5 分钟自动更新，Codex 先出结果绝不被慢速查询阻塞。",
      "quota.p3Title": "离线快照兜底 & API Key 中性识别",
      "quota.p3DescHtml":
        "断网或未找到 <code>codex.exe</code> 时，自动回退读取本地会话日志中的最新 <code>rate_limits</code> 快照并标注已重置窗口；纯 API Key 按量模式则以温和中性提示说明，绝不误报红错。",

      "visuals.kicker": "分模型洞察 · 自适应多维图表",
      "visuals.title": "哪个模型烧了最多 Token，每小时波峰一目了然",
      "visuals.descHtml":
        "全新加入<strong>分模型趋势折线</strong>与<strong>模型占比环形图</strong>，自动归一化同一模型的思考等级与别名；所有经典视图收纳在下方抽屉，随时展开细看。",
      "visuals.switcherAria": "切换多维图表实机预览",
      "visuals.tabTrendsLight": "分模型趋势 · 日光",
      "visuals.tabTrendsDark": "分模型趋势 · 暗夜",
      "visuals.tabOverview": "年度热力 + 40 模型总览",
      "visuals.zoomChip": "点击 0.20s 原位放大",
      "visuals.stageAria": "点击原位放大查看分模型图表实机截图",
      "visuals.altTrendsLight":
        "分模型每小时用量趋势与模型占比环形图浅色实机截图，展示多模型曲线与占比分布",
      "visuals.altTrendsDark":
        "分模型每小时用量趋势与模型占比环形图深色实机截图，展示 Obsidian Mica 暗夜玻璃下的多模型曲线与占比",
      "visuals.altOverview":
        "近一年五档青绿热力图与全量模型占比环形图，展示 40 个归一化模型的消耗分布",
      "visuals.hl1Title": "自动合并模型变体",
      "visuals.hl1Desc": "统一剥离思考等级（High / XHigh）与日期后缀，告别同一模型被拆散成多条碎数据。",
      "visuals.hl2Title": "图例点击独立显隐",
      "visuals.hl2Desc": "模型多达 40 个也不拥挤：默认展示主力前几名，一键展开全部或单点开关指定曲线。",
      "visuals.hl3Title": "环形图双向联动",
      "visuals.hl3Desc": "鼠标划过右侧明细列表，左侧环形图对应扇区即时弹起高亮，占比与精确读数同步呈现。",
      "visuals.drawerBadge": "更多经典实机视图",
      "visuals.drawerTitle": "展开查看：单日每小时脉冲、多日趋势曲线与自定义日历区间拖选（3 张实机图）",
      "visuals.c1Title": "每小时用量脉冲",
      "visuals.c1Tag": "单日 0–23 时",
      "visuals.c1Desc": "精准还原一天里各个时段的 Token 爆发波峰，一眼定位深度编码黄金窗口。",
      "visuals.c1Alt": "TokenBoxes 每小时用量平滑折线图，展示 0 到 23 时脉冲高峰与缓存命中率",
      "visuals.c2Title": "每日用量连续趋势",
      "visuals.c2Tag": "近 7 / 14 / 30 天",
      "visuals.c2Desc": "连续追踪多日消耗与估算账单波动，悬停节点即可查看当天精确读数。",
      "visuals.c2Alt": "TokenBoxes 近 14 天每日用量趋势曲线，展示累计用量与缓存命中率",
      "visuals.c3Title": "日历区间自由拖选",
      "visuals.c3Tag": "跟随今天",
      "visuals.c3Desc": "快捷预设之外支持月历点选任意区间，勾选自动跟随今天即可每日自动滚动统计。",
      "visuals.c3Alt": "TokenBoxes 自定义日历区间选择面板截图，显示选中区间及本地记录范围",
      "visuals.eng1Title": "Tauri 2 + Rust 原生内核 · 5.5 MB 秒开",
      "visuals.eng1DescHtml":
        "告别 Electron 83 MB 大包与自解压等待：v1.0.0 体积骤降至 <strong>约 5.5 MB</strong>，复用系统 Edge WebView2，内置 <code>rayon</code> 六源并行扫盘与 <code>rusqlite</code> 只读引擎，内存直降数倍。",
      "visuals.eng2Title": "增量持久化账本 · 0.x 无缝升级",
      "visuals.eng2DescHtml":
        '聚合结果原子写入 <code class="selectable-body">%LOCALAPPDATA%\\TokenBoxes\\usage-ledger.json</code>：原日志被工具清理时自动并入历史归档不丢不重；从 0.x 旧版升级直接无缝接管全部数据。',
      "visuals.eng3Title": "系统托盘常驻 · 液态交互打磨",
      "visuals.eng3Desc":
        "点击最小化隐入系统托盘、左键即刻唤回、默认单实例防多开；搭配水滴表面张力胶囊、清透高亮水晶工具栏与无割裂羽化吸顶顶栏，像系统原生桌面件一样顺手。",

      "sources.kicker": "六大来源并行聚合",
      "sources.title": "打开即读，无需配置 API Key 或导入日志",
      "sources.desc":
        "Rust 多线程自动扫描本机 6 款主流 AI 编程工具的日志与本地数据库，所有路径均支持环境变量重定向；点击左上角图标即可切全部汇总或单工具下钻。",
      "sources.liveQuota": "支持实时配额",
      "sources.sqliteReadonly": "SQLite 只读",
      "sources.claudeDesc": "流式记录去重与主/子会话链识别，完整拆分缓存写入与缓存读取。",
      "sources.codexDesc": "单调累计差分与会话重置自动校准；「用量情况」支持实时查 5h / 7d 窗口与本地快照兜底。",
      "sources.agyDescHtml":
        "手写 Protobuf 直读本地会话库并计入思考 Token；接入 <code>agy</code> CLI 实时查看分组配额。",
      "sources.zcodeDesc": "零侵入直连本地 SQLite 的 model_usage 表，感知 WAL 增量变更。",
      "sources.dshDesc": "原生支持多帧 zstd 压缩会话日志流式解压与尾帧容错，支持 DSH_HOME 重定向。",
      "sources.wbDesc": "自动扫描项目日志并兼容 ~/.workbuddy-ai，支持 WORKBUDDY_CONFIG_DIR 覆盖。",

      "accounting.kicker": "透明口径 · 离线成本估算",
      "accounting.title": "拒绝重复计费，每一分缓存收益都能算清楚",
      "accounting.descHtml":
        "各家工具原始日志里的 <code>input_tokens</code> 往往混含缓存字段，直接累加会虚高。TokenBoxes 按统一口径拆解四项指标，并内置 250+ 模型官方单价表离线算账。",
      "accounting.miniLabel": "实时口径演练（数据取自实机截图）",
      "accounting.switcherAria": "选择实机统计场景",
      "accounting.tabAll": "全部累计",
      "accounting.tabDay": "单日冲刺",
      "accounting.tabFortnight": "近 14 天",
      "accounting.heroLabel": "真实消耗 Tokens",
      "accounting.partInput": "新输入（真正发给模型）",
      "accounting.partCache": "缓存命中（读缓存复用）",
      "accounting.partOutput": "输出（含思考过程）",
      "accounting.partCost": "估算美元成本",
      "accounting.formulaNoteHtml":
        "<strong>真实消耗</strong> = 新输入 + 缓存写入 + 缓存命中 + 输出；<strong>缓存命中率</strong> = 缓存命中 ÷ 全部输入。未内置单价的模型清晰标注「未定价」，绝不胡乱估算。",
      "accounting.cupAria": "缓存命中率液面指示杯",
      "accounting.cupLabel": "缓存命中率",

      "download.kicker": "三种方式快速上手",
      "download.title": "双击 5.5 MB 便携版即用，或交给 AI 助手部署",
      "download.descHtml":
        '普通用户推荐直接下载 GitHub Releases 最新 <code data-release-tag>v1.0.0</code> Rust 原生便携版 <code>.exe</code>（免安装、不写注册表、附 SHA-256 校验）；也支持把提示词发给任意 AI 助手代劳，或本地克隆源码调试与编译。',
      "download.ctaPrefix": "下载 ",
      "download.ctaSuffix": " 便携版",
      "download.openReleases": "打开 Releases 页面",
      "download.releaseNoteDefault":
        "支持 Windows 10 / 11（复用系统预装 Edge WebView2）· 单文件便携版约 5.5 MB · 首次运行若 Windows SmartScreen 提示「已保护你的电脑」，点「更多信息 → 仍要运行」即可。",
      "download.recBadge": "推荐",
      "download.aiTitle": "发给你的 AI 助手一键部署（豆包 / DeepSeek / Cursor / Claude Code 等）",
      "download.copyPromptBtn": "复制提示词",
      "download.copyPromptLabel": "AI 一键部署提示词",
      "download.aiPrompt":
        "帮我部署 TokenBoxes：从 https://github.com/lhe-hl/TokenBoxes/releases 下载最新的便携版 exe 并运行；如果你有命令行权限，也可以 clone 该仓库到本地后 npm install && npm run dev 启动开发版。仓库 README 里有前端调试和 Rust 桌面端的完整构建说明。",
      "download.cliTitle": "开发者本地源码调试 / Rust 原生构建（Node ≥ 22.5 · 可选 Rust stable）",
      "download.copyCliBtn": "复制命令",
      "download.copyCliLabel": "本地开发与构建命令",
      "download.cliCommands":
        "git clone https://github.com/lhe-hl/TokenBoxes.git\ncd TokenBoxes\nnpm install\nnpm run dev      # 前端开发（Vite 1212 + Electron 预览）\nnpm run build && cargo build --manifest-path src-tauri/Cargo.toml --release --features custom-protocol",

      "faq.kicker": "常见问题",
      "faq.title": "你可能会关心的 6 个细节",
      "faq.q1": "从 0.x Electron 旧版升级到 1.0 Rust 版，历史数据还在吗？",
      "faq.a1Html":
        "完全保留。1.0 沿用同一套 <code>%LOCALAPPDATA%\\TokenBoxes\\usage-ledger.json</code> 与 <code>quota-cache.json</code> 格式；原工具自动清理旧日志时历史也会自动并入归档，不丢失也不重复计数。",
      "faq.q2": "「用量情况」查配额会读取我的账号密码或 Token 吗？",
      "faq.a2Html":
        "不会。TokenBoxes 不读取任何 <code>auth.json</code> 或 Cookie；仅在你切到「用量情况」时按需调用本机已装好的 <code>codex.exe</code> 与 <code>agy</code> CLI 查询官方配额，平时停留在「使用统计」页全程零联网。",
      "faq.q3": "为什么某一项配额显示「API Key 模式」或「未检测到 agy CLI」？",
      "faq.a3Html":
        "Codex 的 5 小时 / 周窗口仅对 ChatGPT 订阅账号生效，API Key 按量模式本身无周期配额；Antigravity 实时配额依赖本机安装并登录 <code>agy</code> CLI（纯桌面端未内置 CLI 时不影响正常统计本地 Token 用量）。",
      "faq.q4": "为什么 1.0 体积只有 5.5 MB？运行需要额外装环境吗？",
      "faq.a4":
        "1.0 采用 Tauri 2 + Rust 原生内核，不再内嵌整套 Chromium 与 Node 运行时，直接复用 Windows 10 / 11 系统自带的 Edge WebView2，双击单文件即可秒开。",
      "faq.q5": "为什么某个来源显示「未检测到本地记录」？",
      "faq.a5Html":
        "说明本机尚未安装该工具或还未产生过对话日志，属正常现象。如果你把工具目录改到了自定义路径，可通过环境变量（如 <code>CLAUDE_CONFIG_DIR</code>、<code>CODEX_HOME</code>、<code>DSH_HOME</code>）指向实际位置。",
      "faq.q6": "估算成本和官方账单会完全一模一样吗？",
      "faq.a6":
        "成本基于本机日志与内置的各模型参考官方每百万 Token 单价离线估算；由于各平台缓存阶梯折扣或中转计费口径可能存在细微差异，结果供日常开销监控参考。",

      "footer.desc": "TokenBoxes · Tauri 2 + Rust 轻量 Windows AI Token 用量与配额小组件",
      "footer.replaySplash": "重播棱镜开屏",
      "footer.issues": "反馈建议",

      "lightbox.defaultTitle": "实机高清预览",
      "lightbox.closeAria": "关闭高清预览",
      "snackbar.defaultMsg": "已复制到剪贴板",
      "snackbar.copiedBtn": "已复制",
      "snackbar.copiedPrefix": "已复制",
      "snackbar.copyUnsupported": "当前环境不支持自动复制，请手动选择复制",
      "snackbar.doneAt": (hhmm) => `完成于 ${hhmm}`,

      "release.sizeLt20": (mb) => `约 ${mb.toFixed(1)} MB`,
      "release.sizeGte20": (mb) => `约 ${Math.round(mb)} MB`,
      "release.fallbackSize": "约 5.5 MB",
      "release.note": (name, size) =>
        `支持 Windows 10 / 11（复用系统预装 Edge WebView2）· ${name}（${size}）· 首次运行若 Windows SmartScreen 提示「已保护你的电脑」，点「更多信息 → 仍要运行」即可。`
    },

    en: {
      "meta.title": "TokenBoxes — Local AI Token Usage & Live Quota Liquid-Glass Widget",
      "meta.description":
        "Rebuilt natively in Tauri 2 + Rust as a ~5.5 MB portable Windows .exe. Aggregates token usage, model shares, and offline cost estimates across 6 local AI coding tools, plus on-demand live quotas for Codex & Antigravity.",
      "nav.aria": "Primary navigation",
      "nav.showcase": "Preview",
      "nav.quota": "Quota",
      "nav.visuals": "Charts",
      "nav.sources": "Sources",
      "nav.accounting": "Accounting",
      "nav.download": "Download",
      "nav.langAria": "Switch website language",
      "nav.langHeading": "Language",
      "nav.themeAria": "Toggle Daylight / Dark theme",
      "nav.githubAria": "Open GitHub repository",
      "nav.releases": "Releases",

      "hero.pillPrefix": "New ",
      "hero.pillSuffix": " · Rebuilt in Tauri 2 + Rust, ~5.5 MB portable, live quotas & per-model charts",
      "hero.titleLine1": "Local AI token usage & live quotas,",
      "hero.titleAccent": "in a 5.5 MB liquid-glass card",
      "hero.subtitleHtml":
        "Parallel Rust scanner for 6 local AI coding tools already on your PC — <strong>Claude Code</strong>, <strong>Codex</strong>, <strong>Antigravity</strong>, <strong>Zcode</strong>, <strong>DeepSeek Harness</strong>, and <strong>WorkBuddy</strong> — plus on-demand 5-hour &amp; weekly quota windows for <strong>Codex</strong> and <strong>Antigravity</strong>.",
      "hero.ctaDownload": "Download for Windows",
      "hero.ctaAiDeploy": "One-Click AI Setup",
      "hero.ctaReleases": "View Releases",
      "hero.factsAria": "Key guarantees",
      "hero.fact1": "Rust + Tauri 2 instant launch · System tray & single instance",
      "hero.fact2": "Incremental ledger archive · Seamless upgrade from v0.x",
      "hero.fact3": "100% offline usage stats · Zero-credential quota checks",

      "showcase.switcherAria": "Switch preview theme",
      "showcase.tabLight": "Daylight · Light Glass",
      "showcase.tabDark": "Night · Obsidian Mica",
      "showcase.zoomChip": "Click for 0.20s zoom",
      "showcase.stageAria": "Click to zoom into high-resolution screenshot",
      "showcase.altLight":
        "TokenBoxes light daylight theme screenshot showing Usage/Quota droplet switcher, six sources, 5.53B total tokens, and 5-level annual heatmap",
      "showcase.altDark":
        "TokenBoxes dark theme screenshot showing Obsidian Mica glass cards, droplet switcher, and teal annual heatmap",

      "quota.kicker": "v1.0.0 New Account Quota View",
      "quota.title": "Check remaining account quota in a single toggle",
      "quota.descHtml":
        "Flip the top water-droplet pill from Usage to Quota to inspect live 5-hour and weekly quota bars, exact reset countdowns, and subscription tiers for <strong>Codex</strong> and <strong>Antigravity</strong>.",
      "quota.switcherAria": "Toggle light or dark quota screenshot",
      "quota.tabLight": "Daylight",
      "quota.tabDark": "Dark Mica",
      "quota.zoomChip": "Zoom",
      "quota.stageAria": "Click to zoom into live account quota screenshot",
      "quota.altLight":
        "TokenBoxes light quota view screenshot showing Codex Plus (9% 5-hour left, 86% 7-day left) and Antigravity Gemini & Claude/GPT dual quota windows",
      "quota.altDark":
        "TokenBoxes dark Obsidian Mica quota view screenshot displaying Codex and Antigravity remaining quotas and reset timers",
      "quota.p1Title": "Zero-Credential · Never Reads auth.json",
      "quota.p1DescHtml":
        "Never touches passwords or OAuth tokens: Codex discovers <code>codex.exe</code> from Desktop / CLI / VS Code &amp; Cursor extensions via the official <code>app-server</code> protocol; Antigravity invokes your signed-in <code>agy</code> CLI directly.",
      "quota.p2Title": "On-Demand · 5m Cache · Independent Refresh",
      "quota.p2DescHtml":
        "Stays completely offline while on the Usage tab with zero extra processes. Switching to Quota shows cached windows instantly, then refreshes each source asynchronously every 5 minutes without blocking faster providers.",
      "quota.p3Title": "Offline Snapshot Fallback & API Key Awareness",
      "quota.p3DescHtml":
        "When offline or missing <code>codex.exe</code>, TokenBoxes falls back to the latest <code>rate_limits</code> snapshot in local session logs and flags passed resets. API Key pay-as-you-go accounts show a calm neutral note instead of false errors.",

      "visuals.kicker": "Per-Model Insights · Adaptive Multi-View Charts",
      "visuals.title": "Spot top models and hourly spikes at a glance",
      "visuals.descHtml":
        "New <strong>per-model trend lines</strong> and an interactive <strong>model-share donut chart</strong> normalize reasoning tiers and aliases automatically. All classic views live neatly in the collapsible drawer below.",
      "visuals.switcherAria": "Switch model chart screenshot",
      "visuals.tabTrendsLight": "Model Trends · Light",
      "visuals.tabTrendsDark": "Model Trends · Dark",
      "visuals.tabOverview": "Heatmap + 40-Model Overview",
      "visuals.zoomChip": "Click for 0.20s zoom",
      "visuals.stageAria": "Click to zoom into model charts screenshot",
      "visuals.altTrendsLight":
        "TokenBoxes light theme per-model hourly trend chart and 10M-token model share donut showing gemini-helium, gemini-4-neon, and claude-opus-5-5",
      "visuals.altTrendsDark":
        "TokenBoxes dark theme per-model hourly trend chart and model share donut in Obsidian Mica glass",
      "visuals.altOverview":
        "Past-year 5-level teal heatmap and 5.5B-token model share donut covering 40 normalized models",
      "visuals.hl1Title": "Normalized Model Variants",
      "visuals.hl1Desc":
        "Automatically merges reasoning-effort suffixes (High / XHigh) and aliases so each model stays consolidated.",
      "visuals.hl2Title": "Interactive Legend Filters",
      "visuals.hl2Desc":
        "Clean even with 40+ models: shows top active models by default with one-click expand and per-line toggles.",
      "visuals.hl3Title": "Synced Donut Highlighting",
      "visuals.hl3Desc":
        "Hovering any model row in the breakdown list instantly highlights the matching donut arc with exact token counts.",
      "visuals.drawerBadge": "More Classic Views",
      "visuals.drawerTitle": "Expand: Single-day hourly pulse, 14-day trend curve & custom calendar picker (3 screenshots)",
      "visuals.c1Title": "Hourly Usage Pulse",
      "visuals.c1Tag": "00:00–23:00",
      "visuals.c1Desc": "Reveals peak coding hours across a single day with smooth area curves and cache hit metrics.",
      "visuals.c1Alt": "TokenBoxes English hourly usage line chart showing 10.01M tokens and 85% cache hit rate",
      "visuals.c2Title": "Daily Usage Trend",
      "visuals.c2Tag": "7 / 14 / 30d",
      "visuals.c2Desc": "Tracks multi-day consumption and estimated cost swings; hover any point for exact readings.",
      "visuals.c2Alt": "TokenBoxes English 14-day daily usage trend chart showing 1.16B tokens and 93% cache hit rate",
      "visuals.c3Title": "Custom Calendar Range",
      "visuals.c3Tag": "Follow Today",
      "visuals.c3Desc": "Pick any custom start/end dates or check \"Keep end date synced to today\" for rolling updates.",
      "visuals.c3Alt": "TokenBoxes English custom calendar range picker showing Dec 2026 and Last 14d selected",
      "visuals.eng1Title": "Tauri 2 + Rust Core · 5.5 MB Instant Launch",
      "visuals.eng1DescHtml":
        "Replaces the 83 MB Electron bundle with a <strong>~5.5 MB</strong> native executable reusing Windows Edge WebView2, backed by <code>rayon</code> parallel scanning and read-only <code>rusqlite</code>.",
      "visuals.eng2Title": "Incremental Ledger · Seamless v0.x Upgrade",
      "visuals.eng2DescHtml":
        'Atomically persists aggregates to <code class="selectable-body">%LOCALAPPDATA%\\TokenBoxes\\usage-ledger.json</code>. Rotated logs are archived without losing history or double-counting.',
      "visuals.eng3Title": "System Tray & Liquid-Glass Craft",
      "visuals.eng3Desc":
        "Minimize hides to the system tray (left-click restores) with single-instance protection, paired with water-droplet spring tabs and bright crystal-glass toolbar pills.",

      "sources.kicker": "Six Sources in Parallel",
      "sources.title": "Zero config, no API keys, no log imports",
      "sources.desc":
        "Multi-threaded Rust scans logs and local databases from 6 major AI coding tools, all overridable via environment variables. Click any top-left icon to drill down.",
      "sources.liveQuota": "Live Quota",
      "sources.sqliteReadonly": "SQLite RO",
      "sources.claudeDesc": "Deduplicates streaming chunks and sub-agent chains while splitting cache write and cache read tokens.",
      "sources.codexDesc": "Calibrates monotonic cumulative deltas and session resets; Quota view supports live 5h/7d windows plus snapshot fallback.",
      "sources.agyDescHtml":
        "Custom Protobuf reader for local conversation DBs including reasoning tokens; integrates <code>agy</code> CLI for grouped live quotas.",
      "sources.zcodeDesc": "Non-intrusive read-only access to the local SQLite model_usage table with WAL-aware incremental updates.",
      "sources.dshDesc": "Native multi-frame zstd streaming decompression with torn-tail resilience and DSH_HOME override support.",
      "sources.wbDesc": "Scans project logs across ~/.workbuddy and ~/.workbuddy-ai with WORKBUDDY_CONFIG_DIR override.",

      "accounting.kicker": "Transparent Formulas · Offline Cost Estimates",
      "accounting.title": "Zero double-counting, crystal-clear cache savings",
      "accounting.descHtml":
        "Raw <code>input_tokens</code> often include cached tokens, inflating naive totals. TokenBoxes separates all four categories and estimates USD cost offline using a bundled 250+ model price table.",
      "accounting.miniLabel": "Live formula walkthrough (real screenshot data)",
      "accounting.switcherAria": "Select sample usage scenario",
      "accounting.tabAll": "All Time",
      "accounting.tabDay": "Single Day",
      "accounting.tabFortnight": "Last 14d",
      "accounting.heroLabel": "Actual Tokens",
      "accounting.partInput": "Fresh Input (sent to model)",
      "accounting.partCache": "Cache Read (reused hits)",
      "accounting.partOutput": "Output (incl. thinking)",
      "accounting.partCost": "Estimated Cost (USD)",
      "accounting.formulaNoteHtml":
        "<strong>Actual Tokens</strong> = Fresh Input + Cache Write + Cache Read + Output; <strong>Cache Hit Rate</strong> = Cache Read ÷ Total Input. Models without bundled pricing are cleanly labeled Unpriced.",
      "accounting.cupAria": "Cache hit rate meniscus level cup",
      "accounting.cupLabel": "Cache Hit Rate",

      "download.kicker": "Three Ways to Get Started",
      "download.title": "Launch the 5.5 MB portable .exe, or let your AI install it",
      "download.descHtml":
        'Grab the latest <code data-release-tag>v1.0.0</code> native Rust portable <code>.exe</code> from GitHub Releases (no installer, no registry writes, SHA-256 included), hand the prompt below to any AI assistant, or build locally from source.',
      "download.ctaPrefix": "Download ",
      "download.ctaSuffix": " Portable",
      "download.openReleases": "Open Releases",
      "download.releaseNoteDefault":
        "Windows 10 / 11 (uses built-in Edge WebView2) · Single portable file ~5.5 MB · If SmartScreen shows \"Windows protected your PC\", click More info → Run anyway.",
      "download.recBadge": "Recommended",
      "download.aiTitle": "Paste to your AI assistant for one-click setup (Cursor / Claude Code / Codex / DeepSeek)",
      "download.copyPromptBtn": "Copy Prompt",
      "download.copyPromptLabel": "AI setup prompt",
      "download.aiPrompt":
        "Set up TokenBoxes for me: download and run the latest portable Windows .exe from https://github.com/lhe-hl/TokenBoxes/releases. If you have terminal access, you can also clone the repository locally and run `npm install && npm run dev` for the dev build. Full frontend debugging and Rust/Tauri desktop build instructions are in the README.",
      "download.cliTitle": "Local dev & native Rust build (Node ≥ 22.5 · optional Rust stable)",
      "download.copyCliBtn": "Copy Commands",
      "download.copyCliLabel": "local dev & build commands",
      "download.cliCommands":
        "git clone https://github.com/lhe-hl/TokenBoxes.git\ncd TokenBoxes\nnpm install\nnpm run dev      # Frontend dev (Vite 1212 + Electron preview)\nnpm run build && cargo build --manifest-path src-tauri/Cargo.toml --release --features custom-protocol",

      "faq.kicker": "FAQ",
      "faq.title": "6 details you might wonder about",
      "faq.q1": "Will upgrading from v0.x Electron to v1.0 Rust keep my history?",
      "faq.a1Html":
        "Yes. v1.0 reuses the exact same <code>%LOCALAPPDATA%\\TokenBoxes\\usage-ledger.json</code> and <code>quota-cache.json</code> schema. Deleted or rotated source logs stay archived safely with zero double-counting.",
      "faq.q2": "Does the Quota view read my passwords or OAuth tokens?",
      "faq.a2Html":
        "No. TokenBoxes never reads <code>auth.json</code> or cookies. It invokes your already installed <code>codex.exe</code> and <code>agy</code> CLI only when you open the Quota view — Usage stays 100% offline.",
      "faq.q3": "Why does a card say \"API Key mode\" or \"agy CLI not detected\"?",
      "faq.a3Html":
        "Codex 5-hour/weekly windows apply only to ChatGPT subscription plans, not pay-as-you-go API keys. Antigravity live quotas require the <code>agy</code> CLI to be installed and signed in (local token usage stats work regardless).",
      "faq.q4": "Why is v1.0 only ~5.5 MB? Do I need extra runtimes?",
      "faq.a4":
        "v1.0 uses Tauri 2 + Rust instead of bundling Chromium and Node.js. It reuses Windows 10/11's built-in Edge WebView2 so the portable single file launches instantly.",
      "faq.q5": "Why does a source say \"No local records detected\"?",
      "faq.a5Html":
        "That tool either isn't installed or hasn't written any logs yet. For custom install directories, redirect via environment variables such as <code>CLAUDE_CONFIG_DIR</code>, <code>CODEX_HOME</code>, or <code>DSH_HOME</code>.",
      "faq.q6": "Will estimated costs match my official provider invoice exactly?",
      "faq.a6":
        "Costs are estimated offline from local logs using published per-million-token rates. Tiered cache discounts or billing rounding may differ slightly — use it as a practical reference.",

      "footer.desc": "TokenBoxes · Lightweight Tauri 2 + Rust Windows AI token & quota widget",
      "footer.replaySplash": "Replay splash",
      "footer.issues": "Feedback",

      "lightbox.defaultTitle": "High-resolution preview",
      "lightbox.closeAria": "Close preview",
      "snackbar.defaultMsg": "Copied to clipboard",
      "snackbar.copiedBtn": "Copied",
      "snackbar.copiedPrefix": "Copied ",
      "snackbar.copyUnsupported": "Clipboard unavailable; please select and copy manually",
      "snackbar.doneAt": (hhmm) => `Done at ${hhmm}`,

      "release.sizeLt20": (mb) => `~${mb.toFixed(1)} MB`,
      "release.sizeGte20": (mb) => `~${Math.round(mb)} MB`,
      "release.fallbackSize": "~5.5 MB",
      "release.note": (name, size) =>
        `Windows 10 / 11 (built-in Edge WebView2) · ${name} (${size}) · If SmartScreen shows "Windows protected your PC", click More info → Run anyway.`
    }
  };

  const HERO_META = {
    "zh-CN": {
      light: {
        src: "./assets/preview-light.jpg",
        caption: "使用统计全景：水滴胶囊双视图、6 大来源切换、55.28 亿累计消耗与 5 档青绿年度热力图",
        title: "TokenBoxes · 日光全景（新版水滴双视图 + 年度热力图）",
        desc: "顶栏新增「使用统计 / 用量情况」水滴胶囊与中英语言下拉；主卡汇总 5,527,769,629 真实消耗与 91% 缓存命中率，底部呈现近一年 5 档编码热力图。"
      },
      dark: {
        src: "./assets/preview-dark.jpg",
        caption: "暗夜 Obsidian Mica：低眩光深色玻璃、青绿夜色热力图，夜间编码不刺眼",
        title: "TokenBoxes · 暗夜全景（Obsidian Mica 深色主题）",
        desc: "暗夜环境光场搭配透明玻璃边框与夜色青绿热力图，一键跟随 Windows 系统深色模式或手动切换。"
      }
    },
    en: {
      light: {
        src: "./assets/preview-light-en.jpg",
        caption: "Usage overview: Usage/Quota droplet tabs, 6 sources, 5.53B total tokens & 5-level annual heatmap",
        title: "TokenBoxes · Daylight Overview (English UI + Annual Heatmap)",
        desc: "Topbar features the Usage/Quota droplet switcher and language menu. Summarizes 5,528,138,120 actual tokens ($1,634 est. cost, 91% cache hit rate) with a quartile-shaded past-year heatmap."
      },
      dark: {
        src: "./assets/preview-dark-en.jpg",
        caption: "Night Obsidian Mica: low-glare dark glass with crisp teal heatmap for late-night coding",
        title: "TokenBoxes · Night Overview (Obsidian Mica Dark Theme)",
        desc: "Ambient dark field with specular glass rims and glowing teal activity cells — toggle manually or follow Windows dark mode."
      }
    }
  };

  const QUOTA_META = {
    "zh-CN": {
      light: {
        src: "./assets/quota-light.jpg",
        caption: "实时水位 · 翡翠 / 暖琥珀 / 珊瑚红三档语义预警",
        title: "用量情况 · Codex 与 Antigravity 实时账户配额（日光浅色）",
        desc: "顶部水滴胶囊切换至「用量情况」；Codex Plus 展示 5 小时窗口 46% 剩余与 7 天周窗口 92% 剩余，Antigravity 按 Gemini Models 与 Claude and GPT models 分组展示双窗口水位及精确重置倒计时。"
      },
      dark: {
        src: "./assets/quota-dark.jpg",
        caption: "暗夜 Obsidian Mica · 深色玻璃下的实时配额水位与倒计时",
        title: "用量情况 · Codex 与 Antigravity 实时账户配额（暗夜 Mica）",
        desc: "深色玻璃主题下的实时配额面板，清透高亮水晶刷新按钮配合 5 分钟自动刷新，夜间一眼看清各窗口余量与重置时刻。"
      }
    },
    en: {
      light: {
        src: "./assets/quota-light-en.jpg",
        caption: "Semantic levels · Emerald / Amber / Crimson remaining alerts",
        title: "Account Quota · Codex & Antigravity Live Windows (Daylight)",
        desc: "Toggle the top droplet pill to Quota: Codex Plus displays 5-hour (9% left) and 7-day (86% left) windows with crimson/emerald status bars, while Antigravity groups Gemini Models and Claude & GPT models with exact reset countdowns."
      },
      dark: {
        src: "./assets/quota-dark-en.jpg",
        caption: "Dark Obsidian Mica · Live quota windows & countdown timers at night",
        title: "Account Quota · Codex & Antigravity Live Windows (Dark Mica)",
        desc: "Obsidian Mica dark-glass quota board with crystal-bright manual refresh pill and 5-minute auto-refresh for effortless nighttime checks."
      }
    }
  };

  const CHARTS_META = {
    "zh-CN": {
      "trends-light": {
        src: "./assets/model-trends-light.jpg",
        caption:
          "悬停 11:00 弹出各模型精确排序明细（gemini-4-neon 559.06 万、gpt-6.3-astra 176.85 万），下方环形图实时联动高亮。",
        title: "分模型每小时用量趋势 + 模型占比环形图（日光浅色）",
        desc: "多条曲线对比各主力模型在不同时段的真实脉冲，悬停自动按用量降序展示浮窗明细；点击上方图例可独立显隐任意模型曲线，下方环形图与右侧列表双向联动高亮。"
      },
      "trends-dark": {
        src: "./assets/model-trends-dark.jpg",
        caption:
          "暗夜 Obsidian Mica 下的分模型每小时趋势与 2191.5 万 tokens 占比环形图（gpt-6.3-astra 63%、gemini-4-neon 23%）。",
        title: "分模型每小时用量趋势 + 模型占比环形图（暗夜 Mica）",
        desc: "深色玻璃主题下自动切换高对比暗夜调色板，折线与环形图分色统一，一眼辨识主力模型与时段交替。"
      },
      overview: {
        src: "./assets/model-overview.jpg",
        caption:
          "全部历史视图：近一年 5 档青绿热力图搭配 52.5 亿 tokens 模型总占比，40 个归一化模型支持一键展开全部。",
        title: "近一年热力图 + 全量 52.5 亿 Tokens（40 个模型）占比总览",
        desc: "选择「全部」日期范围时呈现年度活跃热力图与全量模型占比环形图：自动合并思考等级与格式别名，默认展示前 5 主力模型，点击底部胶囊可展开全部 40 个模型明细。"
      }
    },
    en: {
      "trends-light": {
        src: "./assets/model-trends-light-en.jpg",
        caption:
          "Per-model hourly spikes paired with a 10M-token share donut (gemini-helium 50%, gemini-4-neon 26%, claude-opus-5-5 24%).",
        title: "Hourly Usage by Model + Share Donut (Daylight)",
        desc: "Compare active models across 00:00–23:00 with sorted hover tooltips. Toggle any legend chip to isolate a line while hovering rows highlights the corresponding donut slice."
      },
      "trends-dark": {
        src: "./assets/model-trends-dark-en.jpg",
        caption:
          "Obsidian Mica dark palette renders per-model curves and donut shares with crisp, balanced contrast.",
        title: "Hourly Usage by Model + Share Donut (Dark Mica)",
        desc: "Automatically switches to a high-contrast dark palette across curves and donut sectors for comfortable nighttime reading."
      },
      overview: {
        src: "./assets/model-overview-en.jpg",
        caption:
          "All-time view: past-year 5-level teal heatmap paired with 5.5B tokens across 40 normalized models.",
        title: "Past-Year Heatmap + 5.5B Tokens (40 Models) Overview",
        desc: "Merges reasoning-effort variants and aliases automatically, displaying the top 5 models with one-click expansion across all 40 models."
      }
    }
  };

  const CLASSIC_ZOOM_META = {
    "zh-CN": {
      c1: {
        src: "./assets/chart-hourly.jpg",
        title: "每小时用量曲线 · 单日 0–23 时脉冲洞察",
        desc: "选择「今天」或任意单日时自动呈现 0–23 时平滑面积折线：实机示例单日消耗 1.91 亿 Tokens，缓存命中率高达 98%，早午双高峰一目了然。"
      },
      c2: {
        src: "./assets/chart-daily.jpg",
        title: "每日用量趋势 · 多日区间平滑曲线",
        desc: "选择近 7 天 / 14 天 / 30 天或自定义区间时自动切换逐日折线：实机示例 12/1–12/14 累计 6.32 亿 Tokens、$188 成本，12/11 峰值一目了然。"
      },
      c3: {
        src: "./assets/calendar-picker.jpg",
        title: "灵活日期范围与日历区间拖选",
        desc: "支持全部 / 今天 / 近 7 天 / 近 14 天 / 近 30 天快捷档位，也可在月历上自由点选起止日期；勾选「结束日期自动跟随今天」后每天打开自动滚动更新。"
      }
    },
    en: {
      c1: {
        src: "./assets/chart-hourly-en.jpg",
        title: "Hourly Usage Curve · Single-Day Pulse (00:00–23:00)",
        desc: "Selecting Today or any single day displays a smooth 0–23h area chart — real sample shows 10,013,256 tokens ($5.03) with an 85% cache hit rate."
      },
      c2: {
        src: "./assets/chart-daily-en.jpg",
        title: "Daily Usage Trend · Multi-Day Curve",
        desc: "Last 7 / 14 / 30 days switches to a daily trend — real sample shows 1.16B tokens ($480) from 12/18 to 12/31 with a 93% cache hit rate."
      },
      c3: {
        src: "./assets/calendar-picker-en.jpg",
        title: "Flexible Date Presets & Custom Calendar Picker",
        desc: "Choose All, Today, Last 7d, 14d, or 30d — or pick any custom start/end date. Enable \"Keep end date synced to today\" for automatic rolling updates."
      }
    }
  };

  const SCENARIOS = {
    "zh-CN": {
      all: {
        total: "5,528,138,120",
        approx: "约 55.28 亿 · 估算总成本 $1,634",
        input: "5.16 亿",
        cache: "49.86 亿",
        output: "2635.51 万",
        cost: "$1,634",
        hitRate: "91%",
        levelY: 20,
        caption: "全年累计 91% 输入命中缓存，显著压缩长上下文对话的真实支出。"
      },
      day: {
        total: "191,312,516",
        approx: "约 1.91 亿 · 估算单日成本 $51.17",
        input: "391.12 万",
        cache: "1.87 亿",
        output: "33.79 万",
        cost: "$51.17",
        hitRate: "98%",
        levelY: 8,
        caption: "高频连续开发日缓存命中率达 98%，新输入仅占极小比例。"
      },
      fortnight: {
        total: "632,027,732",
        approx: "约 6.32 亿 · 近 14 天估算成本 $188",
        input: "5258.34 万",
        cache: "5.77 亿",
        output: "221.55 万",
        cost: "$188",
        hitRate: "92%",
        levelY: 18,
        caption: "12/1–12/14 连续 14 天稳定保持 92% 缓存命中，开销可控透明。"
      }
    },
    en: {
      all: {
        total: "5,528,138,120",
        approx: "≈ 5.53B · Est. total cost $1,634",
        input: "516.23M",
        cache: "4.99B",
        output: "26.36M",
        cost: "$1,634",
        hitRate: "91%",
        levelY: 20,
        caption: "91% of all-time input tokens hit cache, cutting real long-context costs drastically."
      },
      day: {
        total: "10,013,256",
        approx: "≈ 10.01M · Est. single-day cost $5.03",
        input: "1.5M",
        cache: "8.47M",
        output: "39.33K",
        cost: "$5.03",
        hitRate: "85%",
        levelY: 32,
        caption: "Real single-day snapshot maintains an 85% cache hit rate across active coding hours."
      },
      fortnight: {
        total: "1,164,030,195",
        approx: "≈ 1.16B · Est. 14-day cost $480",
        input: "75.98M",
        cache: "1.08B",
        output: "4.52M",
        cost: "$480",
        hitRate: "93%",
        levelY: 16,
        caption: "12/18–12/31 sustained a 93% cache hit rate across 1.16B total tokens."
      }
    }
  };

  window.TOKENBOXES_I18N = {
    LANG_KEY,
    LANG_OPTIONS,
    normalizeLocale,
    resolveInitialLocale,
    TEXT,
    HERO_META,
    QUOTA_META,
    CHARTS_META,
    CLASSIC_ZOOM_META,
    SCENARIOS
  };
})();
