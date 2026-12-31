(() => {
  const I18N = window.TOKENBOXES_I18N;
  const THEME_KEY = "tokenboxes-site-theme-v3";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const SPRING_PRESETS = {
    smooth: { k: 300, c: 35 },
    snappy: { k: 420, c: 30 },
    droplet: { k: 340, c: 16 }
  };

  let currentLocale = I18N.resolveInitialLocale();
  let latestReleaseData = null;
  let currentScenarioKey = "all";

  function tr(key) {
    return I18N.TEXT[currentLocale]?.[key] ?? I18N.TEXT["zh-CN"]?.[key] ?? key;
  }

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
        window.cancelAnimationFrame(raf);
        raf = 0;
        const active = tabs.find((t) => t.classList.contains("is-active")) || tabs[0];
        snapTo(active);
      },
      selectByPredicate(pred, animate = true) {
        const found = tabs.find(pred);
        if (found) selectTab(found, animate);
      }
    };

    allSwitchers.push(controller);
    return controller;
  }

  /* 3. Dynamic Stage Meta Sync */
  const heroStage = document.getElementById("hero-stage");
  const heroCaption = document.getElementById("showcase-caption");
  const heroImgs = Array.from(document.querySelectorAll("[data-shot-img]"));

  function syncHeroMeta(mode) {
    const table = I18N.HERO_META[currentLocale] || I18N.HERO_META["zh-CN"];
    const meta = table[mode] || table.light;
    for (const img of heroImgs) {
      img.classList.toggle("is-active", img.getAttribute("data-shot-img") === mode);
    }
    if (heroCaption) heroCaption.textContent = meta.caption;
    if (heroStage) {
      heroStage.setAttribute("data-zoom-src", meta.src);
      heroStage.setAttribute("data-zoom-title", meta.title);
      heroStage.setAttribute("data-zoom-desc", meta.desc);
    }
  }

  const heroSwitcher = createWaterDropletSegmented(document.getElementById("hero-switcher"), (tabEl) => {
    syncHeroMeta(tabEl.getAttribute("data-shot-tab") || "light");
  });

  const quotaStage = document.getElementById("quota-stage");
  const quotaCaption = document.getElementById("quota-caption");
  const quotaImgs = Array.from(document.querySelectorAll("[data-quota-img]"));

  function syncQuotaMeta(mode) {
    const table = I18N.QUOTA_META[currentLocale] || I18N.QUOTA_META["zh-CN"];
    const meta = table[mode] || table.light;
    for (const img of quotaImgs) {
      img.classList.toggle("is-active", img.getAttribute("data-quota-img") === mode);
    }
    if (quotaCaption) quotaCaption.textContent = meta.caption;
    if (quotaStage) {
      quotaStage.setAttribute("data-zoom-src", meta.src);
      quotaStage.setAttribute("data-zoom-title", meta.title);
      quotaStage.setAttribute("data-zoom-desc", meta.desc);
    }
  }

  const quotaSwitcher = createWaterDropletSegmented(document.getElementById("quota-switcher"), (tabEl) => {
    syncQuotaMeta(tabEl.getAttribute("data-quota-tab") || "light");
  });

  const chartsStage = document.getElementById("charts-stage");
  const chartsCaption = document.getElementById("charts-caption");
  const chartsImgs = Array.from(document.querySelectorAll("[data-chart-img]"));

  function syncChartsMeta(mode) {
    const table = I18N.CHARTS_META[currentLocale] || I18N.CHARTS_META["zh-CN"];
    const meta = table[mode] || table["trends-light"];
    for (const img of chartsImgs) {
      img.classList.toggle("is-active", img.getAttribute("data-chart-img") === mode);
    }
    if (chartsCaption) chartsCaption.textContent = meta.caption;
    if (chartsStage) {
      chartsStage.setAttribute("data-zoom-src", meta.src);
      chartsStage.setAttribute("data-zoom-title", meta.title);
      chartsStage.setAttribute("data-zoom-desc", meta.desc);
    }
  }

  const chartsSwitcher = createWaterDropletSegmented(document.getElementById("charts-switcher"), (tabEl) => {
    syncChartsMeta(tabEl.getAttribute("data-chart-tab") || "trends-light");
  });

  /* 4. Accounting Odometer & Meniscus Cup */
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

  function rollOdometer(el, nextText, animate = true) {
    if (!el || el.textContent === nextText) return;
    if (!animate || reducedMotion.matches) {
      el.textContent = nextText;
      return;
    }
    el.classList.add("is-rolling");
    window.setTimeout(() => {
      el.textContent = nextText;
      el.classList.remove("is-rolling");
    }, 95);
  }

  function applyScenario(key, animate = true) {
    currentScenarioKey = key;
    const table = I18N.SCENARIOS[currentLocale] || I18N.SCENARIOS["zh-CN"];
    const s = table[key] || table.all;
    rollOdometer(accNodes.total, s.total, animate);
    rollOdometer(accNodes.input, s.input, animate);
    rollOdometer(accNodes.cache, s.cache, animate);
    rollOdometer(accNodes.output, s.output, animate);
    rollOdometer(accNodes.cost, s.cost, animate);
    rollOdometer(accNodes.hitRate, s.hitRate, animate);
    if (accNodes.approx) accNodes.approx.textContent = s.approx;
    if (accNodes.caption) accNodes.caption.textContent = s.caption;
    if (accNodes.level) accNodes.level.style.transform = `translateY(${s.levelY}px)`;
  }

  createWaterDropletSegmented(document.getElementById("scenario-switcher"), (tabEl) => {
    applyScenario(tabEl.getAttribute("data-scenario") || "all", true);
  });

  /* 5. Full Bilingual Localization Engine */
  const langToggle = document.getElementById("lang-toggle");
  const langMenu = document.getElementById("lang-menu");
  const langShort = document.getElementById("lang-short");
  const langWrap = document.getElementById("lang-wrap");
  const langOptionButtons = Array.from(document.querySelectorAll("[data-lang-option]"));

  function formatExeSize(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return "exe";
    const mb = bytes / (1024 * 1024);
    return mb < 20 ? tr("release.sizeLt20")(mb) : tr("release.sizeGte20")(mb);
  }

  function applyReleaseData() {
    if (!latestReleaseData || !latestReleaseData.tag_name) {
      for (const el of document.querySelectorAll("[data-exe-meta]")) {
        el.textContent = tr("release.fallbackSize");
      }
      return;
    }

    for (const el of document.querySelectorAll("[data-release-tag]")) {
      el.textContent = latestReleaseData.tag_name;
    }
    if (latestReleaseData.html_url) {
      for (const el of document.querySelectorAll("[data-release-page]")) {
        el.setAttribute("href", latestReleaseData.html_url);
      }
    }

    const exeAsset = Array.isArray(latestReleaseData.assets)
      ? latestReleaseData.assets.find(
          (item) => typeof item.name === "string" && item.name.toLowerCase().endsWith(".exe")
        )
      : null;

    if (exeAsset && exeAsset.browser_download_url) {
      for (const el of document.querySelectorAll("[data-download-exe]")) {
        el.setAttribute("href", exeAsset.browser_download_url);
      }
      const sizeText = formatExeSize(exeAsset.size);
      for (const el of document.querySelectorAll("[data-exe-meta]")) {
        el.textContent = sizeText;
      }
      const note = document.getElementById("release-note");
      if (note) {
        note.textContent = tr("release.note")(exeAsset.name, sizeText);
      }
    }
  }

  function applyLocaleImages(locale) {
    const attr = locale === "en" ? "data-src-en" : "data-src-zh";
    for (const img of document.querySelectorAll("img[data-src-zh][data-src-en]")) {
      const nextSrc = img.getAttribute(attr);
      if (nextSrc && img.getAttribute("src") !== nextSrc) {
        img.setAttribute("src", nextSrc);
      }
    }
  }

  function applyClassicZoomMeta(locale) {
    const table = I18N.CLASSIC_ZOOM_META[locale] || I18N.CLASSIC_ZOOM_META["zh-CN"];
    for (const card of document.querySelectorAll("[data-classic-id]")) {
      const id = card.getAttribute("data-classic-id");
      const meta = id ? table[id] : null;
      if (!meta) continue;
      card.setAttribute("data-zoom-src", meta.src);
      card.setAttribute("data-zoom-title", meta.title);
      card.setAttribute("data-zoom-desc", meta.desc);
    }
  }

  function applyLocale(locale, persist) {
    currentLocale = locale === "en" ? "en" : "zh-CN";
    document.documentElement.lang = currentLocale;
    document.documentElement.dataset.lang = currentLocale;
    document.title = tr("meta.title");

    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) descMeta.setAttribute("content", tr("meta.description"));

    if (persist) {
      try {
        window.localStorage.setItem(I18N.LANG_KEY, currentLocale);
      } catch {
        /* ignore */
      }
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.has("lang")) {
          url.searchParams.set("lang", currentLocale);
          window.history.replaceState({}, "", url.toString());
        }
      } catch {
        /* ignore */
      }
    }

    for (const el of document.querySelectorAll("[data-i18n]")) {
      const key = el.getAttribute("data-i18n");
      const val = tr(key);
      if (typeof val === "string") el.textContent = val;
    }

    for (const el of document.querySelectorAll("[data-i18n-html]")) {
      const key = el.getAttribute("data-i18n-html");
      const val = tr(key);
      if (typeof val === "string") el.innerHTML = val;
    }

    for (const el of document.querySelectorAll("[data-i18n-aria]")) {
      const key = el.getAttribute("data-i18n-aria");
      const val = tr(key);
      if (typeof val === "string") el.setAttribute("aria-label", val);
    }

    for (const el of document.querySelectorAll("[data-i18n-title]")) {
      const key = el.getAttribute("data-i18n-title");
      const val = tr(key);
      if (typeof val === "string") el.setAttribute("title", val);
    }

    for (const el of document.querySelectorAll("[data-i18n-alt]")) {
      const key = el.getAttribute("data-i18n-alt");
      const val = tr(key);
      if (typeof val === "string") el.setAttribute("alt", val);
    }

    for (const el of document.querySelectorAll("[data-i18n-copy-label]")) {
      const key = el.getAttribute("data-i18n-copy-label");
      const val = tr(key);
      if (typeof val === "string") el.setAttribute("data-copy-label", val);
    }

    const activeOpt =
      I18N.LANG_OPTIONS.find((item) => item.id === currentLocale) || I18N.LANG_OPTIONS[0];
    if (langShort) langShort.textContent = activeOpt.short;
    for (const btn of langOptionButtons) {
      const selected = btn.getAttribute("data-lang-option") === currentLocale;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", String(selected));
    }

    applyLocaleImages(currentLocale);
    syncHeroMeta(heroSwitcher?.getActive()?.getAttribute("data-shot-tab") || "light");
    syncQuotaMeta(quotaSwitcher?.getActive()?.getAttribute("data-quota-tab") || "light");
    syncChartsMeta(chartsSwitcher?.getActive()?.getAttribute("data-chart-tab") || "trends-light");
    applyClassicZoomMeta(currentLocale);
    applyScenario(currentScenarioKey, false);
    applyReleaseData();

    window.requestAnimationFrame(() => {
      for (const sw of allSwitchers) sw.snap();
    });
  }

  function setLangMenuOpen(open) {
    if (!langToggle || !langMenu) return;
    langMenu.hidden = !open;
    langToggle.classList.toggle("is-open", open);
    langToggle.setAttribute("aria-expanded", String(open));
  }

  if (langToggle && langMenu) {
    langToggle.addEventListener("click", (event) => {
      event.stopPropagation();
      setLangMenuOpen(langMenu.hidden);
    });
    for (const btn of langOptionButtons) {
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        const next = btn.getAttribute("data-lang-option") || "zh-CN";
        setLangMenuOpen(false);
        if (next !== currentLocale) {
          applyLocale(next, true);
        }
      });
    }
    document.addEventListener("click", (event) => {
      if (!langMenu.hidden && langWrap && event.target instanceof Node && !langWrap.contains(event.target)) {
        setLangMenuOpen(false);
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !langMenu.hidden) {
        setLangMenuOpen(false);
        langToggle.focus();
      }
    });
  }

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

  // Apply initial locale & theme synchronously before splash fades
  applyLocale(currentLocale, false);
  const initialTheme = getInitialTheme();
  applyTheme(initialTheme, false, initialTheme === "dark");

  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(next, true, true);
    });
  }

  window.addEventListener("load", () => {
    for (const sw of allSwitchers) sw.snap();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      for (const sw of allSwitchers) sw.snap();
    });
  }

  /* 7. Pointer-Following Specular Sheen */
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

  /* 8. Rule 6: 0.20s In-Place Zoom Lightbox with Zero-Ghost Text Isolation */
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
    const title = sourceEl.getAttribute("data-zoom-title") || tr("lightbox.defaultTitle");
    const desc = sourceEl.getAttribute("data-zoom-desc") || "";

    detailImg.src = src;
    detailImg.alt = title;
    if (detailTitle) detailTitle.textContent = title;
    if (detailDesc) detailDesc.textContent = desc;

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

  /* 9. Rule 7 (Parabolic Droplet Flight) + Rule 8 (Emerald Sparkle Burst & Completion Timestamp Snackbar) */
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
    snackStamp.textContent = tr("snackbar.doneAt")(formatHHMM(new Date()));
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
      const label = btn.getAttribute("data-copy-label") || "";
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      const text = target.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        const original = btn.textContent;
        btn.textContent = tr("snackbar.copiedBtn");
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
        showGlassSnackbar(`${tr("snackbar.copiedPrefix")}${label}`);
        window.setTimeout(() => {
          if (btn.textContent === tr("snackbar.copiedBtn")) {
            btn.textContent =
              btn.getAttribute("data-i18n") ? tr(btn.getAttribute("data-i18n")) : original;
          }
        }, 1600);
      } catch {
        showGlassSnackbar(tr("snackbar.copyUnsupported"));
      }
    });
  }

  /* 10. Scroll Reveal */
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

  /* 11. Dynamic Latest GitHub Release Sync (Fallback: v1.0.0) */
  async function syncLatestRelease() {
    try {
      const res = await fetch("https://api.github.com/repos/lhe-hl/TokenBoxes/releases/latest", {
        headers: { Accept: "application/vnd.github+json" }
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.tag_name) return;
      latestReleaseData = data;
      applyReleaseData();
    } catch {
      /* offline or rate-limited: keep v1.0.0 defaults */
    }
  }

  void syncLatestRelease();
})();
