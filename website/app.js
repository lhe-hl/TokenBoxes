(() => {
  const THEME_KEY = "tokenboxes-site-theme-v3";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const SPRING_PRESETS = {
    smooth: { k: 300, c: 35 },
    snappy: { k: 420, c: 30 },
    droplet: { k: 340, c: 16 }
  };

  /* 1. Rule 10: <1s Prism Launch Splash */
  const splashEl = document.getElementById("prism-launch-splash");
  let splashTimer = 0;

  function dismissSplash(immediate) {
    if (!splashEl) return;
    window.clearTimeout(splashTimer);
    if (immediate || reducedMotion.matches) {
      splashEl.classList.add("is-gone");
      return;
    }
    splashTimer = window.setTimeout(() => {
      splashEl.classList.add("is-gone");
    }, 640);
  }

  function replaySplash() {
    if (!splashEl || reducedMotion.matches) return;
    window.clearTimeout(splashTimer);
    splashEl.classList.remove("is-gone");
    const beam = splashEl.querySelector(".prism-beam");
    if (beam) {
      beam.style.animation = "none";
      void beam.offsetWidth;
      beam.style.animation = "";
    }
    splashTimer = window.setTimeout(() => {
      splashEl.classList.add("is-gone");
    }, 760);
  }

  dismissSplash(false);
  const replayBtn = document.getElementById("replay-splash");
  if (replayBtn) replayBtn.addEventListener("click", replaySplash);

  /* 2. Rule 5: Water Droplet Surface Tension Segmented Control */
  const allSwitchers = [];

  function createWaterDropletSegmented(rootEl, onChange) {
    if (!rootEl) return null;
    const thumbEl = rootEl.querySelector(".water-thumb");
    const tabs = Array.from(rootEl.querySelectorAll(".seg-pill"));
    if (!thumbEl || tabs.length === 0) return null;

    let x = 0;
    let w = 0;
    let v = 0;
    let targetX = 0;
    let targetW = 0;
    let raf = 0;
    let lastTs = 0;
    const { k, c } = SPRING_PRESETS.droplet;

    function measureTab(tabEl) {
      return {
        left: tabEl.offsetLeft,
        width: tabEl.offsetWidth
      };
    }

    function snapTo(tabEl) {
      const m = measureTab(tabEl);
      if (m.width <= 0) return;
      x = targetX = m.left;
      w = targetW = m.width;
      v = 0;
      thumbEl.style.width = `${w}px`;
      thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(1)`;
    }

    function step(now) {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const f = -k * (x - targetX) - c * v;
      v += f * dt;
      x += v * dt;
      w += (targetW - w) * Math.min(1, dt * 16);

      // Volume-preserving droplet stretch & squash along velocity
      const stretch = 1 + Math.min(0.26, Math.abs(v) * 0.00042);
      const squash = 1 / Math.sqrt(stretch);
      thumbEl.style.width = `${w.toFixed(2)}px`;
      thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scaleX(${stretch.toFixed(3)}) scaleY(${squash.toFixed(3)})`;

      if (Math.abs(x - targetX) < 0.25 && Math.abs(v) < 1.2 && Math.abs(w - targetW) < 0.4) {
        x = targetX;
        w = targetW;
        v = 0;
        raf = 0;
        thumbEl.style.width = `${w}px`;
        thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(1)`;
        return;
      }
      raf = window.requestAnimationFrame(step);
    }

    function selectTab(tabEl, animate) {
      for (const item of tabs) {
        const active = item === tabEl;
        item.classList.toggle("is-active", active);
        item.setAttribute("aria-selected", String(active));
      }

      const m = measureTab(tabEl);
      if (m.width > 0) {
        targetX = m.left;
        targetW = m.width;

        if (!animate || reducedMotion.matches) {
          window.cancelAnimationFrame(raf);
          raf = 0;
          snapTo(tabEl);
        } else if (!raf) {
          lastTs = performance.now();
          raf = window.requestAnimationFrame(step);
        }
      }

      if (onChange) onChange(tabEl);
    }

    for (const tabEl of tabs) {
      tabEl.addEventListener("click", () => selectTab(tabEl, true));
    }

    const initial = tabs.find((t) => t.classList.contains("is-active")) || tabs[0];
    snapTo(initial);

    if ("ResizeObserver" in window) {
      const ro = new ResizeObserver(() => {
        const active = tabs.find((t) => t.classList.contains("is-active")) || tabs[0];
        if (!raf) snapTo(active);
      });
      ro.observe(rootEl);
    }

    const controller = {
      getActive() {
        return tabs.find((t) => t.classList.contains("is-active")) || tabs[0];
      },
      snap() {
        const active = tabs.find((t) => t.classList.contains("is-active")) || tabs[0];
        if (!raf) snapTo(active);
      },
      selectByPredicate(pred, animate = true) {
        const found = tabs.find(pred);
        if (found) selectTab(found, animate);
      }
    };

    allSwitchers.push(controller);
    return controller;
  }

  /* 3. Hero Showcase Switcher */
  const HERO_META = {
    light: {
      src: "./assets/preview-light.jpg",
      caption: "使用统计全景：6 大来源水滴切换、39.54 亿累计消耗、$1,119 估算成本与 5 档青绿年度热力图",
      title: "TokenBoxes · 日光全景（全量累计 + 年度热力图）",
      desc: "左上角 6 家来源图标一键切换；主卡清晰汇总 3,953,631,506 真实消耗与 89% 缓存命中率，底部按四分位 5 档着色呈现近一年编码活跃度。"
    },
    dark: {
      src: "./assets/preview-dark.jpg",
      caption: "暗夜 Obsidian Mica：低眩光深色玻璃、青绿夜色热力图，夜间编码不刺眼",
      title: "TokenBoxes · 暗夜全景（Obsidian Mica 深色主题）",
      desc: "暗夜环境光场搭配透明玻璃边框与夜色青绿热力图，一键跟随 Windows 系统深色模式或手动切换。"
    }
  };

  const heroStage = document.getElementById("hero-stage");
  const heroCaption = document.getElementById("showcase-caption");
  const heroImgs = Array.from(document.querySelectorAll("[data-shot-img]"));

  const heroSwitcher = createWaterDropletSegmented(document.getElementById("hero-switcher"), (tabEl) => {
    const mode = tabEl.getAttribute("data-shot-tab") || "light";
    const meta = HERO_META[mode] || HERO_META.light;
    for (const img of heroImgs) {
      img.classList.toggle("is-active", img.getAttribute("data-shot-img") === mode);
    }
    if (heroCaption) heroCaption.textContent = meta.caption;
    if (heroStage) {
      heroStage.setAttribute("data-zoom-src", meta.src);
      heroStage.setAttribute("data-zoom-title", meta.title);
      heroStage.setAttribute("data-zoom-desc", meta.desc);
    }
  });

  /* 4. New v1.0.0 Quota Spotlight Switcher (Light <-> Dark) */
  const QUOTA_META = {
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
  };

  const quotaStage = document.getElementById("quota-stage");
  const quotaCaption = document.getElementById("quota-caption");
  const quotaImgs = Array.from(document.querySelectorAll("[data-quota-img]"));

  const quotaSwitcher = createWaterDropletSegmented(document.getElementById("quota-switcher"), (tabEl) => {
    const mode = tabEl.getAttribute("data-quota-tab") || "light";
    const meta = QUOTA_META[mode] || QUOTA_META.light;
    for (const img of quotaImgs) {
      img.classList.toggle("is-active", img.getAttribute("data-quota-img") === mode);
    }
    if (quotaCaption) quotaCaption.textContent = meta.caption;
    if (quotaStage) {
      quotaStage.setAttribute("data-zoom-src", meta.src);
      quotaStage.setAttribute("data-zoom-title", meta.title);
      quotaStage.setAttribute("data-zoom-desc", meta.desc);
    }
  });

  /* 5. New v1.0.0 Model Charts 3-View Switcher */
  const CHARTS_META = {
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
  };

  const chartsStage = document.getElementById("charts-stage");
  const chartsCaption = document.getElementById("charts-caption");
  const chartsImgs = Array.from(document.querySelectorAll("[data-chart-img]"));

  const chartsSwitcher = createWaterDropletSegmented(document.getElementById("charts-switcher"), (tabEl) => {
    const mode = tabEl.getAttribute("data-chart-tab") || "trends-light";
    const meta = CHARTS_META[mode] || CHARTS_META["trends-light"];
    for (const img of chartsImgs) {
      img.classList.toggle("is-active", img.getAttribute("data-chart-img") === mode);
    }
    if (chartsCaption) chartsCaption.textContent = meta.caption;
    if (chartsStage) {
      chartsStage.setAttribute("data-zoom-src", meta.src);
      chartsStage.setAttribute("data-zoom-title", meta.title);
      chartsStage.setAttribute("data-zoom-desc", meta.desc);
    }
  });

  /* 6. Dual Theme (Daylight Default <-> Obsidian Mica Dark) */
  function getInitialTheme() {
    try {
      const saved = window.localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      /* ignore */
    }
    return "light";
  }

  function applyTheme(theme, persist, syncPreviews) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        window.localStorage.setItem(THEME_KEY, theme);
      } catch {
        /* ignore */
      }
    }
    if (syncPreviews) {
      if (heroSwitcher) {
        heroSwitcher.selectByPredicate((t) => t.getAttribute("data-shot-tab") === theme, true);
      }
      if (quotaSwitcher) {
        quotaSwitcher.selectByPredicate((t) => t.getAttribute("data-quota-tab") === theme, true);
      }
      if (chartsSwitcher) {
        const curChartTab = chartsSwitcher.getActive()?.getAttribute("data-chart-tab");
        if (curChartTab !== "overview") {
          const targetChartTab = theme === "dark" ? "trends-dark" : "trends-light";
          chartsSwitcher.selectByPredicate((t) => t.getAttribute("data-chart-tab") === targetChartTab, true);
        }
      }
    }
  }

  const initialTheme = getInitialTheme();
  applyTheme(initialTheme, false, initialTheme === "dark");

  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(next, true, true);
    });
  }

  /* 7. Rule 9: Breathing Data — Odometer & Meniscus Liquid Cup */
  const SCENARIOS = {
    all: {
      total: "3,953,631,506",
      approx: "约 39.54 亿 · 估算总成本 $1,119",
      input: "4.16 亿",
      cache: "35.17 亿",
      output: "2045.85 万",
      cost: "$1,119",
      hitRate: "89%",
      levelY: 24,
      caption: "全年累计 89% 输入命中缓存，显著压缩长上下文对话的真实支出。"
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
  };

  const accNodes = {
    total: document.getElementById("acc-total"),
    approx: document.getElementById("acc-total-approx"),
    input: document.getElementById("acc-input"),
    cache: document.getElementById("acc-cache"),
    output: document.getElementById("acc-output"),
    cost: document.getElementById("acc-cost"),
    hitRate: document.getElementById("acc-hit-rate"),
    caption: document.getElementById("acc-hit-caption"),
    level: document.getElementById("meniscus-level")
  };

  function rollOdometer(el, nextText) {
    if (!el || el.textContent === nextText) return;
    if (reducedMotion.matches) {
      el.textContent = nextText;
      return;
    }
    el.classList.add("is-rolling");
    window.setTimeout(() => {
      el.textContent = nextText;
      el.classList.remove("is-rolling");
    }, 95);
  }

  createWaterDropletSegmented(document.getElementById("scenario-switcher"), (tabEl) => {
    const key = tabEl.getAttribute("data-scenario") || "all";
    const s = SCENARIOS[key] || SCENARIOS.all;
    rollOdometer(accNodes.total, s.total);
    rollOdometer(accNodes.input, s.input);
    rollOdometer(accNodes.cache, s.cache);
    rollOdometer(accNodes.output, s.output);
    rollOdometer(accNodes.cost, s.cost);
    rollOdometer(accNodes.hitRate, s.hitRate);
    if (accNodes.approx) accNodes.approx.textContent = s.approx;
    if (accNodes.caption) accNodes.caption.textContent = s.caption;
    if (accNodes.level) accNodes.level.style.transform = `translateY(${s.levelY}px)`;
  });

  // Re-snap all water droplet thumbs once web fonts settle
  window.addEventListener("load", () => {
    for (const sw of allSwitchers) sw.snap();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      for (const sw of allSwitchers) sw.snap();
    });
  }

  /* 8. Pointer-Following Specular Sheen (Event Delegation) */
  if (!reducedMotion.matches) {
    document.addEventListener(
      "pointermove",
      (event) => {
        const card = event.target instanceof Element ? event.target.closest(".pointer-glow") : null;
        if (!card) return;
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--light-x", `${(event.clientX - rect.left).toFixed(1)}px`);
        card.style.setProperty("--light-y", `${(event.clientY - rect.top).toFixed(1)}px`);
      },
      { passive: true }
    );
  }

  /* 9. Rule 6: 0.20s In-Place Zoom Lightbox with Zero-Ghost Text Isolation */
  const backdrop = document.getElementById("detail-backdrop");
  const detailShell = document.getElementById("detail-morph-shell");
  const detailImg = document.getElementById("detail-img");
  const detailTitle = document.getElementById("detail-title");
  const detailDesc = document.getElementById("detail-desc");
  const detailCloseBtn = document.getElementById("detail-close");

  let activeSourceEl = null;
  let isZoomOpen = false;
  let closeTimer = 0;

  function openCardInPlace(sourceEl) {
    if (!backdrop || !detailShell || !detailImg || isZoomOpen) return;
    window.clearTimeout(closeTimer);
    activeSourceEl = sourceEl;
    isZoomOpen = true;

    const src = sourceEl.getAttribute("data-zoom-src") || "";
    const title = sourceEl.getAttribute("data-zoom-title") || "实机高清预览";
    const desc = sourceEl.getAttribute("data-zoom-desc") || "";

    detailImg.src = src;
    detailImg.alt = title;
    if (detailTitle) detailTitle.textContent = title;
    if (detailDesc) detailDesc.textContent = desc;

    // 0-55ms: source labels fade out cleanly so text never ghosts
    sourceEl.classList.add("source-row-ghost-out");
    backdrop.hidden = false;

    if (reducedMotion.matches) {
      backdrop.classList.add("is-open");
      detailShell.style.transform = "";
      detailShell.classList.add("is-open");
      if (detailCloseBtn) detailCloseBtn.focus();
      return;
    }

    const from = sourceEl.getBoundingClientRect();
    detailShell.style.transition = "none";
    detailShell.style.transform = "none";
    const to = detailShell.getBoundingClientRect();

    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = Math.max(0.2, from.width / Math.max(1, to.width));
    const sy = Math.max(0.2, from.height / Math.max(1, to.height));

    detailShell.style.transformOrigin = "top left";
    detailShell.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    void detailShell.getBoundingClientRect();

    backdrop.classList.add("is-open");
    detailShell.style.transition = "transform 210ms cubic-bezier(0.22, 1, 0.36, 1)";
    detailShell.style.transform = "translate3d(0, 0, 0) scale(1, 1)";
    detailShell.classList.add("is-open");
    if (detailCloseBtn) detailCloseBtn.focus();
  }

  function closeCardInPlace() {
    if (!backdrop || !detailShell || !isZoomOpen) return;
    isZoomOpen = false;
    const sourceEl = activeSourceEl;
    activeSourceEl = null;

    detailShell.classList.remove("is-open");
    backdrop.classList.remove("is-open");

    if (reducedMotion.matches || !sourceEl) {
      backdrop.hidden = true;
      detailShell.style.transform = "";
      if (sourceEl) sourceEl.classList.remove("source-row-ghost-out");
      return;
    }

    const from = sourceEl.getBoundingClientRect();
    detailShell.style.transition = "none";
    detailShell.style.transform = "none";
    const to = detailShell.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = Math.max(0.2, from.width / Math.max(1, to.width));
    const sy = Math.max(0.2, from.height / Math.max(1, to.height));

    void detailShell.getBoundingClientRect();
    detailShell.style.transition = "transform 200ms cubic-bezier(0.32, 0, 0.22, 1)";
    detailShell.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;

    closeTimer = window.setTimeout(() => {
      backdrop.hidden = true;
      detailShell.style.transform = "";
      sourceEl.classList.remove("source-row-ghost-out");
    }, 205);
  }

  for (const zoomable of document.querySelectorAll("[data-zoom-src]")) {
    zoomable.addEventListener("click", () => openCardInPlace(zoomable));
    zoomable.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openCardInPlace(zoomable);
      }
    });
  }

  if (detailCloseBtn) detailCloseBtn.addEventListener("click", closeCardInPlace);
  if (backdrop) {
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) closeCardInPlace();
    });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isZoomOpen) closeCardInPlace();
  });

  /* 10. Rule 7 (Parabolic Droplet Flight) + Rule 8 (Emerald Sparkle Burst & Completion Timestamp Snackbar) */
  const navTarget = document.getElementById("nav-status-target");
  const snackbar = document.getElementById("glass-snackbar");
  const snackMsg = document.getElementById("snack-msg");
  const snackStamp = document.getElementById("snack-stamp");
  let snackTimer = 0;

  function formatHHMM(date) {
    const h = String(date.getHours()).padStart(2, "0");
    const m = String(date.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  }

  function showGlassSnackbar(message) {
    if (!snackbar || !snackMsg || !snackStamp) return;
    window.clearTimeout(snackTimer);
    snackMsg.textContent = message;
    snackStamp.textContent = `完成于 ${formatHHMM(new Date())}`;
    snackbar.hidden = false;
    window.requestAnimationFrame(() => snackbar.classList.add("is-visible"));
    snackTimer = window.setTimeout(() => {
      snackbar.classList.remove("is-visible");
      window.setTimeout(() => {
        snackbar.hidden = true;
      }, 210);
    }, 2600);
  }

  function burstEmeraldSparkles(anchorEl) {
    if (!anchorEl || reducedMotion.matches) return;
    const r = anchorEl.getBoundingClientRect();
    const cx = r.left + r.width * 0.5;
    const cy = r.top + r.height * 0.5;
    for (let i = 0; i < 8; i++) {
      const p = document.createElement("span");
      const ang = (i / 8) * Math.PI * 2;
      const dist = 16 + (i % 2) * 8;
      p.style.cssText =
        "position:fixed;left:0;top:0;width:5px;height:5px;border-radius:50%;pointer-events:none;z-index:9999;" +
        "background:#10B981;box-shadow:0 0 8px rgba(16,185,129,0.75);" +
        `transform:translate3d(${cx}px,${cy}px,0) scale(1);transition:transform 360ms cubic-bezier(0.22,1,0.36,1),opacity 360ms ease;`;
      document.body.appendChild(p);
      window.requestAnimationFrame(() => {
        p.style.transform = `translate3d(${(cx + Math.cos(ang) * dist).toFixed(1)}px,${(cy + Math.sin(ang) * dist).toFixed(1)}px,0) scale(0.2)`;
        p.style.opacity = "0";
      });
      window.setTimeout(() => p.remove(), 380);
    }
  }

  function launchDropletFlight(fromEl, toEl, onArrive) {
    if (!fromEl || !toEl || reducedMotion.matches) {
      if (onArrive) onArrive();
      return;
    }
    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    const x0 = a.left + a.width * 0.5;
    const y0 = a.top + a.height * 0.5;
    const x1 = b.left + b.width * 0.5;
    const y1 = b.top + b.height * 0.5;
    const cx = (x0 + x1) * 0.5 - 40;
    const cy = Math.min(y0, y1) - 110;

    const drop = document.createElement("div");
    drop.style.cssText =
      "position:fixed;left:0;top:0;width:16px;height:16px;border-radius:50%;z-index:9999;pointer-events:none;" +
      "background:radial-gradient(circle at 32% 30%, #A7F3D0 0%, #10B981 55%, #047857 100%);" +
      "box-shadow:0 0 18px rgba(16,185,129,0.68), inset 0 1.5px 2px rgba(255,255,255,0.9);";
    document.body.appendChild(drop);

    const dur = 400;
    const t0 = performance.now();
    function tick(now) {
      const raw = Math.min(1, (now - t0) / dur);
      const u = 1 - Math.pow(1 - raw, 3);
      const inv = 1 - u;
      const x = inv * inv * x0 + 2 * inv * u * cx + u * u * x1;
      const y = inv * inv * y0 + 2 * inv * u * cy + u * u * y1;
      const stretch = 1 + Math.sin(raw * Math.PI) * 0.52;
      const angle = Math.atan2(y1 - y0, x1 - x0);
      drop.style.transform = `translate3d(${(x - 8).toFixed(1)}px, ${(y - 8).toFixed(1)}px, 0) rotate(${angle.toFixed(3)}rad) scaleX(${stretch.toFixed(2)}) scaleY(${(1 / Math.sqrt(stretch)).toFixed(2)})`;
      if (raw < 1) {
        window.requestAnimationFrame(tick);
      } else {
        drop.remove();
        if (onArrive) onArrive();
      }
    }
    window.requestAnimationFrame(tick);
  }

  for (const btn of document.querySelectorAll(".copy-btn[data-copy-target]")) {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-copy-target");
      const label = btn.getAttribute("data-copy-label") || "内容";
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      const text = target.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        const original = btn.textContent;
        btn.textContent = "已复制";
        burstEmeraldSparkles(btn);
        const flightTarget =
          navTarget && navTarget.getBoundingClientRect().width > 0
            ? navTarget
            : document.querySelector(".brand");
        launchDropletFlight(btn, flightTarget, () => {
          if (flightTarget) {
            flightTarget.classList.add("is-hit");
            burstEmeraldSparkles(flightTarget);
            window.setTimeout(() => flightTarget.classList.remove("is-hit"), 320);
          }
        });
        showGlassSnackbar(`已复制${label}`);
        window.setTimeout(() => {
          btn.textContent = original;
        }, 1600);
      } catch {
        showGlassSnackbar("当前环境不支持自动复制，请手动选择复制");
      }
    });
  }

  /* 11. Scroll Reveal */
  const reveals = Array.from(document.querySelectorAll(".reveal"));
  const revealVisible = () => {
    const triggerBottom = window.innerHeight + 120;
    for (const el of reveals) {
      if (el.classList.contains("is-visible")) continue;
      if (el.getBoundingClientRect().top <= triggerBottom) {
        el.classList.add("is-visible");
      }
    }
  };

  if ("IntersectionObserver" in window && !reducedMotion.matches) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px 120px 0px" }
    );
    for (const el of reveals) observer.observe(el);
    window.addEventListener("scroll", revealVisible, { passive: true });
    revealVisible();
  } else {
    for (const el of reveals) el.classList.add("is-visible");
  }

  /* 12. Dynamic Latest GitHub Release Sync (Fallback: v1.0.0) */
  function formatExeSize(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return "exe";
    const mb = bytes / (1024 * 1024);
    return mb < 20 ? `约 ${mb.toFixed(1)} MB` : `约 ${Math.round(mb)} MB`;
  }

  async function syncLatestRelease() {
    try {
      const res = await fetch("https://api.github.com/repos/lhe-hl/TokenBoxes/releases/latest", {
        headers: { Accept: "application/vnd.github+json" }
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.tag_name) return;

      for (const el of document.querySelectorAll("[data-release-tag]")) {
        el.textContent = data.tag_name;
      }

      if (data.html_url) {
        for (const el of document.querySelectorAll("[data-release-page]")) {
          el.setAttribute("href", data.html_url);
        }
      }

      const exeAsset = Array.isArray(data.assets)
        ? data.assets.find((item) => typeof item.name === "string" && item.name.toLowerCase().endsWith(".exe"))
        : null;

      if (exeAsset && exeAsset.browser_download_url) {
        for (const el of document.querySelectorAll("[data-download-exe]")) {
          el.setAttribute("href", exeAsset.browser_download_url);
        }
        const sizeMb = formatExeSize(exeAsset.size);
        for (const el of document.querySelectorAll("[data-exe-meta]")) {
          el.textContent = sizeMb;
        }
        const note = document.getElementById("release-note");
        if (note) {
          note.textContent = `支持 Windows 10 / 11（复用系统预装 Edge WebView2）· ${exeAsset.name}（${sizeMb}）· 首次运行若 Windows SmartScreen 提示「已保护你的电脑」，点「更多信息 → 仍要运行」即可。`;
        }
      }
    } catch {
      /* offline or rate-limited: keep v1.0.0 defaults */
    }
  }

  void syncLatestRelease();
})();
