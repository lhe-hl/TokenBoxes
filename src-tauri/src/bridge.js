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
    getWeek() {
      return invoke("widget_week");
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
    ".droplet-segmented",
    ".popover-backdrop",
    ".toolbar",
    ".sources",
    ".toolbar-end",
    ".dropdown-wrap",
    ".refresh-combo",
    ".popover"
  ].join(", ");

  document.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.detail > 1 || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (!target.closest(".topbar")) return;
    if (target.closest(NO_DRAG_SELECTOR)) return;
    if (document.querySelector(".card.has-open-popover")) return;

    event.preventDefault();
    invoke("widget_start_dragging").catch(() => {});
  });
})();
