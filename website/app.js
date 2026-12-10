(() => {
  const THEME_KEY = "tokenboxes-site-theme";
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function getInitialTheme() {
    try {
      const saved = window.localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      /* ignore storage access errors */
    }
    return systemDark.matches ? "dark" : "light";
  }

  function applyTheme(theme, persist) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        window.localStorage.setItem(THEME_KEY, theme);
      } catch {
        /* ignore */
      }
    }
  }

  applyTheme(getInitialTheme(), false);

  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(next, true);
    });
  }

  systemDark.addEventListener("change", (event) => {
    try {
      const saved = window.localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark") return;
    } catch {
      /* ignore */
    }
    applyTheme(event.matches ? "dark" : "light", false);
  });

  // Screenshot showcase switcher
  const CAPTIONS = {
    today: "按日精准追踪：新输入、输出、缓存命中、美元总成本与 92% 缓存命中率",
    year: "全量累计视图：36.78 亿 Tokens 总览、美元总支出与近一年编码活跃热力图"
  };

  const tabButtons = document.querySelectorAll(".seg-btn[data-view]");
  const shotImages = document.querySelectorAll(".stage-img[data-shot]");
  const captionNode = document.getElementById("showcase-caption");

  for (const btn of tabButtons) {
    btn.addEventListener("click", () => {
      const view = btn.getAttribute("data-view");
      if (!view) return;

      for (const item of tabButtons) {
        const active = item === btn;
        item.classList.toggle("is-active", active);
        item.setAttribute("aria-selected", String(active));
      }

      for (const img of shotImages) {
        img.classList.toggle("is-active", img.getAttribute("data-shot") === view);
      }

      if (captionNode && CAPTIONS[view]) {
        captionNode.textContent = CAPTIONS[view];
      }
    });
  }

  // Subtle 3D tilt on screenshot showcase
  const stage = document.getElementById("tilt-stage");
  if (stage && !reducedMotion.matches) {
    stage.addEventListener("pointermove", (event) => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (event.clientX - rect.left) / rect.width - 0.5;
      const ny = (event.clientY - rect.top) / rect.height - 0.5;
      stage.style.transform = `perspective(1200px) rotateX(${(-ny * 3.2).toFixed(2)}deg) rotateY(${(nx * 4).toFixed(2)}deg)`;
    });
    stage.addEventListener("pointerleave", () => {
      stage.style.transform = "";
    });
  }

  // Copy CLI snippet
  for (const btn of document.querySelectorAll(".copy-btn[data-copy-target]")) {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-copy-target");
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      const text = target.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        const original = btn.textContent;
        btn.textContent = "已复制";
        window.setTimeout(() => {
          btn.textContent = original;
        }, 1600);
      } catch {
        btn.textContent = "请手动复制";
      }
    });
  }

  // Scroll reveal (guarantees elements in or above viewport are never stuck hidden)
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

  // Fetch latest GitHub Release dynamically (graceful fallback to v0.1.1)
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
        const sizeMb = exeAsset.size ? `${Math.round(exeAsset.size / (1024 * 1024))} MB` : "exe";
        for (const el of document.querySelectorAll("[data-exe-meta]")) {
          el.textContent = sizeMb;
        }
        const note = document.getElementById("release-note");
        if (note) {
          note.textContent = `支持 Windows 10 / 11 · ${exeAsset.name}（${sizeMb}）· 首次运行若弹出 SmartScreen 提示，点「更多信息 → 仍要运行」即可。`;
        }
      }
    } catch {
      /* offline or rate-limited: keep v0.1.1 defaults */
    }
  }

  void syncLatestRelease();
})();
