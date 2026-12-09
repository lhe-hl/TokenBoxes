interface WidgetBridge {
  minimize: () => void;
  close: () => void;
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
