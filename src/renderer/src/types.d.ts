type ThemeMode = "light" | "dark";

interface WidgetBridge {
  minimize: () => void;
  close: () => void;
  setTheme?: (theme: ThemeMode) => void;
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
