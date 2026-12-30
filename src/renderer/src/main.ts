import antigravityIconUrl from "./assets/icons/antigravity.svg";
import deepseekIconUrl from "./assets/icons/deepseek.svg";
import workbuddyIconUrl from "./assets/icons/workbuddy.svg";
import zcodeIconUrl from "./assets/icons/zcode.png";
import { createWaterDropletSegmented } from "./droplet-segmented";
import {
  getLocale,
  LOCALE_OPTIONS,
  localizeBackendMessage,
  setLocale,
  t,
  type Locale
} from "./i18n";
import {
  buildModelChartsData,
  DEFAULT_VISIBLE_LEGEND,
  DEFAULT_VISIBLE_SHARE_MODELS,
  type ModelChartsBundle,
  type ModelShareSpec,
  type ModelTrendSpec
} from "./model-charts";
import {
  formatTimeShort,
  getQuotaSourceMeta,
  QUOTA_SOURCE_ORDER,
  renderQuotaBoard,
  type QuotaBatchResponse,
  type QuotaCardState,
  type QuotaQueryOptions,
  type QuotaSourceId,
  type SourceQuota
} from "./quota";
import type {
  ModelShareChartHandle,
  ModelTrendChartHandle,
  UsageChartSpec
} from "./usage-chart";
import {
  findModelPrice,
  formatExact,
  formatHitRate,
  formatUsd,
  formatWan,
  modelCost,
  normalizeReportModels,
  hitRate,
  productCounts,
  sumModels,
  totalTokens,
  type ModelUsage,
  type TokenCounts,
  type UsageReport
} from "./tokens";

const REFRESH_SECONDS_OPTIONS = [5, 10, 30, 60] as const;

const DATE_PRESETS = [
  { id: "all" },
  { id: "today", days: 1 },
  { id: "7d", days: 7 },
  { id: "14d", days: 14 },
  { id: "30d", days: 30 }
] as const;

type PresetId = (typeof DATE_PRESETS)[number]["id"];
type DatePreset = PresetId | "custom";
type OpenPopover = "model" | "refresh" | "date" | "language" | null;
type ViewId = "stats" | "quota";

const QUOTA_AUTO_REFRESH_MS = 5 * 60 * 1000;
const QUOTA_COUNTDOWN_TICK_MS = 60 * 1000;

interface DateFilter {
  preset: DatePreset;
  start: string;
  end: string;
  followNow: boolean;
}

const ICON_SOURCE_ALL =
  `<svg class="source-icon source-icon-stroke" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.75"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.75"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.75"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.75"/></svg>`;
const ICON_SOURCE_CLAUDE =
  `<svg class="source-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" fill="#D97757" fill-rule="nonzero"/></svg>`;
const ICON_SOURCE_CODEX =
  `<svg class="source-icon" fill="currentColor" fill-rule="evenodd" viewBox="0 0 24 24" aria-hidden="true"><path d="M21.55 10.004a5.416 5.416 0 00-.478-4.501c-1.217-2.09-3.662-3.166-6.05-2.66A5.59 5.59 0 0010.831 1C8.39.995 6.224 2.546 5.473 4.838A5.553 5.553 0 001.76 7.496a5.487 5.487 0 00.691 6.5 5.416 5.416 0 00.477 4.502c1.217 2.09 3.662 3.165 6.05 2.66A5.586 5.586 0 0013.168 23c2.443.006 4.61-1.546 5.361-3.84a5.553 5.553 0 003.715-2.66 5.488 5.488 0 00-.693-6.497v.001zm-8.381 11.558a4.199 4.199 0 01-2.675-.954c.034-.018.093-.05.132-.074l4.44-2.53a.71.71 0 00.364-.623v-6.176l1.877 1.069c.02.01.033.029.036.05v5.115c-.003 2.274-1.87 4.118-4.174 4.123zM4.192 17.78a4.059 4.059 0 01-.498-2.763c.032.02.09.055.131.078l4.44 2.53c.225.13.504.13.73 0l5.42-3.088v2.138a.068.068 0 01-.027.057L9.9 19.288c-1.999 1.136-4.552.46-5.707-1.51h-.001zM3.023 8.216A4.15 4.15 0 015.198 6.41l-.002.151v5.06a.711.711 0 00.364.624l5.42 3.087-1.876 1.07a.067.067 0 01-.063.005l-4.489-2.559c-1.995-1.14-2.679-3.658-1.53-5.63h.001zm15.417 3.54l-5.42-3.088L14.896 7.6a.067.067 0 01.063-.006l4.489 2.557c1.998 1.14 2.683 3.662 1.529 5.633a4.163 4.163 0 01-2.174 1.807V12.38a.71.71 0 00-.363-.623zm1.867-2.773a6.04 6.04 0 00-.132-.078l-4.44-2.53a.731.731 0 00-.729 0l-5.42 3.088V7.325a.068.068 0 01.027-.057L14.1 4.713c2-1.137 4.555-.46 5.707 1.513.487.833.664 1.809.499 2.757h.001zm-11.741 3.81l-1.877-1.068a.065.065 0 01-.036-.051V6.559c.001-2.277 1.873-4.122 4.181-4.12.976 0 1.92.338 2.671.954-.034.018-.092.05-.131.073l-4.44 2.53a.71.71 0 00-.365.623l-.003 6.173v.002zm1.02-2.168L12 9.25l2.414 1.375v2.75L12 14.75l-2.415-1.375v-2.75z"/></svg>`;

const SOURCES = [
  { id: "all", label: "All", iconHtml: ICON_SOURCE_ALL },
  { id: "claude", label: "Claude", iconHtml: ICON_SOURCE_CLAUDE },
  { id: "codex", label: "Codex", iconHtml: ICON_SOURCE_CODEX },
  {
    id: "antigravity",
    label: "Antigravity",
    iconHtml: `<img class="source-icon" src="${antigravityIconUrl}" alt="" draggable="false" />`
  },
  {
    id: "zcode",
    label: "Zcode",
    iconHtml: `<img class="source-icon source-icon-zcode" src="${zcodeIconUrl}" alt="" draggable="false" />`
  },
  {
    id: "dsh",
    label: "DeepSeek Harness",
    iconHtml: `<img class="source-icon" src="${deepseekIconUrl}" alt="" draggable="false" />`
  },
  {
    id: "workbuddy",
    label: "WorkBuddy",
    iconHtml: `<img class="source-icon" src="${workbuddyIconUrl}" alt="" draggable="false" />`
  }
] as const;

const ICON_CHEVRON =
  `<svg class="icon-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
const ICON_CHECK =
  `<svg class="icon-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5"/></svg>`;
const ICON_MODEL =
  `<svg class="icon-leading" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 7.5 12 12l8-4.5L12 3Z"/><path d="m4 12 8 4.5 8-4.5"/><path d="m4 16.5 8 4.5 8-4.5"/></svg>`;
const ICON_REFRESH =
  `<svg class="icon-leading icon-refresh" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 0 1-13.7 5.6"/><path d="M4 12a8 8 0 0 1 13.7-5.6"/><path d="M16 6h4V2"/><path d="M8 18H4v4"/></svg>`;
const ICON_CALENDAR =
  `<svg class="icon-leading" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>`;
const ICON_PREV =
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>`;
const ICON_NEXT =
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;
const ICON_SUN =
  `<svg class="icon-theme" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>`;
const ICON_MOON =
  `<svg class="icon-theme" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 14.8A8.2 8.2 0 1 1 9.2 3.8a6.7 6.7 0 0 0 11 11Z"/></svg>`;
const ICON_GLOBE =
  `<svg class="icon-globe" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.8 12h16.4M12 3.5a13 13 0 0 1 3.4 8.5 13 13 0 0 1-3.4 8.5 13 13 0 0 1-3.4-8.5A13 13 0 0 1 12 3.5Z"/></svg>`;

const THEME_STORAGE_KEY = "tokenboxes-theme";
const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* ignore storage error */
  }
  return systemDarkQuery.matches ? "dark" : "light";
}

let theme: ThemeMode = readInitialTheme();
let locale: Locale = getLocale();

function applyTheme(next: ThemeMode, persist: boolean): void {
  theme = next;
  document.documentElement.dataset.theme = next;
  window.widget?.setTheme?.(next);
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore storage error */
    }
  }
}

function applyLanguage(next: Locale, persist: boolean): void {
  locale = setLocale(next, persist);
  window.widget?.setLanguage?.(locale);
}

applyTheme(theme, false);
applyLanguage(locale, false);
systemDarkQuery.addEventListener("change", (event) => {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return;
  } catch {
    /* ignore */
  }
  applyTheme(event.matches ? "dark" : "light", false);
  renderHeaderSection();
  renderActiveBoard();
});

function createRefractLayer(): HTMLSpanElement {
  const layer = document.createElement("span");
  layer.className = "glass-refract";
  layer.setAttribute("aria-hidden", "true");
  return layer;
}

const app = document.querySelector("#app");
if (!app) throw new Error("Missing #app");

let report: UsageReport | null = null;
let activeView: ViewId = "stats";
let sourceId: (typeof SOURCES)[number]["id"] = "all";
let lastPresetIndex: number | null = null;
let pendingThumbFlips: Array<{ thumb: HTMLElement; varName: string; targetIndex: number }> = [];
let pendingMonthFlip: { direction: number; oldGrid: HTMLElement } | null = null;
let lastRenderedPopover: OpenPopover = null;
let modelId = "all";
let refreshSeconds: number | null = 30;
let refreshTimer = 0;
let openPopover: OpenPopover = null;
let loading = false;
let refreshQueued = false;
let manualSpinUntil = 0;
let spinClearTimer = 0;
let appliedFilter = todayFilter();
let draftFilter = { ...appliedFilter };
let calendarMonth = monthStart(new Date());
let selectingRangeEnd = false;
let modelLegendExpanded = false;
let modelListExpanded = false;
let hiddenTrendModels = new Set<string>();

let quotaHydratedFromCache = false;
let quotaAutoTimer = 0;
let quotaCountdownTimer = 0;
let quotaManualSpinUntil = 0;
let quotaSpinClearTimer = 0;
const quotaStates: Record<QuotaSourceId, QuotaCardState> = {
  codex: { loading: false, data: null },
  antigravity: { loading: false, data: null }
};

const QUOTA_ICONS: Record<QuotaSourceId, string> = {
  codex: ICON_SOURCE_CODEX,
  antigravity: `<img class="source-icon" src="${antigravityIconUrl}" alt="" draggable="false" />`
};

function resetModelChartUi(): void {
  modelLegendExpanded = false;
  modelListExpanded = false;
  hiddenTrendModels.clear();
}

const INTRO_MIN_MS = 520;
const introStartedAt = performance.now();
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
let introDismissed = false;
let chartModule: ChartModule | null = null;
let chartModulePromise: Promise<ChartModule> | null = null;

function buildViewTabs(activeLocale: Locale) {
  const catalog = t(activeLocale);
  return [
    { id: "stats" as const, label: catalog.views.stats.label },
    { id: "quota" as const, label: catalog.views.quota.label }
  ];
}

function buildSourceTabs(activeLocale: Locale) {
  const allLabel = t(activeLocale).sourceAllLabel;
  return SOURCES.map((source) => {
    const displayLabel = source.id === "all" ? allLabel : source.label;
    return {
      id: source.id,
      label: displayLabel,
      html: source.iconHtml,
      tooltip: displayLabel
    };
  });
}

const viewSwitcher = createWaterDropletSegmented<ViewId>({
  ariaLabel: t(locale).viewSwitcherAria,
  tabs: buildViewTabs(locale),
  initialId: activeView,
  reducedMotionQuery,
  onChange: (nextView) => switchActiveView(nextView)
});

const sourceSwitcher = createWaterDropletSegmented<(typeof SOURCES)[number]["id"]>({
  ariaLabel: t(locale).sourceSwitcherAria,
  tabs: buildSourceTabs(locale),
  initialId: sourceId,
  reducedMotionQuery,
  rootClass: "sources",
  thumbClass: "source-thumb",
  itemClass: "source",
  activeClass: "is-selected",
  emitOnSame: true,
  onChange: (nextSource) => {
    if (nextSource === sourceId && openPopover === null) return;
    sourceId = nextSource;
    modelId = "all";
    openPopover = null;
    resetModelChartUi();
    renderAll();
  }
});

function syncSwitcherLabels(): void {
  const catalog = t(locale);
  viewSwitcher.updateTabs(buildViewTabs(locale), catalog.viewSwitcherAria);
  sourceSwitcher.updateTabs(buildSourceTabs(locale), catalog.sourceSwitcherAria);
}

const card = document.createElement("section");
card.className = "card";

const topbar = document.createElement("header");
topbar.className = "topbar";
const topbarVeil = document.createElement("span");
topbarVeil.className = "topbar-veil";
topbarVeil.setAttribute("aria-hidden", "true");

const topbarHeading = document.createElement("div");
topbarHeading.className = "heading";
const topbarSubtitle = document.createElement("p");
topbarHeading.append(viewSwitcher.el, topbarSubtitle);

const topbarControls = document.createElement("div");
topbarControls.className = "window-controls";

const langControlSlot = document.createElement("div");
langControlSlot.className = "dropdown-wrap lang-wrap";

const themeToggleButton = document.createElement("button");
themeToggleButton.className = "window-button window-button-theme";
themeToggleButton.type = "button";
themeToggleButton.addEventListener("click", () => {
  applyTheme(theme === "dark" ? "light" : "dark", true);
  renderHeaderSection();
  renderActiveBoard();
});

const minimizeButton = document.createElement("button");
minimizeButton.className = "window-button";
minimizeButton.type = "button";
minimizeButton.textContent = "—";
minimizeButton.setAttribute("aria-label", t(locale).window.minimize);
minimizeButton.title = t(locale).window.minimize;
minimizeButton.addEventListener("click", () => window.widget?.minimize());

const closeButton = document.createElement("button");
closeButton.className = "window-button window-button-close";
closeButton.type = "button";
closeButton.textContent = "×";
closeButton.setAttribute("aria-label", t(locale).window.close);
closeButton.title = t(locale).window.close;
closeButton.addEventListener("click", () => window.widget?.close());

topbarControls.append(langControlSlot, themeToggleButton, minimizeButton, closeButton);

const topbarTitleRow = document.createElement("div");
topbarTitleRow.className = "title-row";
topbarTitleRow.append(topbarHeading, topbarControls);
topbar.append(topbarVeil, topbarTitleRow);

const toolbarSlot = document.createElement("div");
toolbarSlot.className = "toolbar-slot";
const boardSlot = document.createElement("div");
boardSlot.className = "board-slot";
const popoverBackdrop = document.createElement("div");
popoverBackdrop.className = "popover-backdrop";
popoverBackdrop.setAttribute("aria-hidden", "true");
popoverBackdrop.hidden = true;
popoverBackdrop.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  event.stopPropagation();
  closePopover();
});
boardSlot.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || !(event.target instanceof Element)) return;
  const surface = event.target.closest<HTMLElement>(".glass-card");
  if (!surface) return;
  const rect = surface.getBoundingClientRect();
  surface.style.setProperty("--light-x", (event.clientX - rect.left) + "px");
  surface.style.setProperty("--light-y", (event.clientY - rect.top) + "px");
  surface.classList.add("is-lit");
});
boardSlot.addEventListener("pointerout", (event) => {
  if (!(event.target instanceof Element)) return;
  const surface = event.target.closest(".glass-card");
  if (surface && !(event.relatedTarget instanceof Node && surface.contains(event.relatedTarget))) {
    surface.classList.remove("is-lit");
  }
});

function syncTopbarScrollState(): void {
  topbar.classList.toggle("is-scrolled", card.scrollTop > 6);
}

card.addEventListener("scroll", syncTopbarScrollState, { passive: true });
card.append(topbar, toolbarSlot, boardSlot, popoverBackdrop);
app.append(card);

type ChartModule = typeof import("./usage-chart");

function loadChartModule(): Promise<ChartModule> {
  if (chartModule) return Promise.resolve(chartModule);
  if (!chartModulePromise) {
    chartModulePromise = import("./usage-chart")
      .then((mod) => {
        chartModule = mod;
        return mod;
      })
      .catch((error) => {
        chartModulePromise = null;
        throw error;
      });
  }
  return chartModulePromise;
}

function dismissPrismIntro(): void {
  if (introDismissed) return;
  introDismissed = true;
  const intro = document.querySelector<HTMLElement>(".prism-intro");
  if (!intro) {
    document.body.classList.remove("is-booting");
    return;
  }
  if (reducedMotionQuery.matches) {
    document.body.classList.remove("is-booting");
    viewSwitcher.snap();
    sourceSwitcher.snap();
    intro.remove();
    return;
  }
  const waitMs = Math.max(0, INTRO_MIN_MS - (performance.now() - introStartedAt));
  window.setTimeout(() => {
    document.body.classList.remove("is-booting");
    viewSwitcher.snap();
    sourceSwitcher.snap();
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        let removed = false;
        const cleanup = () => {
          if (removed) return;
          removed = true;
          intro.remove();
        };
        intro.addEventListener("transitionend", cleanup, { once: true });
        intro.classList.add("is-leaving");
        window.setTimeout(cleanup, 320);
      });
    });
  }, waitMs);
}

renderHeaderSection();
void loadChartModule().catch(() => {
  /* handled when loadReport awaits it */
});
void loadReport();
scheduleRefresh();

async function fetchReport(): Promise<UsageReport> {
  if (window.widget?.getWeek) {
    // Electron (dev + packaged): the scan runs in a worker thread over IPC.
    return normalizeReportModels(await window.widget.getWeek({ lang: locale }));
  }
  // Plain browser against the vite dev server: keep the middleware path.
  const response = await fetch(`/api/week?lang=${encodeURIComponent(locale)}`);
  if (!response.ok) throw new Error(String(response.status));
  return normalizeReportModels((await response.json()) as UsageReport);
}

async function loadReport(): Promise<void> {
  if (loading) {
    refreshQueued = true;
    return;
  }
  loading = true;
  syncRefreshSpinState();
  try {
    const [nextReport] = await Promise.all([
      fetchReport(),
      loadChartModule()
    ]);
    report = nextReport;
    const choices = availableModels();
    const modelReset = modelId !== "all" && !choices.some((model) => model.id === modelId);
    if (modelReset) {
      modelId = "all";
      resetModelChartUi();
    }
    if (activeView === "stats") {
      renderBoardSection();
      if (openPopover === null || modelReset) {
        renderHeaderSection();
      }
    }
  } catch {
    if (!report && activeView === "stats") boardSlot.replaceChildren(message(t(locale).board.loadFailed));
  } finally {
    loading = false;
    syncRefreshSpinState();
    dismissPrismIntro();
    if (refreshQueued) {
      refreshQueued = false;
      void loadReport();
    }
  }
}

function scheduleRefresh(): void {
  window.clearInterval(refreshTimer);
  if (refreshSeconds === null) return;
  refreshTimer = window.setInterval(() => void loadReport(), refreshSeconds * 1000);
}

function refreshNow(): void {
  manualSpinUntil = Date.now() + 480;
  window.clearTimeout(spinClearTimer);
  spinClearTimer = window.setTimeout(() => syncRefreshSpinState(), 500);
  syncRefreshSpinState();
  void loadReport();
  scheduleRefresh();
}

function syncRefreshSpinState(): void {
  const icon = toolbarSlot.querySelector(".icon-refresh");
  if (!icon) return;
  if (activeView === "quota") {
    const spinning = isAnyQuotaLoading() || Date.now() < quotaManualSpinUntil;
    icon.classList.toggle("is-spinning", spinning);
    return;
  }
  const spinning = loading || Date.now() < manualSpinUntil;
  icon.classList.toggle("is-spinning", spinning);
}

function isAnyQuotaLoading(): boolean {
  return QUOTA_SOURCE_ORDER.some((id) => quotaStates[id].loading);
}

function latestQuotaFetchedAt(): string | null {
  let latest: string | null = null;
  let latestMs = -1;
  for (const id of QUOTA_SOURCE_ORDER) {
    const data = quotaStates[id].data;
    if (!data || data.status !== "ready" || !data.fetchedAt) continue;
    const ms = Date.parse(data.fetchedAt);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latest = data.fetchedAt;
    }
  }
  return latest;
}

async function callQuotaApi(options: QuotaQueryOptions): Promise<SourceQuota | QuotaBatchResponse | null> {
  const payload: QuotaQueryOptions = { ...options, lang: options.lang ?? locale };
  if (window.widget?.getQuota) {
    return window.widget.getQuota(payload);
  }
  const params = new URLSearchParams();
  if (payload.source) params.set("source", payload.source);
  if (payload.force) params.set("force", "1");
  if (payload.cacheOnly) params.set("cacheOnly", "1");
  if (payload.lang) params.set("lang", payload.lang);
  const response = await fetch(`/api/quota?${params.toString()}`);
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as SourceQuota | QuotaBatchResponse | null;
}

async function hydrateQuotaCacheOnce(): Promise<void> {
  if (quotaHydratedFromCache) return;
  quotaHydratedFromCache = true;
  try {
    const cached = (await callQuotaApi({ source: "all", cacheOnly: true })) as QuotaBatchResponse | null;
    if (!cached?.sources) return;
    let updated = false;
    for (const id of QUOTA_SOURCE_ORDER) {
      const entry = cached.sources[id];
      if (entry && !quotaStates[id].data) {
        quotaStates[id].data = entry;
        updated = true;
      }
    }
    if (updated && activeView === "quota") {
      renderHeaderSection();
      renderQuotaBoardSection();
    }
  } catch {
    /* ignore cache read failure */
  }
}

async function loadQuotaSource(id: QuotaSourceId, force: boolean): Promise<void> {
  const state = quotaStates[id];
  if (state.loading) return;
  state.loading = true;
  if (activeView === "quota") {
    renderHeaderSection();
    renderQuotaBoardSection();
  }
  try {
    const result = (await callQuotaApi({ source: id, force })) as SourceQuota | null;
    if (result) {
      state.data = result;
    }
  } catch {
    const meta = getQuotaSourceMeta(id, locale);
    const q = t(locale).quota;
    if (!state.data) {
      state.data = {
        id,
        name: meta.name,
        status: "error",
        origin: "none",
        fetchedAt: new Date().toISOString(),
        groups: [],
        errorMessage: q.queryFailedRetry(meta.name)
      };
    } else if (state.data.status === "ready") {
      state.data = {
        ...state.data,
        cached: true,
        errorMessage: q.liveRefreshFailedCached
      };
    }
  } finally {
    state.loading = false;
    if (activeView === "quota") {
      renderHeaderSection();
      renderQuotaBoardSection();
    }
  }
}

function refreshAllQuotas(force: boolean): void {
  if (force) {
    quotaManualSpinUntil = Date.now() + 480;
    window.clearTimeout(quotaSpinClearTimer);
    quotaSpinClearTimer = window.setTimeout(() => syncRefreshSpinState(), 500);
    scheduleQuotaRefresh();
  }
  for (const id of QUOTA_SOURCE_ORDER) {
    void loadQuotaSource(id, force);
  }
}

function scheduleQuotaRefresh(): void {
  window.clearInterval(quotaAutoTimer);
  if (activeView !== "quota") return;
  quotaAutoTimer = window.setInterval(() => {
    if (activeView !== "quota") return;
    refreshAllQuotas(false);
  }, QUOTA_AUTO_REFRESH_MS);
}

function startQuotaTimers(): void {
  scheduleQuotaRefresh();
  window.clearInterval(quotaCountdownTimer);
  quotaCountdownTimer = window.setInterval(() => {
    if (activeView !== "quota") return;
    renderQuotaBoardSection();
  }, QUOTA_COUNTDOWN_TICK_MS);
}

function stopQuotaTimers(): void {
  window.clearInterval(quotaAutoTimer);
  quotaAutoTimer = 0;
  window.clearInterval(quotaCountdownTimer);
  quotaCountdownTimer = 0;
}

async function activateQuotaView(): Promise<void> {
  await hydrateQuotaCacheOnce();
  if (activeView !== "quota") return;
  for (const id of QUOTA_SOURCE_ORDER) {
    void loadQuotaSource(id, false);
  }
}

function switchActiveView(nextView: ViewId): void {
  if (nextView === activeView) return;
  activeView = nextView;
  openPopover = null;
  selectingRangeEnd = false;
  card.scrollTop = 0;
  syncTopbarScrollState();
  renderHeaderSection();
  if (activeView === "quota") {
    disposeCharts();
    renderQuotaBoardSection();
    startQuotaTimers();
    void activateQuotaView();
  } else {
    stopQuotaTimers();
    if (report) {
      renderBoardSection();
    } else {
      boardSlot.replaceChildren();
    }
  }
}

function renderActiveBoard(): void {
  if (activeView === "quota") {
    renderQuotaBoardSection();
  } else if (report) {
    renderBoardSection();
  }
}

function renderQuotaBoardSection(): void {
  const board = renderQuotaBoard({
    states: quotaStates,
    icons: QUOTA_ICONS,
    refreshIconHtml: ICON_REFRESH,
    createRefractLayer,
    locale,
    onRefreshSource: (id) => {
      scheduleQuotaRefresh();
      void loadQuotaSource(id, true);
    }
  });
  boardSlot.replaceChildren(board);
}

function renderAll(): void {
  if (report) {
    const choices = availableModels();
    if (modelId !== "all" && !choices.some((model) => model.id === modelId)) {
      modelId = "all";
      resetModelChartUi();
    }
  }
  renderHeaderSection();
  if (report) renderBoardSection();
}

function closePopover(): void {
  if (openPopover === null) return;
  openPopover = null;
  selectingRangeEnd = false;
  renderHeaderSection();
}

function renderLanguageControl(popoverSteady: boolean): void {
  const catalog = t(locale);
  const isOpen = openPopover === "language";
  const currentOption = LOCALE_OPTIONS.find((item) => item.id === locale) ?? LOCALE_OPTIONS[0];

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = isOpen ? "window-button lang-trigger is-open" : "window-button lang-trigger";
  trigger.setAttribute("aria-label", catalog.window.languageMenuAria);
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", String(isOpen));
  trigger.title = catalog.window.languageMenuAria;
  trigger.innerHTML = `${ICON_GLOBE}<span class="lang-short"></span>${ICON_CHEVRON}`;
  const shortNode = trigger.querySelector(".lang-short");
  if (shortNode) shortNode.textContent = currentOption.short;
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    openPopover = isOpen ? null : "language";
    selectingRangeEnd = false;
    renderHeaderSection();
  });

  const nodes: HTMLElement[] = [trigger];

  if (isOpen) {
    const menu = document.createElement("div");
    menu.className = popoverSteady ? "popover menu lang-menu is-steady" : "popover menu lang-menu";
    menu.setAttribute("role", "menu");
    menu.addEventListener("click", (event) => event.stopPropagation());

    const heading = document.createElement("div");
    heading.className = "menu-heading";
    heading.textContent = catalog.window.languageHeading;
    menu.append(heading);

    for (const option of LOCALE_OPTIONS) {
      menu.append(
        refreshMenuItem(option.label, option.id === locale, () => {
          const changed = option.id !== locale;
          openPopover = null;
          selectingRangeEnd = false;
          if (changed) {
            applyLanguage(option.id, true);
            syncSwitcherLabels();
            renderHeaderSection();
            renderActiveBoard();
          } else {
            renderHeaderSection();
          }
        })
      );
    }

    nodes.push(menu);
  }

  langControlSlot.replaceChildren(...nodes);
}

function syncTopbarUi(popoverSteady: boolean): void {
  const catalog = t(locale);
  const nextSubtitle = catalog.views[activeView].subtitle;
  if (topbarSubtitle.textContent !== nextSubtitle) {
    topbarSubtitle.textContent = nextSubtitle;
  }

  renderLanguageControl(popoverSteady);

  const themeKey = `${theme}:${locale}`;
  if (themeToggleButton.dataset.iconTheme !== themeKey) {
    const nextThemeLabel =
      theme === "dark" ? catalog.window.switchToLight : catalog.window.switchToDark;
    themeToggleButton.dataset.iconTheme = themeKey;
    themeToggleButton.setAttribute("aria-label", nextThemeLabel);
    themeToggleButton.title = nextThemeLabel;
    themeToggleButton.innerHTML = theme === "dark" ? ICON_SUN : ICON_MOON;
  }

  if (minimizeButton.getAttribute("aria-label") !== catalog.window.minimize) {
    minimizeButton.setAttribute("aria-label", catalog.window.minimize);
    minimizeButton.title = catalog.window.minimize;
  }
  if (closeButton.getAttribute("aria-label") !== catalog.window.close) {
    closeButton.setAttribute("aria-label", catalog.window.close);
    closeButton.title = catalog.window.close;
  }
}

function renderHeaderSection(): void {
  const isTopbarPopover = openPopover === "language";
  const isToolbarPopover = openPopover !== null && !isTopbarPopover;
  card.classList.toggle("has-open-popover", openPopover !== null);
  card.classList.toggle("has-open-topbar-popover", isTopbarPopover);
  card.classList.toggle("has-open-toolbar-popover", isToolbarPopover);
  popoverBackdrop.hidden = openPopover === null;
  // A re-render with the same popover open is an in-place refresh (preset click,
  // month flip...); only a fresh open should replay the entrance animation.
  const popoverSteady = openPopover !== null && openPopover === lastRenderedPopover;
  lastRenderedPopover = openPopover;
  syncTopbarUi(popoverSteady);
  toolbarSlot.replaceChildren(renderToolbar(popoverSteady));
  viewSwitcher.snap();
  sourceSwitcher.snap();
  applyPendingEffects();
  syncRefreshSpinState();
}

function queueThumbFlip(thumb: HTMLElement, varName: string, fromIndex: number, targetIndex: number): void {
  // The header is still detached while its DOM is rebuilt, so the slide is
  // armed here and applied by applyPendingEffects() once live in the document.
  thumb.style.setProperty(varName, String(fromIndex));
  thumb.style.transition = "none";
  pendingThumbFlips.push({ thumb, varName, targetIndex });
}

function armMonthFlip(direction: number): void {
  // Snapshot the mounted grid before the re-render destroys it, so the old
  // month can roll out while the fresh one rolls in.
  const grid = document.querySelector<HTMLElement>(
    ".date-popover .calendar-grid-wrap > .calendar-grid:not(.calendar-grid-ghost)"
  );
  if (grid) pendingMonthFlip = { direction, oldGrid: grid.cloneNode(true) as HTMLElement };
}

function applyPendingEffects(): void {
  const flips = pendingThumbFlips;
  pendingThumbFlips = [];
  for (const { thumb, varName, targetIndex } of flips) {
    // Flush the parked position while the thumb is live, then slide it over:
    // a transform transition only starts from a committed computed style.
    void thumb.offsetWidth;
    thumb.style.transition = "";
    thumb.style.setProperty(varName, String(targetIndex));
  }
  applyPendingMonthFlip();
}

function applyPendingMonthFlip(): void {
  const flip = pendingMonthFlip;
  pendingMonthFlip = null;
  if (!flip) return;
  const wrap = document.querySelector<HTMLElement>(".date-popover .calendar-grid-wrap");
  const fresh = wrap?.querySelector<HTMLElement>(":scope > .calendar-grid:not(.calendar-grid-ghost)");
  if (!wrap || !fresh) return;
  const dir = flip.direction > 0 ? "next" : "prev";
  fresh.classList.add(`is-month-in-${dir}`);
  const ghost = flip.oldGrid;
  ghost.classList.add("calendar-grid-ghost", `is-month-out-${dir}`);
  wrap.append(ghost);
  ghost.addEventListener(
    "animationend",
    (event) => {
      if (event.target === ghost) ghost.remove();
    },
    { once: true }
  );
}

let releaseCharts: Array<() => void> = [];

function disposeCharts(): void {
  for (const dispose of releaseCharts) {
    dispose();
  }
  releaseCharts = [];
}

function renderBoardSection(): void {
  if (!report) return;
  disposeCharts();
  const chartSpec = buildChartSpec();
  const modelCharts = buildModelCharts();
  const { board, bindTrendHandle, bindShareHandle } = renderBoard(
    shownCounts(),
    totalCounts(),
    chartSpec,
    modelCharts
  );
  boardSlot.replaceChildren(board);

  const charts = chartModule;
  const usageHost = boardSlot.querySelector(".usage-chart-canvas:not(.model-trend-canvas)");
  if (charts && usageHost instanceof HTMLElement) {
    releaseCharts.push(charts.mountUsageChart(usageHost, chartSpec));
  }

  const trendHost = boardSlot.querySelector(".model-trend-canvas");
  if (charts && modelCharts.trend && modelCharts.trend.series.length > 0 && trendHost instanceof HTMLElement) {
    const trendHandle = charts.mountModelTrendChart(trendHost, modelCharts.trend, hiddenTrendModels);
    releaseCharts.push(trendHandle.dispose);
    bindTrendHandle(trendHandle);
  } else {
    bindTrendHandle(null);
  }

  const shareHost = boardSlot.querySelector(".model-share-canvas");
  if (charts && modelCharts.share.items.length > 0 && shareHost instanceof HTMLElement) {
    const shareHandle = charts.mountModelShareChart(shareHost, modelCharts.share);
    releaseCharts.push(shareHandle.dispose);
    bindShareHandle(shareHandle);
  } else {
    bindShareHandle(null);
  }
}

function renderToolbar(popoverSteady: boolean): HTMLElement {
  if (activeView === "quota") {
    return renderQuotaToolbar();
  }

  const modelControl = renderModelControl(popoverSteady);
  const refreshControl = renderRefreshControl(popoverSteady);
  const dateControl = renderDateControl(popoverSteady);

  const toolbar = document.createElement("div");
  toolbar.className = "toolbar";
  const trailing = document.createElement("div");
  trailing.className = "toolbar-end";
  trailing.append(refreshControl, dateControl);
  toolbar.append(sourceSwitcher.el, modelControl, trailing);
  return toolbar;
}

function renderQuotaToolbar(): HTMLElement {
  const q = t(locale).quota;
  const toolbar = document.createElement("div");
  toolbar.className = "toolbar quota-toolbar";

  const statusWrap = document.createElement("div");
  statusWrap.className = "quota-toolbar-status";

  const loadingSources = QUOTA_SOURCE_ORDER.filter((id) => quotaStates[id].loading);
  const dot = document.createElement("span");
  dot.className = loadingSources.length > 0 ? "quota-status-dot is-syncing" : "quota-status-dot";
  dot.setAttribute("aria-hidden", "true");

  const statusText = document.createElement("span");
  statusText.className = "quota-status-text";

  if (loadingSources.length === QUOTA_SOURCE_ORDER.length) {
    statusText.textContent = q.syncingAll;
  } else if (loadingSources.length === 1) {
    const pendingName = getQuotaSourceMeta(loadingSources[0], locale).name;
    statusText.textContent = q.syncingOne(pendingName);
  } else {
    const updated = formatTimeShort(latestQuotaFetchedAt());
    statusText.textContent = updated ? q.lastUpdatedWithAuto(updated) : q.autoRefreshHint;
  }

  statusWrap.append(dot, statusText);

  const trailing = document.createElement("div");
  trailing.className = "toolbar-end";

  const anyLoading = loadingSources.length > 0;
  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "control-button quota-refresh-btn";
  refreshBtn.disabled = anyLoading;
  refreshBtn.title = q.forceRefreshTitle;
  refreshBtn.setAttribute("aria-label", q.forceRefreshTitle);
  refreshBtn.innerHTML = `${ICON_REFRESH}<span class="control-label">${anyLoading ? q.refreshing : q.refreshNow}</span>`;
  refreshBtn.addEventListener("click", () => refreshAllQuotas(true));

  trailing.append(refreshBtn);
  toolbar.append(statusWrap, trailing);
  return toolbar;
}

function renderModelControl(popoverSteady: boolean): HTMLElement {
  const tb = t(locale).toolbar;
  const wrap = document.createElement("div");
  wrap.className = "dropdown-wrap model-wrap";
  const isOpen = openPopover === "model";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = isOpen ? "control-button model-trigger is-open" : "control-button model-trigger";
  trigger.setAttribute("aria-label", tb.selectModel);
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", String(isOpen));
  const currentLabel = modelId === "all" ? tb.allModels : modelId;
  trigger.title = currentLabel;
  trigger.innerHTML = `${ICON_MODEL}<span class="control-label"></span>${ICON_CHEVRON}`;
  const labelNode = trigger.querySelector(".control-label");
  if (labelNode) labelNode.textContent = currentLabel;

  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    openPopover = isOpen ? null : "model";
    selectingRangeEnd = false;
    renderHeaderSection();
  });

  wrap.append(trigger);

  if (isOpen) {
    const menu = document.createElement("div");
    menu.className = popoverSteady ? "popover menu model-menu is-steady" : "popover menu model-menu";
    menu.setAttribute("role", "listbox");
    menu.addEventListener("click", (event) => event.stopPropagation());

    const activeMap = activeModelTokenMap();
    const models = availableModels().sort((left, right) => {
      const leftActive = activeMap.get(left.id) ?? 0;
      const rightActive = activeMap.get(right.id) ?? 0;
      if (rightActive !== leftActive) return rightActive - leftActive;
      const diff = totalTokens(right.counts) - totalTokens(left.counts);
      return diff !== 0 ? diff : left.id.localeCompare(right.id);
    });

    const totalActive = [...activeMap.values()].reduce((sum, value) => sum + value, 0);

    menu.append(
      modelMenuItem(tb.allModels, modelId === "all", report ? formatWan(totalActive, locale) : "", false, () => {
        modelId = "all";
        openPopover = null;
        resetModelChartUi();
        renderAll();
      })
    );

    if (models.length > 0) {
      const divider = document.createElement("div");
      divider.className = "menu-divider";
      menu.append(divider);

      for (const model of models) {
        const activeAmount = activeMap.get(model.id) ?? 0;
        menu.append(
          modelMenuItem(model.id, modelId === model.id, formatWan(activeAmount, locale), activeAmount === 0, () => {
            modelId = model.id;
            openPopover = null;
            resetModelChartUi();
            renderAll();
          })
        );
      }
    } else if (report) {
      const empty = document.createElement("div");
      empty.className = "menu-empty";
      empty.textContent = tb.noModelsForSource;
      menu.append(empty);
    }

    wrap.append(menu);
  }

  return wrap;
}

function modelMenuItem(
  label: string,
  selected: boolean,
  meta: string,
  muted: boolean,
  onClick: () => void
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("role", "option");
  button.setAttribute("aria-selected", String(selected));
  button.className = `menu-item${selected ? " is-selected" : ""}${muted ? " is-muted" : ""}`;
  button.title = label;

  const text = document.createElement("span");
  text.className = "menu-item-label";
  text.textContent = label;

  const trailing = document.createElement("span");
  trailing.className = "menu-item-trailing";
  if (meta) {
    const count = document.createElement("span");
    count.className = "menu-item-meta";
    count.textContent = meta;
    trailing.append(count);
  }
  const check = document.createElement("span");
  check.className = "menu-item-check";
  if (selected) check.innerHTML = ICON_CHECK;
  trailing.append(check);

  button.append(text, trailing);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

function renderRefreshControl(popoverSteady: boolean): HTMLElement {
  const tb = t(locale).toolbar;
  const isOpen = openPopover === "refresh";
  const isManual = refreshSeconds === null;

  const combo = document.createElement("div");
  combo.className = `refresh-combo${isOpen ? " is-open" : ""}${isManual ? " is-manual" : ""}`;

  const refresh = document.createElement("button");
  refresh.className = "refresh-main";
  refresh.type = "button";
  refresh.title = tb.refreshNowTitle;
  refresh.setAttribute("aria-label", tb.refreshNowAria);
  const shortLabel = isManual ? tb.refreshManualShort : `${refreshSeconds}s`;
  refresh.innerHTML = `${ICON_REFRESH}<span class="control-label">${shortLabel}</span>`;
  refresh.addEventListener("click", (event) => {
    event.stopPropagation();
    if (openPopover !== null) {
      openPopover = null;
      renderHeaderSection();
    }
    refreshNow();
  });

  const divider = document.createElement("span");
  divider.className = "refresh-divider";
  divider.setAttribute("aria-hidden", "true");

  const caret = document.createElement("button");
  caret.className = "refresh-caret";
  caret.type = "button";
  caret.title = tb.refreshAutoSettings;
  caret.setAttribute("aria-label", tb.refreshAutoSettings);
  caret.setAttribute("aria-haspopup", "menu");
  caret.setAttribute("aria-expanded", String(isOpen));
  caret.innerHTML = ICON_CHEVRON;
  caret.addEventListener("click", (event) => {
    event.stopPropagation();
    openPopover = isOpen ? null : "refresh";
    selectingRangeEnd = false;
    renderHeaderSection();
  });

  combo.append(refresh, divider, caret);

  if (isOpen) {
    const menu = document.createElement("div");
    menu.className = popoverSteady ? "popover menu refresh-menu is-steady" : "popover menu refresh-menu";
    menu.setAttribute("role", "menu");
    menu.addEventListener("click", (event) => event.stopPropagation());

    const heading = document.createElement("div");
    heading.className = "menu-heading";
    heading.textContent = tb.refreshHeading;
    menu.append(heading);

    for (const seconds of REFRESH_SECONDS_OPTIONS) {
      menu.append(
        refreshMenuItem(tb.refreshEverySeconds(seconds), refreshSeconds === seconds, () => {
          refreshSeconds = seconds;
          openPopover = null;
          scheduleRefresh();
          renderHeaderSection();
        })
      );
    }

    const menuDivider = document.createElement("div");
    menuDivider.className = "menu-divider";
    menu.append(menuDivider);

    menu.append(
      refreshMenuItem(tb.refreshManualOnly, refreshSeconds === null, () => {
        refreshSeconds = null;
        openPopover = null;
        scheduleRefresh();
        renderHeaderSection();
      })
    );

    combo.append(menu);
  }

  return combo;
}

function refreshMenuItem(label: string, selected: boolean, onClick: () => void): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("role", "menuitemradio");
  button.setAttribute("aria-checked", String(selected));
  button.className = selected ? "menu-item is-selected" : "menu-item";

  const text = document.createElement("span");
  text.className = "menu-item-label";
  text.textContent = label;

  const check = document.createElement("span");
  check.className = "menu-item-check";
  if (selected) check.innerHTML = ICON_CHECK;

  button.append(text, check);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

function renderDateControl(popoverSteady: boolean): HTMLElement {
  const tb = t(locale).toolbar;
  const wrap = document.createElement("div");
  wrap.className = "dropdown-wrap date-wrap";
  const isOpen = openPopover === "date";

  const button = document.createElement("button");
  button.className = isOpen ? "control-button date-button is-open" : "control-button date-button";
  button.type = "button";
  button.setAttribute("aria-label", tb.selectDateRange);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", String(isOpen));
  button.innerHTML = `${ICON_CALENDAR}<span class="control-label"></span>${ICON_CHEVRON}`;
  const labelNode = button.querySelector(".control-label");
  if (labelNode) labelNode.textContent = dateLabel(appliedFilter);

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (isOpen) {
      openPopover = null;
      selectingRangeEnd = false;
    } else {
      openPopover = "date";
      draftFilter = syncFilterBounds({ ...appliedFilter });
      selectingRangeEnd = false;
      calendarMonth = monthStart(parseDay(draftFilter.end));
    }
    renderHeaderSection();
  });

  wrap.append(button);
  if (isOpen) wrap.append(renderDatePopover(popoverSteady));
  return wrap;
}

function renderDatePopover(popoverSteady: boolean): HTMLElement {
  const tb = t(locale).toolbar;
  const popover = document.createElement("div");
  popover.className = popoverSteady ? "popover date-popover is-steady" : "popover date-popover";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", tb.selectDateRangeDialog);
  popover.addEventListener("click", (event) => event.stopPropagation());

  const presets = document.createElement("div");
  presets.className = "presets";
  presets.style.setProperty("--preset-count", String(DATE_PRESETS.length));

  const presetIndex = DATE_PRESETS.findIndex((item) => item.id === draftFilter.preset);
  const presetThumb = document.createElement("span");
  presetThumb.className = "preset-thumb";
  presetThumb.setAttribute("aria-hidden", "true");
  if (presetIndex === -1) {
    // Custom range: no preset is selected, so the knob sits this render out.
    presetThumb.style.display = "none";
    lastPresetIndex = null;
  } else {
    const fromIndex = popoverSteady && lastPresetIndex !== null ? lastPresetIndex : presetIndex;
    if (fromIndex !== presetIndex) {
      queueThumbFlip(presetThumb, "--preset-index", fromIndex, presetIndex);
    } else {
      presetThumb.style.setProperty("--preset-index", String(presetIndex));
    }
    lastPresetIndex = presetIndex;
  }
  presets.append(presetThumb);

  for (const preset of DATE_PRESETS) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = draftFilter.preset === preset.id ? "preset is-selected" : "preset";
    item.textContent = tb.datePresets[preset.id];
    item.addEventListener("click", () => {
      draftFilter = syncFilterBounds(presetFilter(preset.id));
      selectingRangeEnd = false;
      calendarMonth = monthStart(parseDay(draftFilter.end));
      renderHeaderSection();
    });
    presets.append(item);
  }

  const calendar = renderCalendar();

  const inputsRow = document.createElement("div");
  inputsRow.className = "date-inputs-row";
  inputsRow.append(
    dateField(tb.dateStart, "start", false),
    rangeArrow(),
    dateField(tb.dateEnd, "end", draftFilter.followNow)
  );

  const follow = document.createElement("label");
  follow.className = "follow";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = draftFilter.followNow;
  checkbox.addEventListener("change", () => {
    draftFilter.followNow = checkbox.checked;
    selectingRangeEnd = false;
    if (checkbox.checked) {
      draftFilter.end = localDay(new Date());
      if (draftFilter.start > draftFilter.end) draftFilter.start = draftFilter.end;
      calendarMonth = monthStart(parseDay(draftFilter.end));
    } else if (draftFilter.preset !== "custom") {
      draftFilter.preset = "custom";
    }
    renderHeaderSection();
  });
  const followText = document.createElement("span");
  followText.textContent = tb.dateFollowToday;
  follow.append(checkbox, followText);

  const metaSection = document.createElement("div");
  metaSection.className = "date-meta";
  metaSection.append(inputsRow, follow);
  if (report) {
    const boundsHint = document.createElement("p");
    boundsHint.className = "date-bounds-hint";
    boundsHint.textContent = tb.dateLocalBounds(labelDay(report.rangeStart), labelDay(report.rangeEnd));
    metaSection.append(boundsHint);
  }

  const footer = document.createElement("div");
  footer.className = "date-footer";

  const summary = document.createElement("span");
  summary.className = selectingRangeEnd ? "date-summary is-hint" : "date-summary";
  summary.textContent = dateSummaryText(draftFilter);

  const actions = document.createElement("div");
  actions.className = "date-actions";

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "ghost-button";
  cancel.textContent = tb.cancel;
  cancel.addEventListener("click", () => {
    openPopover = null;
    selectingRangeEnd = false;
    renderHeaderSection();
  });

  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "primary-button";
  confirm.textContent = tb.confirm;
  confirm.addEventListener("click", () => {
    const normalized = syncFilterBounds({ ...draftFilter });
    if (normalized.start > normalized.end) {
      [normalized.start, normalized.end] = [normalized.end, normalized.start];
    }
    appliedFilter = normalized;
    openPopover = null;
    selectingRangeEnd = false;
    renderAll();
  });

  actions.append(cancel, confirm);
  footer.append(summary, actions);

  popover.append(presets, calendar, metaSection, footer);
  return popover;
}

function rangeArrow(): HTMLElement {
  const sep = document.createElement("span");
  sep.className = "date-inputs-sep";
  sep.textContent = t(locale).toolbar.dateTo;
  return sep;
}

function dateField(label: string, key: "start" | "end", disabled: boolean): HTMLElement {
  const field = document.createElement("label");
  field.className = disabled ? "date-field is-disabled" : "date-field";
  const caption = document.createElement("span");
  caption.textContent = label;
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "numeric";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.placeholder = "YYYY/MM/DD";
  input.value = formatSlashDay(draftFilter[key]);
  input.disabled = disabled;

  const commit = (shouldRender: boolean) => {
    const parsed = parseUserDay(input.value);
    if (!parsed) {
      input.value = formatSlashDay(draftFilter[key]);
      return;
    }
    const clamped = clampDay(parsed);
    if (clamped === draftFilter[key]) {
      input.value = formatSlashDay(clamped);
      return;
    }
    draftFilter[key] = clamped;
    draftFilter.preset = "custom";
    selectingRangeEnd = false;
    if (key === "end") draftFilter.followNow = false;
    if (draftFilter.start > draftFilter.end) {
      if (key === "start") draftFilter.end = clamped;
      else draftFilter.start = clamped;
    }
    calendarMonth = monthStart(parseDay(clamped));
    input.value = formatSlashDay(clamped);
    if (shouldRender) renderHeaderSection();
  };

  input.addEventListener("blur", (event) => {
    const next = event.relatedTarget;
    const clickingAction =
      next instanceof Element && Boolean(next.closest(".primary-button, .ghost-button"));
    commit(!clickingAction);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(true);
    }
  });

  field.append(caption, input);
  return field;
}

function renderCalendar(): HTMLElement {
  const tb = t(locale).toolbar;
  const calendar = document.createElement("div");
  calendar.className = "calendar";

  const today = localDay(new Date());
  const minDay = minSelectableDay();
  const prevMonth = shiftMonth(calendarMonth, -1);
  const nextMonth = shiftMonth(calendarMonth, 1);
  const canGoPrev = !minDay || localDay(monthEnd(prevMonth)) >= minDay;
  const canGoNext = localDay(nextMonth) <= today;

  const title = document.createElement("div");
  title.className = "calendar-title";

  const previous = document.createElement("button");
  previous.type = "button";
  previous.className = "calendar-nav";
  previous.setAttribute("aria-label", tb.prevMonth);
  previous.disabled = !canGoPrev;
  previous.innerHTML = ICON_PREV;
  previous.addEventListener("click", () => {
    if (!canGoPrev) return;
    armMonthFlip(-1);
    calendarMonth = prevMonth;
    renderHeaderSection();
  });

  const next = document.createElement("button");
  next.type = "button";
  next.className = "calendar-nav";
  next.setAttribute("aria-label", tb.nextMonth);
  next.disabled = !canGoNext;
  next.innerHTML = ICON_NEXT;
  next.addEventListener("click", () => {
    if (!canGoNext) return;
    armMonthFlip(1);
    calendarMonth = nextMonth;
    renderHeaderSection();
  });

  const label = document.createElement("strong");
  label.textContent = tb.calendarMonthTitle(calendarMonth.getFullYear(), calendarMonth.getMonth());
  title.append(previous, label, next);

  const weekdays = document.createElement("div");
  weekdays.className = "calendar-weekdays";
  for (const name of tb.weekdaysShort) {
    const cell = document.createElement("span");
    cell.textContent = name;
    weekdays.append(cell);
  }

  const days = document.createElement("div");
  days.className = "calendar-grid";
  const first = new Date(calendarMonth);
  for (let index = 0; index < first.getDay(); index += 1) {
    const empty = document.createElement("span");
    empty.className = "calendar-empty";
    days.append(empty);
  }

  const rangeStart = draftFilter.start <= draftFilter.end ? draftFilter.start : draftFilter.end;
  const rangeEnd = draftFilter.end >= draftFilter.start ? draftFilter.end : draftFilter.start;
  const dayButtons: HTMLButtonElement[] = [];

  const updatePreview = (hovered: string | null) => {
    if (!selectingRangeEnd) return;
    const anchor = draftFilter.start;
    const previewStart = hovered ? (hovered < anchor ? hovered : anchor) : anchor;
    const previewEnd = hovered ? (hovered > anchor ? hovered : anchor) : anchor;
    for (const btn of dayButtons) {
      const value = btn.dataset.day ?? "";
      btn.classList.remove("is-preview", "is-preview-start", "is-preview-end", "is-preview-single");
      if (!hovered || value < previewStart || value > previewEnd) continue;
      if (previewStart === previewEnd) {
        btn.classList.add("is-preview-single");
      } else if (value === previewStart) {
        btn.classList.add("is-preview-start");
      } else if (value === previewEnd) {
        btn.classList.add("is-preview-end");
      } else {
        btn.classList.add("is-preview");
      }
    }
  };

  const cursor = new Date(first);
  while (cursor.getMonth() === first.getMonth()) {
    const day = localDay(cursor);
    const disabled = (minDay !== null && day < minDay) || day > today;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "calendar-day";
    button.dataset.day = day;
    button.textContent = String(cursor.getDate());
    button.disabled = disabled;

    if (day === today) button.classList.add("is-today");
    if (disabled) {
      button.classList.add("is-disabled");
    } else if (day >= rangeStart && day <= rangeEnd) {
      if (rangeStart === rangeEnd) {
        button.classList.add("is-single");
      } else if (day === rangeStart) {
        button.classList.add("is-start");
      } else if (day === rangeEnd) {
        button.classList.add("is-end");
      } else {
        button.classList.add("in-range");
      }
    }

    if (!disabled) {
      button.addEventListener("mouseenter", () => updatePreview(day));
      button.addEventListener("click", () => {
        if (!selectingRangeEnd) {
          draftFilter = { preset: "custom", start: day, end: day, followNow: false };
          selectingRangeEnd = true;
        } else {
          const start = day < draftFilter.start ? day : draftFilter.start;
          const end = day > draftFilter.start ? day : draftFilter.start;
          draftFilter = { preset: "custom", start, end, followNow: false };
          selectingRangeEnd = false;
        }
        renderHeaderSection();
      });
      dayButtons.push(button);
    }

    days.append(button);
    cursor.setDate(cursor.getDate() + 1);
  }

  days.addEventListener("mouseleave", () => updatePreview(null));
  // The wrap is the month-roll viewport: it hosts the grid plus the outgoing
  // ghost clone that applyPendingMonthFlip() overlays during a month flip.
  const gridWrap = document.createElement("div");
  gridWrap.className = "calendar-grid-wrap";
  gridWrap.append(days);
  calendar.append(title, weekdays, gridWrap);
  return calendar;
}

interface BoardRenderResult {
  board: HTMLElement;
  bindTrendHandle: (handle: ModelTrendChartHandle | null) => void;
  bindShareHandle: (handle: ModelShareChartHandle | null) => void;
}

function renderBoard(
  counts: TokenCounts,
  total: TokenCounts,
  chartSpec: UsageChartSpec,
  modelCharts: ModelChartsBundle
): BoardRenderResult {
  const b = t(locale).board;
  const board = document.createElement("div");
  board.className = "board";
  const rate = hitRate(counts);
  const percent = rate === null ? 0 : Math.round(rate * 100);

  const hero = document.createElement("section");
  hero.className = "hero glass-card";
  hero.append(createRefractLayer());
  const main = document.createElement("div");
  main.className = "hero-main";
  const kicker = document.createElement("p");
  kicker.className = "kicker";
  kicker.textContent = b.heroKicker;
  const line = document.createElement("div");
  line.className = "hero-line";
  const value = document.createElement("p");
  value.className = "hero-value";
  value.textContent = formatExact(totalTokens(counts), locale);
  const approx = document.createElement("span");
  approx.className = "approx";
  approx.textContent = `≈ ${formatWan(totalTokens(counts), locale)}`;
  line.append(value, approx);
  main.append(kicker, line);
  const side = document.createElement("div");
  side.className = "side-stats";
  side.append(stat(b.allTimeTotal, formatWan(totalTokens(total), locale)));
  if (sourceId !== "all" || modelId !== "all") {
    const earliest = scopedEarliestDay();
    const sideMeta = document.createElement("span");
    sideMeta.className = "side-meta";
    sideMeta.textContent = earliest ? b.sinceDay(labelDay(earliest)) : b.noLocalRecords;
    side.append(sideMeta);
  }
  hero.append(main, side);

  const banner = renderStatusBanner();

  const tiles = document.createElement("div");
  tiles.className = "tiles";
  const cost = shownCost();
  for (const [label, value] of [
    [b.freshInput, formatWan(counts.freshInput, locale)],
    [b.output, formatWan(counts.output, locale)],
    [b.totalCost, cost.priced ? formatUsd(cost.amount) : b.unpriced],
    [b.cacheRead, formatWan(counts.cacheRead, locale)]
  ] as const) {
    tiles.append(tile(label, value));
  }

  const hit = document.createElement("section");
  hit.className = "hit glass-card";
  hit.append(createRefractLayer());
  const label = document.createElement("div");
  label.className = "hit-label";
  const caption = document.createElement("span");
  caption.textContent = b.cacheHitRate;
  const figure = document.createElement("strong");
  figure.textContent = formatHitRate(rate);
  label.append(caption, figure);
  const bar = document.createElement("div");
  bar.className = "bar";
  const fill = document.createElement("span");
  fill.style.width = `${percent}%`;
  bar.append(fill);
  hit.append(label, bar);

  const chart = document.createElement("section");
  chart.className = chartSpec.kind === "heatmap" ? "usage-chart glass-card is-heatmap" : "usage-chart glass-card";
  chart.append(createRefractLayer());
  const chartTitle = document.createElement("h2");
  chartTitle.textContent = chartSpec.title;
  const canvas = document.createElement("div");
  canvas.className = "usage-chart-canvas";
  chart.append(chartTitle, canvas);
  if (chartSpec.kind === "heatmap") {
    const legend = document.createElement("div");
    legend.className = "heatmap-legend";
    legend.title = b.heatmapLegendTitle;
    legend.setAttribute("aria-label", b.heatmapLegendAria);
    const zeroLabel = document.createElement("span");
    zeroLabel.textContent = "0";
    const lowLabel = document.createElement("span");
    lowLabel.textContent = b.heatmapLow;
    const highLabel = document.createElement("span");
    highLabel.textContent = b.heatmapHigh;
    const zero = document.createElement("i");
    zero.className = "heatmap-swatch";
    zero.style.background = "var(--heat-0)";
    legend.append(zeroLabel, zero, lowLabel);
    for (let level = 1; level <= 4; level += 1) {
      const swatch = document.createElement("i");
      swatch.className = "heatmap-swatch";
      swatch.style.background = `var(--heat-${level})`;
      legend.append(swatch);
    }
    legend.append(highLabel);
    chart.append(legend);
  }

  let bindTrendHandle: (handle: ModelTrendChartHandle | null) => void = () => {};
  const shareCard = buildModelShareCard(modelCharts.share);

  if (banner) board.append(banner);
  board.append(hero, tiles, hit, chart);
  if (modelCharts.trend !== null) {
    const trendCard = buildModelTrendCard(modelCharts.trend);
    bindTrendHandle = trendCard.bindHandle;
    board.append(trendCard.section);
  }
  board.append(shareCard.section);

  return {
    board,
    bindTrendHandle,
    bindShareHandle: shareCard.bindHandle
  };
}

function createModelToggleButton(
  label: string,
  expanded: boolean,
  extraClass = ""
): { button: HTMLButtonElement; labelNode: HTMLSpanElement } {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `model-toggle-btn${extraClass ? ` ${extraClass}` : ""}${expanded ? " is-expanded" : ""}`;
  button.setAttribute("aria-expanded", String(expanded));
  const labelNode = document.createElement("span");
  labelNode.textContent = label;
  button.append(labelNode);
  button.insertAdjacentHTML("beforeend", ICON_CHEVRON);
  return { button, labelNode };
}

function buildModelTrendCard(spec: ModelTrendSpec): {
  section: HTMLElement;
  bindHandle: (handle: ModelTrendChartHandle | null) => void;
} {
  const section = document.createElement("section");
  section.className = "usage-chart model-trend-card glass-card";
  section.append(createRefractLayer());

  const header = document.createElement("div");
  header.className = "chart-header";
  const title = document.createElement("h2");
  title.textContent = spec.title;
  header.append(title);
  section.append(header);

  if (spec.series.length === 0) {
    const empty = document.createElement("p");
    empty.className = "chart-empty";
    empty.textContent = t(locale).board.noModelUsageInPeriod;
    section.append(empty);
    return { section, bindHandle: () => {} };
  }

  let trendHandle: ModelTrendChartHandle | null = null;
  const legend = document.createElement("div");
  legend.className = "model-legend";
  legend.setAttribute("role", "group");
  legend.setAttribute("aria-label", t(locale).board.toggleModelLinesAria);

  const renderLegendItems = () => {
    const visibleSeries = modelLegendExpanded
      ? spec.series
      : spec.series.slice(0, DEFAULT_VISIBLE_LEGEND);
    const buttons = visibleSeries.map((seriesItem) => {
      const hidden = hiddenTrendModels.has(seriesItem.id);
      const itemBtn = document.createElement("button");
      itemBtn.type = "button";
      itemBtn.className = hidden ? "model-legend-item is-hidden" : "model-legend-item";
      itemBtn.setAttribute("aria-pressed", String(!hidden));
      itemBtn.title = seriesItem.id;

      const dot = document.createElement("span");
      dot.className = "model-dot";
      dot.style.background = seriesItem.color;
      dot.setAttribute("aria-hidden", "true");

      const name = document.createElement("span");
      name.className = "model-legend-label";
      name.textContent = seriesItem.id;

      itemBtn.append(dot, name);
      itemBtn.addEventListener("click", () => {
        if (hiddenTrendModels.has(seriesItem.id)) {
          hiddenTrendModels.delete(seriesItem.id);
        } else {
          hiddenTrendModels.add(seriesItem.id);
        }
        const nowHidden = hiddenTrendModels.has(seriesItem.id);
        itemBtn.classList.toggle("is-hidden", nowHidden);
        itemBtn.setAttribute("aria-pressed", String(!nowHidden));
        trendHandle?.setHiddenIds(hiddenTrendModels);
      });
      return itemBtn;
    });
    legend.replaceChildren(...buttons);
  };

  if (spec.series.length > DEFAULT_VISIBLE_LEGEND) {
    const toggleLabel = () =>
      modelLegendExpanded ? t(locale).board.collapse : t(locale).board.expandAllCount(spec.series.length);
    const { button: toggleBtn, labelNode } = createModelToggleButton(
      toggleLabel(),
      modelLegendExpanded
    );
    toggleBtn.addEventListener("click", () => {
      modelLegendExpanded = !modelLegendExpanded;
      toggleBtn.classList.toggle("is-expanded", modelLegendExpanded);
      toggleBtn.setAttribute("aria-expanded", String(modelLegendExpanded));
      labelNode.textContent = toggleLabel();
      renderLegendItems();
    });
    header.append(toggleBtn);
  }

  renderLegendItems();
  const canvas = document.createElement("div");
  canvas.className = "usage-chart-canvas model-trend-canvas";
  section.append(legend, canvas);

  return {
    section,
    bindHandle: (handle) => {
      trendHandle = handle;
    }
  };
}

function buildModelShareCard(spec: ModelShareSpec): {
  section: HTMLElement;
  bindHandle: (handle: ModelShareChartHandle | null) => void;
} {
  const section = document.createElement("section");
  section.className = "usage-chart model-share-card glass-card";
  section.append(createRefractLayer());

  const header = document.createElement("div");
  header.className = "chart-header";
  const title = document.createElement("h2");
  title.textContent = spec.title;
  header.append(title);
  section.append(header);

  if (spec.items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "chart-empty";
    empty.textContent = t(locale).board.noModelUsageInPeriod;
    section.append(empty);
    return { section, bindHandle: () => {} };
  }

  let shareHandle: ModelShareChartHandle | null = null;
  const body = document.createElement("div");
  body.className = "model-share-body";

  const visual = document.createElement("div");
  visual.className = "model-share-visual";
  const canvas = document.createElement("div");
  canvas.className = "model-share-canvas";
  const center = document.createElement("div");
  center.className = "model-share-center";
  const centerValue = document.createElement("strong");
  centerValue.textContent = spec.totalLabel;
  const centerUnit = document.createElement("span");
  centerUnit.textContent = "tokens";
  center.append(centerValue, centerUnit);
  visual.append(canvas, center);

  const listWrap = document.createElement("div");
  listWrap.className = "model-share-list-wrap";
  const list = document.createElement("div");
  list.className = "model-share-list";
  listWrap.append(list);

  const renderListItems = () => {
    const visibleItems = modelListExpanded
      ? spec.items
      : spec.items.slice(0, DEFAULT_VISIBLE_SHARE_MODELS);
    const rows = visibleItems.map((item, index) => {
      const row = document.createElement("div");
      row.className = "model-share-item";
      row.title = item.id;

      const main = document.createElement("div");
      main.className = "model-share-item-main";

      const nameRow = document.createElement("div");
      nameRow.className = "model-share-item-name-row";
      const dot = document.createElement("span");
      dot.className = "model-dot";
      dot.style.background = item.color;
      dot.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.className = "model-share-item-name";
      name.textContent = item.id;
      nameRow.append(dot, name);

      const tokens = document.createElement("span");
      tokens.className = "model-share-item-tokens";
      tokens.textContent = item.tokensLabel;

      main.append(nameRow, tokens);

      const pct = document.createElement("span");
      pct.className = "model-share-item-pct";
      pct.textContent = item.shareLabel;

      row.append(main, pct);
      row.addEventListener("mouseenter", () => shareHandle?.highlight(index));
      row.addEventListener("mouseleave", () => shareHandle?.downplay(index));
      return row;
    });
    list.replaceChildren(...rows);
  };

  renderListItems();

  if (spec.items.length > DEFAULT_VISIBLE_SHARE_MODELS) {
    const toggleLabel = () =>
      modelListExpanded ? t(locale).board.collapse : t(locale).board.expandAllTotal(spec.items.length);
    const { button: toggleBtn, labelNode } = createModelToggleButton(
      toggleLabel(),
      modelListExpanded,
      "model-list-toggle"
    );
    toggleBtn.addEventListener("click", () => {
      modelListExpanded = !modelListExpanded;
      toggleBtn.classList.toggle("is-expanded", modelListExpanded);
      toggleBtn.setAttribute("aria-expanded", String(modelListExpanded));
      labelNode.textContent = toggleLabel();
      renderListItems();
    });
    listWrap.append(toggleBtn);
  }

  body.append(visual, listWrap);
  section.append(body);

  return {
    section,
    bindHandle: (handle) => {
      shareHandle = handle;
    }
  };
}

function buildChartSpec(): UsageChartSpec {
  const b = t(locale).board;
  if (appliedFilter.preset === "all") {
    const end = new Date();
    end.setHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setDate(start.getDate() - 364);
    const points: Array<[string, number]> = [];
    const cursor = new Date(start);
    while (cursor <= end) {
      const day = localDay(cursor);
      points.push([day, dayTotal(day)]);
      cursor.setDate(cursor.getDate() + 1);
    }
    return { kind: "heatmap", title: b.pastYear, start: localDay(start), end: localDay(end), points };
  }

  const { start, end } = resolvedRange(appliedFilter);
  if (start === end) {
    return {
      kind: "line",
      title: b.hourlyUsage,
      labels: Array.from({ length: 24 }, (_, hour) => String(hour)),
      values: hourlyTotals()
    };
  }

  const days = eachDay(start, end);
  return {
    kind: "line",
    title: b.dailyUsage,
    labels: days.map(labelDay),
    values: days.map(dayTotal)
  };
}

function buildModelCharts(): ModelChartsBundle {
  const { start, end } = resolvedRange(appliedFilter);
  const calendarDays = appliedFilter.preset === "all" ? [] : eachDay(start, end);
  return buildModelChartsData({
    preset: appliedFilter.preset,
    start,
    end,
    activeDays: activeDays(),
    calendarDays,
    labelDay,
    getModelsForDays: (days) => filteredModels(days),
    dark: theme === "dark",
    locale
  });
}

function hourlyTotals(): number[] {
  const totals = Array.from({ length: 24 }, () => 0);
  for (const model of filteredModels(activeDays())) {
    const hours = model.counts.hours;
    if (!hours) continue;
    for (let hour = 0; hour < 24; hour += 1) {
      const bucket = hours[String(hour)];
      if (bucket) totals[hour] += totalTokens(bucket);
    }
  }
  return totals;
}

function dayTotal(day: string): number {
  return filteredModels([day]).reduce((sum, model) => sum + totalTokens(model.counts), 0);
}

function eachDay(start: string, end: string): string[] {
  const days: string[] = [];
  const cursor = parseDay(start);
  const last = parseDay(end);
  while (cursor <= last) {
    days.push(localDay(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function renderStatusBanner(): HTMLElement | null {
  if (!report) return null;
  const b = t(locale).board;
  if (sourceId !== "all") {
    const product = report.products.find((item) => item.id === sourceId);
    if (!product) return null;
    if (product.status === "error") {
      const localized = localizeBackendMessage(product.errorMessage, locale);
      return statusBanner(localized || b.sourceReadFailed(product.name), true);
    }
    if (product.status === "missing") {
      return statusBanner(b.sourceMissingDir(product.name), false);
    }
    if (product.sourcePresent === false) {
      return statusBanner(b.sourceArchivedNotice(product.name), false);
    }
    return null;
  }

  const failed = report.products.filter((item) => item.status === "error");
  if (failed.length === 0) return null;
  const detail = failed
    .map((item) => {
      const localized = localizeBackendMessage(item.errorMessage, locale);
      return localized ? `${item.name}${b.parenWrap(localized)}` : item.name;
    })
    .join(b.listJoiner);
  return statusBanner(b.partialSourceFailed(detail), true);
}

function statusBanner(text: string, isError: boolean): HTMLElement {
  const banner = document.createElement("p");
  banner.className = isError ? "status-banner is-error" : "status-banner";
  banner.textContent = text;
  return banner;
}

function scopedEarliestDay(): string | null {
  let earliest: string | null = null;
  for (const product of scopedProducts()) {
    for (const [day, models] of Object.entries(product.days)) {
      const matched = modelId === "all"
        ? models.length > 0
        : models.some((item) => item.id === modelId);
      if (!matched) continue;
      if (earliest === null || day < earliest) earliest = day;
    }
  }
  return earliest;
}

function stat(label: string, value: string): HTMLElement {
  const node = document.createElement("div");
  const caption = document.createElement("span");
  caption.className = "kicker";
  caption.textContent = label;
  const amount = document.createElement("strong");
  amount.textContent = value;
  node.append(caption, amount);
  return node;
}

function tile(label: string, value: string): HTMLElement {
  const node = document.createElement("article");
  node.className = "tile glass-card";
  node.append(createRefractLayer(), stat(label, value));
  return node;
}

function shownCounts(): TokenCounts {
  return productCounts({ id: "shown", name: "", status: "ready", models: filteredModels(activeDays()) });
}

function shownCost(): { amount: number; priced: boolean } {
  const pricing = report?.pricing;
  let amount = 0;
  let priced = false;
  for (const model of filteredModels(activeDays())) {
    const price = findModelPrice(model.id, pricing);
    if (!price) continue;
    priced = true;
    amount += modelCost(model.counts, price);
  }
  return { amount, priced };
}

function totalCounts(): TokenCounts {
  return productCounts({ id: "total", name: "", status: "ready", models: filteredModels(null) });
}

function filteredModels(days: string[] | null, ignoreModelFilter = false): ModelUsage[] {
  const models = sumModels(
    scopedProducts().map((product) => {
      const lists = (days ?? rangeDays()).map((item) => product.days[item] ?? []);
      return sumModels(lists);
    })
  );
  if (ignoreModelFilter || modelId === "all") return models;
  return models.filter((model) => model.id === modelId);
}

function availableModels(): ModelUsage[] {
  return filteredModels(null, true).sort((left, right) => totalTokens(right.counts) - totalTokens(left.counts));
}

function activeModelTokenMap(): Map<string, number> {
  const map = new Map<string, number>();
  for (const model of filteredModels(activeDays(), true)) {
    map.set(model.id, totalTokens(model.counts));
  }
  return map;
}

function scopedProducts(): NonNullable<UsageReport["products"]> {
  return (report?.products ?? []).filter((product) => sourceId === "all" || product.id === sourceId);
}

function rangeDays(): string[] {
  if (!report) return [];
  const days: string[] = [];
  const cursor = new Date(`${report.rangeStart}T00:00:00`);
  const end = new Date(`${report.rangeEnd}T00:00:00`);
  while (cursor <= end) {
    days.push(localDay(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function resolvedRange(filter: DateFilter): { start: string; end: string } {
  const today = localDay(new Date());
  if (filter.preset !== "custom" && filter.followNow) {
    const days = presetDays(filter.preset);
    if (days === null) return { start: fullHistoryStart(), end: today };
    return { start: shiftDay(today, 1 - days), end: today };
  }
  const start = filter.start <= filter.end ? filter.start : filter.end;
  const end = filter.followNow ? today : filter.end >= filter.start ? filter.end : filter.start;
  return start <= end ? { start, end } : { start: end, end: start };
}

function activeDays(): string[] {
  const { start, end } = resolvedRange(appliedFilter);
  return rangeDays().filter((day) => day >= start && day <= end);
}

function minSelectableDay(): string | null {
  return report?.rangeStart ?? null;
}

function clampDay(day: string): string {
  const today = localDay(new Date());
  const minDay = minSelectableDay();
  if (day > today) return today;
  if (minDay && day < minDay) return minDay;
  return day;
}

function syncFilterBounds(filter: DateFilter): DateFilter {
  const today = localDay(new Date());
  if (filter.preset !== "custom" && filter.followNow) {
    const days = presetDays(filter.preset);
    return {
      preset: filter.preset,
      start: days === null ? fullHistoryStart() : clampDay(shiftDay(today, 1 - days)),
      end: today,
      followNow: true
    };
  }
  const start = clampDay(filter.start);
  const end = filter.followNow ? today : clampDay(filter.end);
  return {
    ...filter,
    start: start <= end ? start : end,
    end: end >= start ? end : start
  };
}

function todayFilter(): DateFilter {
  const today = localDay(new Date());
  return { preset: "today", start: today, end: today, followNow: true };
}

function presetDays(preset: PresetId): number | null {
  const found = DATE_PRESETS.find((item) => item.id === preset);
  if (!found || !("days" in found)) return null;
  return found.days;
}

function fullHistoryStart(): string {
  return clampDay(report?.rangeStart ?? localDay(new Date()));
}

function presetFilter(preset: PresetId): DateFilter {
  const today = localDay(new Date());
  const days = presetDays(preset);
  return {
    preset,
    start: days === null ? fullHistoryStart() : shiftDay(today, 1 - days),
    end: today,
    followNow: true
  };
}

function dateLabel(filter: DateFilter): string {
  const tb = t(locale).toolbar;
  if (filter.preset !== "custom") return tb.datePresets[filter.preset];
  if (filter.followNow) return `${labelDay(filter.start)} – ${tb.dateToday}`;
  return filter.start === filter.end
    ? labelDay(filter.start)
    : `${labelDay(filter.start)} – ${labelDay(filter.end)}`;
}

function dateSummaryText(filter: DateFilter): string {
  const tb = t(locale).toolbar;
  if (selectingRangeEnd) return tb.dateSelectEndHint(labelDay(filter.start));
  const { start, end } = resolvedRange(filter);
  const span = daySpan(start, end);
  if (start === end) return tb.dateSummarySingle(labelDay(start));
  return tb.dateSummaryRange(labelDay(start), labelDay(end), span);
}

function daySpan(start: string, end: string): number {
  const diff = parseDay(end).getTime() - parseDay(start).getTime();
  return Math.max(1, Math.round(diff / 86_400_000) + 1);
}

function parseDay(day: string): Date {
  return new Date(`${day}T00:00:00`);
}

function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function monthEnd(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

function shiftMonth(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function shiftDay(day: string, amount: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + amount);
  return localDay(date);
}

document.addEventListener("pointerdown", (event) => {
  if (openPopover === null) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(".popover, .dropdown-wrap, .refresh-combo, .source, .window-button")
  ) {
    return;
  }
  closePopover();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || openPopover === null) return;
  closePopover();
});

function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function labelDay(day: string): string {
  const [year, month, date] = day.split("-");
  const currentYear = String(new Date().getFullYear());
  if (year && year !== currentYear) return `${year}/${Number(month)}/${Number(date)}`;
  return `${Number(month)}/${Number(date)}`;
}

function formatSlashDay(day: string): string {
  return day.replaceAll("-", "/");
}

function parseUserDay(raw: string): string | null {
  const match = raw.trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return localDay(date);
}

function message(text: string): HTMLElement {
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = text;
  return note;
}
