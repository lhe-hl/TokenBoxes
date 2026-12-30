import * as echarts from "echarts/dist/echarts.esm.min.js";
import { getLocale, t } from "./i18n";
import type { ModelShareSpec, ModelTrendSpec } from "./model-charts";
import { formatExact, formatWan } from "./tokens";

export type UsageChartSpec =
  | { kind: "line"; title: string; labels: string[]; values: number[] }
  | { kind: "heatmap"; title: string; start: string; end: string; points: Array<[string, number]> };

export interface ModelTrendChartHandle {
  dispose(): void;
  setHiddenIds(hidden: ReadonlySet<string>): void;
}

export interface ModelShareChartHandle {
  dispose(): void;
  highlight(index: number): void;
  downplay(index: number): void;
}

const HEATMAP_COLUMNS = 53;
const HEATMAP_ROWS = 7;
const MAX_TOOLTIP_MODELS = 10;

export function mountUsageChart(host: HTMLElement, spec: UsageChartSpec): () => void {
  const chart = echarts.init(host, undefined, { renderer: "canvas" });
  let resizeFrame = 0;
  const paint = () => {
    if (spec.kind === "heatmap") {
      const cell = squareCell(host);
      host.style.height = `${28 + cell * HEATMAP_ROWS + 16}px`;
    }
    chart.resize();
    chart.setOption({
      textStyle: { fontFamily: getComputedStyle(host).fontFamily },
      ...chartOption(spec, host)
    }, true);
  };
  paint();
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(paint);
  });
  observer.observe(host);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(resizeFrame);
    chart.dispose();
  };
}

export function mountModelTrendChart(
  host: HTMLElement,
  spec: ModelTrendSpec,
  initialHiddenIds: ReadonlySet<string> = new Set()
): ModelTrendChartHandle {
  const chart = echarts.init(host, undefined, { renderer: "canvas" });
  let hiddenIds = new Set(initialHiddenIds);
  let resizeFrame = 0;

  const paint = () => {
    chart.resize();
    chart.setOption({
      textStyle: { fontFamily: getComputedStyle(host).fontFamily },
      ...modelTrendOption(spec, hiddenIds)
    }, true);
  };

  paint();
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(paint);
  });
  observer.observe(host);

  return {
    dispose: () => {
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
      chart.dispose();
    },
    setHiddenIds: (nextHidden: ReadonlySet<string>) => {
      hiddenIds = new Set(nextHidden);
      chart.setOption({
        legend: {
          show: false,
          selected: buildLegendSelected(spec, hiddenIds)
        }
      });
    }
  };
}

export function mountModelShareChart(
  host: HTMLElement,
  spec: ModelShareSpec
): ModelShareChartHandle {
  const chart = echarts.init(host, undefined, { renderer: "canvas" });
  let resizeFrame = 0;

  const paint = () => {
    chart.resize();
    chart.setOption({
      textStyle: { fontFamily: getComputedStyle(host).fontFamily },
      ...modelShareOption(spec)
    }, true);
  };

  paint();
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(paint);
  });
  observer.observe(host);

  return {
    dispose: () => {
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
      chart.dispose();
    },
    highlight: (index: number) => {
      if (index < 0 || index >= spec.items.length) return;
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: index });
    },
    downplay: (index: number) => {
      if (index < 0 || index >= spec.items.length) return;
      chart.dispatchAction({ type: "downplay", seriesIndex: 0, dataIndex: index });
    }
  };
}

function chartOption(spec: UsageChartSpec, host: HTMLElement) {
  const dark = document.documentElement.dataset.theme === "dark";
  const text = dark ? "rgba(255,255,255,0.72)" : "rgba(17,24,39,0.62)";
  const line = dark ? "#7dd3fc" : "#111827";
  const split = dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
  if (spec.kind === "heatmap") return heatmapOption(spec, text, host);
  return lineOption(spec, text, line, split);
}

function squareCell(host: HTMLElement): number {
  const pad = getLocale() === "en" ? 54 : 48;
  const width = Math.max(host.clientWidth - pad, HEATMAP_COLUMNS);
  return Math.max(8, Math.floor(width / HEATMAP_COLUMNS));
}

function buildLegendSelected(
  spec: ModelTrendSpec,
  hiddenIds: ReadonlySet<string>
): Record<string, boolean> {
  const selected: Record<string, boolean> = {};
  for (const item of spec.series) {
    selected[item.id] = !hiddenIds.has(item.id);
  }
  return selected;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function lineOption(
  spec: Extract<UsageChartSpec, { kind: "line" }>,
  text: string,
  line: string,
  split: string
) {
  return {
    animationDuration: 280,
    backgroundColor: "transparent",
    grid: { left: 8, right: 12, top: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis",
      confine: true,
      valueFormatter: (value: unknown) => formatWan(Number(value) || 0)
    },
    xAxis: {
      type: "category",
      data: spec.labels,
      axisLabel: { color: text, fontSize: 11 },
      axisLine: { lineStyle: { color: split } },
      axisTick: { show: false }
    },
    yAxis: {
      type: "value",
      axisLabel: { color: text, fontSize: 11, formatter: (value: number) => formatWan(value) },
      splitLine: { lineStyle: { color: split } }
    },
    series: [
      {
        type: "line",
        data: spec.values,
        smooth: true,
        showSymbol: spec.values.length <= 24,
        symbolSize: 6,
        lineStyle: { width: 2, color: line },
        itemStyle: { color: line },
        areaStyle: { color: line, opacity: 0.08 }
      }
    ]
  };
}

function modelTrendOption(spec: ModelTrendSpec, hiddenIds: ReadonlySet<string>) {
  const dark = document.documentElement.dataset.theme === "dark";
  const text = dark ? "rgba(255,255,255,0.72)" : "rgba(17,24,39,0.62)";
  const split = dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
  const showSymbol = spec.labels.length <= 24;

  return {
    animationDuration: 280,
    backgroundColor: "transparent",
    legend: {
      show: false,
      selected: buildLegendSelected(spec, hiddenIds)
    },
    grid: { left: 8, right: 12, top: 14, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis",
      confine: true,
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [];
        if (list.length === 0) return "";
        const first = list[0] as { axisValueLabel?: unknown; axisValue?: unknown };
        const rawLabel = String(first.axisValueLabel ?? first.axisValue ?? "");
        const header = /^\d{1,2}$/.test(rawLabel) ? `${rawLabel}:00` : escapeHtml(rawLabel);

        const entries = list
          .map((item) => {
            const entry = item as { seriesName?: unknown; value?: unknown; color?: unknown };
            return {
              name: String(entry.seriesName ?? ""),
              value: Number(entry.value) || 0,
              color: typeof entry.color === "string" ? entry.color : "#888"
            };
          })
          .filter((entry) => entry.value > 0)
          .sort((left, right) => right.value - left.value);

        if (entries.length === 0) {
          return `<div style="font-size:12px;"><strong>${header}</strong><div style="opacity:0.7;margin-top:4px;">${escapeHtml(t().board.noUsage)}</div></div>`;
        }

        const shown = entries.slice(0, MAX_TOOLTIP_MODELS);
        const rows = shown.map((entry) => {
          const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:${escapeHtml(entry.color)};margin-right:6px;flex-shrink:0;"></span>`;
          return `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:3px;"><span style="display:inline-flex;align-items:center;min-width:0;">${dot}<span style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(entry.name)}</span></span><strong style="font-variant-numeric:tabular-nums;">${escapeHtml(formatWan(entry.value))}</strong></div>`;
        });
        if (entries.length > MAX_TOOLTIP_MODELS) {
          rows.push(
            `<div style="margin-top:4px;opacity:0.7;font-size:11px;">${escapeHtml(t().board.moreModels(entries.length - MAX_TOOLTIP_MODELS))}</div>`
          );
        }
        return `<div style="font-size:12px;"><strong>${header}</strong>${rows.join("")}</div>`;
      }
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: spec.labels,
      axisLabel: { color: text, fontSize: 11 },
      axisLine: { lineStyle: { color: split } },
      axisTick: { show: false }
    },
    yAxis: {
      type: "value",
      axisLabel: { color: text, fontSize: 11, formatter: (value: number) => formatWan(value) },
      splitLine: { lineStyle: { color: split } }
    },
    series: spec.series.map((seriesItem) => ({
      name: seriesItem.id,
      type: "line",
      data: seriesItem.values,
      smooth: true,
      showSymbol,
      symbolSize: 5,
      lineStyle: { width: 2, color: seriesItem.color },
      itemStyle: { color: seriesItem.color },
      emphasis: { focus: "series" }
    }))
  };
}

function modelShareOption(spec: ModelShareSpec) {
  const dark = document.documentElement.dataset.theme === "dark";
  const borderColor = dark ? "rgba(18, 22, 34, 0.78)" : "rgba(255, 255, 255, 0.9)";

  return {
    animationDuration: 280,
    backgroundColor: "transparent",
    tooltip: {
      trigger: "item",
      confine: true,
      formatter: (param: unknown) => {
        const entry = param as {
          name?: unknown;
          value?: unknown;
          color?: unknown;
          data?: { shareLabel?: string };
        };
        const name = String(entry.name ?? "");
        const value = Number(entry.value) || 0;
        const color = typeof entry.color === "string" ? entry.color : "#888";
        const shareLabel = entry.data?.shareLabel ?? "";
        const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:${escapeHtml(color)};margin-right:6px;"></span>`;
        return `<div style="font-size:12px;"><div>${dot}<strong>${escapeHtml(name)}</strong></div><div style="margin-top:3px;font-variant-numeric:tabular-nums;">${escapeHtml(formatExact(value))} tokens (${escapeHtml(shareLabel)})</div></div>`;
      }
    },
    series: [
      {
        type: "pie",
        radius: ["56%", "84%"],
        center: ["50%", "50%"],
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        itemStyle: {
          borderColor,
          borderWidth: spec.items.length > 1 ? 2 : 0
        },
        emphasis: {
          scale: true,
          scaleSize: 5
        },
        data: spec.items.map((item) => ({
          name: item.id,
          value: item.tokens,
          itemStyle: { color: item.color },
          shareLabel: item.shareLabel
        }))
      }
    ]
  };
}

function heatmapOption(
  spec: Extract<UsageChartSpec, { kind: "heatmap" }>,
  text: string,
  host: HTMLElement
) {
  const cell = squareCell(host);
  const style = getComputedStyle(host);
  const colors = Array.from({ length: 5 }, (_, i) => style.getPropertyValue(`--heat-${i}`).trim());
  const positive = spec.points.map(([, value]) => value).filter(value => value > 0).sort((a, b) => a - b);
  const quartiles = [0.25, 0.5, 0.75].map(q => positive[Math.ceil(q * positive.length) - 1]);
  const data = spec.points.map(point => {
    const level = point[1] === 0 ? 0 : 1 + quartiles.filter(cutoff => point[1] > cutoff).length;
    return { value: point, itemStyle: { color: colors[level] } };
  });
  const locale = getLocale();
  const catalog = t(locale);
  return {
    animation: false,
    backgroundColor: "transparent",
    tooltip: {
      confine: true,
      formatter: (item: { value?: [string, number] }) => {
        const value = item.value;
        if (!value) return "";
        return `${value[0]}<br/>${formatExact(value[1], locale)} Tokens`;
      }
    },
    calendar: {
      range: [spec.start, spec.end],
      cellSize: [cell, cell],
      top: 28,
      left: locale === "en" ? 42 : 36,
      splitLine: { show: false },
      itemStyle: { color: "transparent", borderWidth: 0 },
      yearLabel: { show: false },
      dayLabel: { color: text, fontSize: 11, firstDay: 0, nameMap: [...catalog.toolbar.weekdaysShort] },
      monthLabel: { color: text, fontSize: 11, nameMap: catalog.board.heatmapMonthNameMap }
    },
    series: [
      {
        type: "scatter",
        coordinateSystem: "calendar",
        symbol: "roundRect",
        symbolSize: cell - 2,
        itemStyle: { opacity: 1 },
        emphasis: { scale: false },
        data
      }
    ]
  };
}
