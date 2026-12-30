import {
  getLocale,
  localizeBackendMessage,
  localizeQuotaGroupName,
  localizeQuotaWindowLabel,
  t,
  type Locale
} from "./i18n";

export type QuotaSourceId = "codex" | "antigravity";

export interface QuotaBucket {
  id: string;
  label: string;
  window: "5h" | "weekly" | "other";
  windowMinutes?: number | null;
  remainingPercent: number;
  usedPercent: number;
  resetsAt: string | null;
  description?: string | null;
}

export interface QuotaGroup {
  id: string;
  name: string;
  subtitle?: string | null;
  buckets: QuotaBucket[];
}

export interface QuotaExtraInfo {
  creditsBalance?: string | null;
  hasCredits?: boolean;
  unlimited?: boolean;
  resetCreditsAvailable?: number | null;
}

export interface SourceQuota {
  id: QuotaSourceId;
  name: string;
  status: "ready" | "missing" | "unsupported" | "error";
  origin: "live" | "snapshot" | "none";
  planType?: string | null;
  fetchedAt: string;
  snapshotAt?: string | null;
  groups: QuotaGroup[];
  extra?: QuotaExtraInfo | null;
  errorMessage?: string | null;
  cached?: boolean;
}

export interface QuotaQueryOptions {
  source?: QuotaSourceId | "all";
  force?: boolean;
  cacheOnly?: boolean;
  lang?: Locale;
}

export interface QuotaBatchResponse {
  updatedAt: string | null;
  sources: Partial<Record<QuotaSourceId, SourceQuota>>;
}

export interface QuotaCardState {
  loading: boolean;
  data: SourceQuota | null;
}

export const QUOTA_SOURCE_ORDER: readonly QuotaSourceId[] = ["codex", "antigravity"];

export function getQuotaSourceMeta(
  id: QuotaSourceId,
  locale: Locale = getLocale()
): { name: string; loadingHint: string; missingHint: string } {
  const q = t(locale).quota;
  if (id === "codex") {
    return {
      name: "Codex",
      loadingHint: q.codexLoadingHint,
      missingHint: q.codexMissingHint
    };
  }
  return {
    name: "Antigravity",
    loadingHint: q.agyLoadingHint,
    missingHint: q.agyMissingHint
  };
}

export const QUOTA_SOURCE_META: Record<
  QuotaSourceId,
  { name: string; loadingHint: string; missingHint: string }
> = {
  codex: {
    name: "Codex",
    loadingHint: t("zh-CN").quota.codexLoadingHint,
    missingHint: t("zh-CN").quota.codexMissingHint
  },
  antigravity: {
    name: "Antigravity",
    loadingHint: t("zh-CN").quota.agyLoadingHint,
    missingHint: t("zh-CN").quota.agyMissingHint
  }
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatTimeShort(iso: string | null | undefined, nowMs = Date.now()): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  const now = new Date(nowMs);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatSnapshotClock(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatResetClock(resetMs: number, nowMs: number, locale: Locale): string {
  const q = t(locale).quota;
  const reset = new Date(resetMs);
  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  const resetDayStart = new Date(resetMs);
  resetDayStart.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((resetDayStart.getTime() - todayStart.getTime()) / 86_400_000);
  const hm = `${pad2(reset.getHours())}:${pad2(reset.getMinutes())}`;
  if (dayDiff === 0) return q.todayAt(hm);
  if (dayDiff === 1) return q.tomorrowAt(hm);
  if (dayDiff === -1) return q.yesterdayAt(hm);
  return `${reset.getMonth() + 1}/${reset.getDate()} ${hm}`;
}

function formatCountdown(diffMs: number, locale: Locale): string {
  const q = t(locale).quota;
  const totalMinutes = Math.max(0, Math.round(diffMs / 60_000));
  if (totalMinutes < 1) return q.resettingSoon;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? q.countdownDaysHours(days, hours) : q.countdownDays(days);
  }
  if (hours > 0) {
    return minutes > 0 ? q.countdownHoursMins(hours, minutes) : q.countdownHours(hours);
  }
  return q.countdownMins(minutes);
}

export function formatResetLabel(
  bucket: QuotaBucket,
  origin: SourceQuota["origin"],
  nowMs = Date.now(),
  locale: Locale = getLocale()
): { text: string; expired: boolean } {
  const q = t(locale).quota;
  if (!bucket.resetsAt) {
    return {
      text: bucket.remainingPercent >= 100 ? q.fullQuota : q.noResetTime,
      expired: false
    };
  }
  const resetMs = Date.parse(bucket.resetsAt);
  if (!Number.isFinite(resetMs)) {
    return { text: q.noResetTime, expired: false };
  }
  const clock = formatResetClock(resetMs, nowMs, locale);
  if (resetMs <= nowMs) {
    return origin === "snapshot"
      ? { text: q.resetPassed(clock), expired: true }
      : { text: q.refreshingSoon(clock), expired: false };
  }
  return {
    text: q.resetsAtCountdown(clock, formatCountdown(resetMs - nowMs, locale)),
    expired: false
  };
}

export function formatQuotaPercent(value: number): string {
  const clamped = Math.min(100, Math.max(0, Number(value) || 0));
  if (clamped > 0 && clamped < 1) return `${clamped.toFixed(1)}%`;
  return `${Math.round(clamped)}%`;
}

export function quotaTone(
  remainingPercent: number,
  expired: boolean
): "healthy" | "warning" | "critical" | "reset" {
  if (expired) return "reset";
  if (remainingPercent > 50) return "healthy";
  if (remainingPercent > 20) return "warning";
  return "critical";
}

function formatPlanLabel(planType: string | null | undefined): string | null {
  if (!planType) return null;
  const trimmed = planType.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const known: Record<string, string> = {
    plus: "Plus",
    pro: "Pro",
    team: "Team",
    enterprise: "Enterprise",
    free: "Free",
    ultra: "Ultra",
    "api key": "API Key"
  };
  return known[lower] ?? trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function originBadgeText(
  data: SourceQuota,
  locale: Locale
): { text: string; kind: "live" | "snapshot" | "cached" } {
  const q = t(locale).quota;
  if (data.origin === "snapshot") {
    const clock = formatSnapshotClock(data.snapshotAt);
    return { text: clock ? q.originSnapshotAt(clock) : q.originSnapshot, kind: "snapshot" };
  }
  if (data.cached) {
    return { text: q.originCached, kind: "cached" };
  }
  return { text: q.originLive, kind: "live" };
}

export interface RenderQuotaBoardParams {
  states: Record<QuotaSourceId, QuotaCardState>;
  icons: Record<QuotaSourceId, string>;
  refreshIconHtml: string;
  createRefractLayer: () => HTMLElement;
  onRefreshSource: (id: QuotaSourceId) => void;
  nowMs?: number;
  locale?: Locale;
}

export function renderQuotaBoard(params: RenderQuotaBoardParams): HTMLElement {
  const nowMs = params.nowMs ?? Date.now();
  const locale = params.locale ?? getLocale();
  const board = document.createElement("div");
  board.className = "board quota-board";

  const stack = document.createElement("div");
  stack.className = "quota-stack";

  for (const id of QUOTA_SOURCE_ORDER) {
    stack.append(renderSourceCard(id, params.states[id], params, nowMs, locale));
  }

  board.append(stack);
  return board;
}

function renderSourceCard(
  id: QuotaSourceId,
  state: QuotaCardState,
  params: RenderQuotaBoardParams,
  nowMs: number,
  locale: Locale
): HTMLElement {
  const meta = getQuotaSourceMeta(id, locale);
  const q = t(locale).quota;
  const data = state.data;

  const section = document.createElement("section");
  section.className = "glass-card quota-card";
  section.append(params.createRefractLayer());

  // Card header
  const head = document.createElement("div");
  head.className = "quota-card-head";

  const identity = document.createElement("div");
  identity.className = "quota-card-identity";

  const iconBox = document.createElement("span");
  iconBox.className = "quota-source-badge";
  iconBox.innerHTML = params.icons[id];

  const titleWrap = document.createElement("div");
  titleWrap.className = "quota-card-title-wrap";

  const titleRow = document.createElement("div");
  titleRow.className = "quota-card-title-row";

  const heading = document.createElement("h2");
  heading.className = "quota-card-title";
  heading.textContent = data?.name || meta.name;
  titleRow.append(heading);

  const plan = formatPlanLabel(data?.planType);
  if (plan) {
    const planPill = document.createElement("span");
    planPill.className = "quota-pill quota-pill-plan";
    planPill.textContent = plan;
    titleRow.append(planPill);
  }

  if (data && data.status === "ready") {
    const originInfo = originBadgeText(data, locale);
    const originPill = document.createElement("span");
    originPill.className = `quota-pill quota-pill-${originInfo.kind}`;
    originPill.textContent = originInfo.text;
    titleRow.append(originPill);
  } else if (state.loading) {
    const syncPill = document.createElement("span");
    syncPill.className = "quota-pill quota-pill-sync";
    syncPill.textContent = q.querying;
    titleRow.append(syncPill);
  }

  titleWrap.append(titleRow);
  identity.append(iconBox, titleWrap);

  const actions = document.createElement("div");
  actions.className = "quota-card-actions";

  if (data?.fetchedAt && data.status === "ready") {
    const updated = formatTimeShort(data.fetchedAt, nowMs);
    if (updated) {
      const updatedLabel = document.createElement("span");
      updatedLabel.className = "quota-updated";
      updatedLabel.textContent = q.updatedAt(updated);
      actions.append(updatedLabel);
    }
  }

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = state.loading ? "quota-card-refresh is-loading" : "quota-card-refresh";
  const refreshLabel = q.refreshSourceTitle(meta.name);
  refreshBtn.title = refreshLabel;
  refreshBtn.setAttribute("aria-label", refreshLabel);
  refreshBtn.disabled = state.loading;
  refreshBtn.innerHTML = params.refreshIconHtml;
  const refreshSvg = refreshBtn.querySelector(".icon-refresh");
  if (refreshSvg && state.loading) refreshSvg.classList.add("is-spinning");
  refreshBtn.addEventListener("click", () => params.onRefreshSource(id));
  actions.append(refreshBtn);

  head.append(identity, actions);
  section.append(head);

  // Soft warning notice when showing cached / fallback data alongside an error
  const localizedError = localizeBackendMessage(data?.errorMessage, locale);
  if (data && data.status === "ready" && localizedError) {
    const notice = document.createElement("p");
    notice.className = "quota-card-notice";
    notice.textContent = localizedError;
    section.append(notice);
  }

  // Body
  if (!data && state.loading) {
    section.append(renderLoadingSkeleton(meta.loadingHint));
    return section;
  }

  if (data && data.status === "ready" && data.groups.length > 0) {
    const groupsWrap = document.createElement("div");
    groupsWrap.className = "quota-groups";
    const showGroupHeaders = data.groups.length > 1 || Boolean(data.groups[0]?.subtitle);

    for (const group of data.groups) {
      const groupEl = document.createElement("div");
      groupEl.className = "quota-group";

      if (showGroupHeaders) {
        const groupHead = document.createElement("div");
        groupHead.className = "quota-group-head";

        const groupTitle = document.createElement("h3");
        groupTitle.className = "quota-group-title";
        groupTitle.textContent = localizeQuotaGroupName(group.name, locale);
        groupHead.append(groupTitle);

        if (group.subtitle) {
          const groupSub = document.createElement("span");
          groupSub.className = "quota-group-sub";
          groupSub.textContent = group.subtitle;
          groupSub.title = group.subtitle;
          groupHead.append(groupSub);
        }

        groupEl.append(groupHead);
      }

      const bucketsGrid = document.createElement("div");
      bucketsGrid.className = group.buckets.length === 1 ? "quota-buckets is-single" : "quota-buckets";

      for (const bucket of group.buckets) {
        bucketsGrid.append(renderBucket(bucket, data.origin, nowMs, locale));
      }

      groupEl.append(bucketsGrid);
      groupsWrap.append(groupEl);
    }

    section.append(groupsWrap);

    if (data.extra) {
      const extraRow = renderExtraRow(data.extra, locale);
      if (extraRow) section.append(extraRow);
    }

    return section;
  }

  // Missing, unsupported (e.g. API Key), or error empty state
  const empty = document.createElement("div");
  empty.className = data?.status === "error" ? "quota-empty is-error" : "quota-empty";

  const msg = document.createElement("p");
  msg.textContent = localizedError || meta.missingHint;
  empty.append(msg);

  if (data?.status === "error" || data?.status === "unsupported") {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "quota-retry-btn";
    retry.textContent = data.status === "unsupported" ? q.recheck : q.retryQuery;
    retry.disabled = state.loading;
    retry.addEventListener("click", () => params.onRefreshSource(id));
    empty.append(retry);
  }

  section.append(empty);
  return section;
}

function renderBucket(
  bucket: QuotaBucket,
  origin: SourceQuota["origin"],
  nowMs: number,
  locale: Locale
): HTMLElement {
  const q = t(locale).quota;
  const resetInfo = formatResetLabel(bucket, origin, nowMs, locale);
  const tone = quotaTone(bucket.remainingPercent, resetInfo.expired);

  const item = document.createElement("div");
  item.className = `quota-bucket is-${tone}`;

  const top = document.createElement("div");
  top.className = "quota-bucket-top";

  const label = document.createElement("span");
  label.className = "quota-bucket-label";
  label.textContent = localizeQuotaWindowLabel(bucket, locale);

  const reading = document.createElement("div");
  reading.className = "quota-bucket-reading";

  const value = document.createElement("strong");
  value.className = `quota-bucket-pct is-${tone}`;
  value.textContent = resetInfo.expired ? q.resetDone : formatQuotaPercent(bucket.remainingPercent);
  if (!resetInfo.expired) {
    value.title = q.bucketTooltip(bucket.remainingPercent, bucket.usedPercent);
  }

  reading.append(value);
  if (!resetInfo.expired) {
    const suffix = document.createElement("span");
    suffix.className = "quota-bucket-suffix";
    suffix.textContent = q.remainingSuffix;
    reading.append(suffix);
  }

  top.append(label, reading);

  const bar = document.createElement("div");
  bar.className = "bar quota-bar";
  const fill = document.createElement("span");
  fill.className = `quota-bar-fill is-${tone}`;
  fill.style.width = resetInfo.expired ? "100%" : `${Math.min(100, Math.max(0, bucket.remainingPercent))}%`;
  bar.append(fill);

  const foot = document.createElement("div");
  foot.className = "quota-bucket-foot";

  const resetNode = document.createElement("span");
  resetNode.className = "quota-bucket-reset";
  resetNode.textContent = resetInfo.text;

  const usedNode = document.createElement("span");
  usedNode.className = "quota-bucket-used";
  const usedPctStr = formatQuotaPercent(bucket.usedPercent);
  usedNode.textContent = resetInfo.expired ? q.lastUsed(usedPctStr) : q.usedPct(usedPctStr);

  foot.append(resetNode, usedNode);

  item.append(top, bar, foot);
  return item;
}

function renderExtraRow(extra: QuotaExtraInfo, locale: Locale): HTMLElement | null {
  const q = t(locale).quota;
  const chips: string[] = [];
  if (extra.unlimited) {
    chips.push(q.extraUnlimited);
  } else if (extra.hasCredits && extra.creditsBalance) {
    chips.push(q.extraCredits(extra.creditsBalance));
  }
  if (typeof extra.resetCreditsAvailable === "number" && extra.resetCreditsAvailable > 0) {
    chips.push(q.extraResetCredits(extra.resetCreditsAvailable));
  }
  if (chips.length === 0) return null;

  const row = document.createElement("div");
  row.className = "quota-extra";
  for (const text of chips) {
    const pill = document.createElement("span");
    pill.className = "quota-extra-pill";
    pill.textContent = text;
    row.append(pill);
  }
  return row;
}

function renderLoadingSkeleton(hint: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "quota-skeleton";

  const grid = document.createElement("div");
  grid.className = "quota-buckets";
  for (let i = 0; i < 2; i += 1) {
    const cell = document.createElement("div");
    cell.className = "quota-bucket quota-skeleton-cell";
    cell.innerHTML =
      `<div class="skeleton-row"><span class="skeleton-line is-short"></span><span class="skeleton-line is-mini"></span></div>` +
      `<div class="skeleton-bar"></div>` +
      `<div class="skeleton-row"><span class="skeleton-line is-med"></span></div>`;
    grid.append(cell);
  }

  const note = document.createElement("p");
  note.className = "quota-loading-hint";
  note.textContent = hint;

  wrap.append(grid, note);
  return wrap;
}
