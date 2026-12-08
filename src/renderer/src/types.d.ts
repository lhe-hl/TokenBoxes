interface WidgetBridge {
  close: () => void;
}

interface Window {
  widget: WidgetBridge;
}
