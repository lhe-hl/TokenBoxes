import * as echarts from "echarts/dist/echarts.esm.min.js";
import { formatWan } from "./tokens";

export type UsageChartSpec =
  | { kind: "line"; title: string; labels: string[]; values: number[] }
  | { kind: "heatmap"; title: string; start: string; end: string; points: Array<[string, number]> };

const HEATMAP_COLUMNS = 53;
const HEATMAP_ROWS = 7;

export function mountUsageChart(host: HTMLElement, spec: UsageChartSpec): () => void {
  const chart = echarts.init(host, undefined, { renderer: "canvas" });
  const paint = () => {
    if (spec.kind === "heatmap") {
      const cell = squareCell(host);
      host.style.height = `${28 + cell * HEATMAP_ROWS + 16}px`;
    }
    chart.setOption(chartOption(spec, host), true);
    chart.resize();
  };
  paint();
  const observer = new ResizeObserver(() => paint());
  observer.observe(host);
  return () => {
    observer.disconnect();
    chart.dispose();
  };
}

function chartOption(spec: UsageChartSpec, host: HTMLElement) {
  const dark = document.documentElement.dataset.theme === "dark";
  const text = dark ? "rgba(255,255,255,0.72)" : "rgba(17,24,39,0.62)";
  const line = dark ? "#7dd3fc" : "#111827";
  const split = dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
  const low = dark ? "#1e293b" : "#e7eef8";
  const high = dark ? "#7dd3fc" : "#111827";
  if (spec.kind === "heatmap") return heatmapOption(spec, text, low, high, squareCell(host));
  return lineOption(spec, text, line, split);
}

function squareCell(host: HTMLElement): number {
  const width = Math.max(host.clientWidth - 48, HEATMAP_COLUMNS);
  return Math.max(8, Math.floor(width / HEATMAP_COLUMNS));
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

function heatmapOption(
  spec: Extract<UsageChartSpec, { kind: "heatmap" }>,
  text: string,
  low: string,
  high: string,
  cell: number
) {
  const max = spec.points.reduce((peak, point) => Math.max(peak, point[1]), 0);
  return {
    animationDuration: 280,
    backgroundColor: "transparent",
    tooltip: {
      confine: true,
      formatter: (item: { value?: [string, number] }) => {
        const value = item.value;
        if (!value) return "";
        return `${value[0]}<br/>${formatWan(value[1])}`;
      }
    },
    visualMap: {
      min: 0,
      max: Math.max(max, 1),
      show: false,
      inRange: { color: [low, high] }
    },
    calendar: {
      range: [spec.start, spec.end],
      cellSize: [cell, cell],
      top: 28,
      left: 36,
      splitLine: { show: false },
      itemStyle: { borderWidth: 3, borderColor: "transparent", borderRadius: 3 },
      yearLabel: { show: false },
      dayLabel: { color: text, fontSize: 11, firstDay: 0, nameMap: ["日", "一", "二", "三", "四", "五", "六"] },
      monthLabel: { color: text, fontSize: 11, nameMap: "ZH" }
    },
    series: [
      {
        type: "heatmap",
        coordinateSystem: "calendar",
        data: spec.points
      }
    ]
  };
}
