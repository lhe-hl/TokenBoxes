(function initTokenBoxesTauriBridge() {
  if (window.__TOKENBOXES_TAURI_BRIDGE__) return;
  window.__TOKENBOXES_TAURI_BRIDGE__ = true;

  function invoke(cmd, args) {
    const internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") {
      return Promise.reject(new Error("Tauri IPC bridge is unavailable"));
    }
    return internals.invoke(cmd, args);
  }

  // Expose the exact `window.widget` contract from `src/renderer/src/types.d.ts`
  // so `src/renderer/` stays 100% shared with Electron with zero modifications.
  window.widget = Object.freeze({
    minimize() {
      invoke("widget_minimize").catch(() => {});
    },
    close() {
      invoke("widget_close").catch(() => {});
    },
    setTheme(theme) {
      if (theme === "light" || theme === "dark") {
        invoke("widget_set_theme", { theme }).catch(() => {});
      }
    },
    getLocale() {
      return invoke("widget_get_locale");
    },
    setLanguage(lang) {
      if (typeof lang === "string" && lang.trim()) {
        invoke("widget_set_locale", { locale: lang.trim() }).catch(() => {});
      }
    },
    setLocale(locale) {
      if (typeof locale === "string" && locale.trim()) {
        return invoke("widget_set_locale", { locale: locale.trim() }).catch(() => null);
      }
      return Promise.resolve(null);
    },
    getWeek(options) {
      let locale = null;
      if (typeof options === "string") {
        locale = options.trim() || null;
      } else if (options && typeof options === "object") {
        const lang = typeof options.lang === "string" ? options.lang.trim() : "";
        const loc = typeof options.locale === "string" ? options.locale.trim() : "";
        locale = lang || loc || null;
      }
      return invoke("widget_week", { locale });
    },
    getQuota(options) {
      return invoke("widget_quota", { options: options ?? null });
    }
  });

  // Match the exact `-webkit-app-region: drag / no-drag` rules in `src/renderer/src/styles.css`.
  const NO_DRAG_SELECTOR = [
    "button",
    "a",
    "input",
    "select",
    "textarea",
    "label",
    "[role='button']",
    "[role='tab']",
    "[contenteditable='true']",
    ".window-controls",
    ".lang-wrap",
    ".droplet-segmented",
    ".popover-backdrop",
    ".toolbar",
    ".sources",
    ".toolbar-end",
    ".dropdown-wrap",
    ".refresh-combo",
    ".popover"
  ].join(", ");

  // `main.ts` closes open popovers on `pointerdown` before `mousedown` fires, which would
  // otherwise clear `.card.has-open-popover` and let a topbar dismissal click drag the window.
  let suppressDragForOpenPopover = false;
  document.addEventListener(
    "pointerdown",
    () => {
      suppressDragForOpenPopover = Boolean(
        document.querySelector(".card.has-open-popover")
      );
    },
    true
  );
  document.addEventListener("pointercancel", () => {
    suppressDragForOpenPopover = false;
  });

  document.addEventListener("mousedown", (event) => {
    const wasPopoverOpen = suppressDragForOpenPopover;
    suppressDragForOpenPopover = false;
    if (event.button !== 0 || event.detail > 1 || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (!target.closest(".topbar")) return;
    if (target.closest(NO_DRAG_SELECTOR)) return;
    if (wasPopoverOpen || document.querySelector(".card.has-open-popover")) return;

    event.preventDefault();
    invoke("widget_start_dragging").catch(() => {});
  });
})();
