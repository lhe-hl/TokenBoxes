import * as echarts from "echarts/dist/echarts.esm.min.js";
import { formatExact, formatWan } from "./tokens";

export type UsageChartSpec =
  | { kind: "line"; title: string; labels: string[]; values: number[] }
  | { kind: "heatmap"; title: string; start: string; end: string; points: Array<[string, number]> };

const HEATMAP_COLUMNS = 53;
const HEATMAP_ROWS = 7;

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

function chartOption(spec: UsageChartSpec, host: HTMLElement) {
  const dark = document.documentElement.dataset.theme === "dark";
  const text = dark ? "rgba(255,255,255,0.72)" : "rgba(17,24,39,0.62)";
  const line = dark ? "#7dd3fc" : "#111827";
  const split = dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";
  if (spec.kind === "heatmap") return heatmapOption(spec, text, host);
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
  return {
    animation: false,
    backgroundColor: "transparent",
    tooltip: {
      confine: true,
      formatter: (item: { value?: [string, number] }) => {
        const value = item.value;
        if (!value) return "";
        return `${value[0]}<br/>${formatExact(value[1])} Tokens`;
      }
    },
    calendar: {
      range: [spec.start, spec.end],
      cellSize: [cell, cell],
      top: 28,
      left: 36,
      splitLine: { show: false },
      itemStyle: { color: "transparent", borderWidth: 0 },
      yearLabel: { show: false },
      dayLabel: { color: text, fontSize: 11, firstDay: 0, nameMap: ["日", "一", "二", "三", "四", "五", "六"] },
      monthLabel: { color: text, fontSize: 11, nameMap: "ZH" }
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
