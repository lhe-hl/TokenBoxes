type ThemeMode = "light" | "dark";

interface WidgetBridge {
  minimize: () => void;
  close: () => void;
  setTheme?: (theme: ThemeMode) => void;
  getWeek?: () => Promise<import("./tokens").UsageReport>;
  getQuota?: (
    options?: import("./quota").QuotaQueryOptions
  ) => Promise<import("./quota").SourceQuota | import("./quota").QuotaBatchResponse | null>;
}

interface Window {
  widget: WidgetBridge;
}

declare module "*.svg" {
  const src: string;
  export default src;
}

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "echarts/dist/echarts.esm.min.js" {
  import * as echarts from "echarts";
  export = echarts;
}
