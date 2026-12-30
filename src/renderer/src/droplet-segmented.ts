export interface DropletTabOption<T extends string> {
  id: T;
  label: string;
  html?: string;
  tooltip?: string;
}

export interface DropletSegmentedControl<T extends string> {
  el: HTMLElement;
  setActive: (id: T, animate?: boolean) => void;
  updateTabs: (tabs: ReadonlyArray<DropletTabOption<T>>, ariaLabel?: string) => void;
  snap: () => void;
}

const DROPLET_SPRING = { k: 340, c: 16 };

/**
 * Water Droplet Surface Tension Segmented Control (App Craft Pro Rule 5),
 * matching the TokenBoxes website spring physics and volume-preserving stretch.
 */
export function createWaterDropletSegmented<T extends string>(options: {
  ariaLabel: string;
  tabs: ReadonlyArray<DropletTabOption<T>>;
  initialId: T;
  reducedMotionQuery: MediaQueryList;
  onChange: (id: T) => void;
  rootClass?: string;
  thumbClass?: string;
  itemClass?: string;
  activeClass?: string;
  emitOnSame?: boolean;
}): DropletSegmentedControl<T> {
  const rootClass = options.rootClass ?? "droplet-segmented";
  const thumbClass = options.thumbClass ?? "water-thumb";
  const itemClass = options.itemClass ?? "seg-pill";
  const activeClass = options.activeClass ?? "is-active";

  const rootEl = document.createElement("div");
  rootEl.className = rootClass;
  rootEl.setAttribute("role", "tablist");
  rootEl.setAttribute("aria-label", options.ariaLabel);

  const thumbEl = document.createElement("span");
  thumbEl.className = thumbClass;
  thumbEl.setAttribute("aria-hidden", "true");
  rootEl.append(thumbEl);

  const buttonMap = new Map<T, HTMLButtonElement>();
  let activeId: T = options.initialId;

  let x = 0;
  let w = 0;
  let v = 0;
  let targetX = 0;
  let targetW = 0;
  let raf = 0;
  let lastTs = 0;
  let initialized = false;

  const measureTab = (tabEl: HTMLButtonElement) => ({
    left: tabEl.offsetLeft,
    width: tabEl.offsetWidth
  });

  const snapToButton = (tabEl: HTMLButtonElement) => {
    const m = measureTab(tabEl);
    if (m.width <= 0) return;
    initialized = true;
    x = targetX = m.left;
    w = targetW = m.width;
    v = 0;
    thumbEl.style.width = `${w}px`;
    thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(1)`;
  };

  const step = (now: number) => {
    if (!rootEl.isConnected) {
      raf = 0;
      return;
    }
    const dt = Math.min(0.032, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    const f = -DROPLET_SPRING.k * (x - targetX) - DROPLET_SPRING.c * v;
    v += f * dt;
    x += v * dt;
    w += (targetW - w) * Math.min(1, dt * 16);

    // Volume-preserving droplet stretch & squash along velocity
    const stretch = 1 + Math.min(0.26, Math.abs(v) * 0.00042);
    const squash = 1 / Math.sqrt(stretch);
    thumbEl.style.width = `${w.toFixed(2)}px`;
    thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scaleX(${stretch.toFixed(3)}) scaleY(${squash.toFixed(3)})`;

    if (Math.abs(x - targetX) < 0.25 && Math.abs(v) < 1.2 && Math.abs(w - targetW) < 0.4) {
      x = targetX;
      w = targetW;
      v = 0;
      raf = 0;
      thumbEl.style.width = `${w}px`;
      thumbEl.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(1)`;
      return;
    }

    raf = window.requestAnimationFrame(step);
  };

  const selectTab = (id: T, animate: boolean, emit: boolean) => {
    const tabEl = buttonMap.get(id);
    if (!tabEl) return;
    const changed = id !== activeId;
    activeId = id;

    for (const [tabId, btn] of buttonMap.entries()) {
      const isActive = tabId === id;
      btn.classList.toggle(activeClass, isActive);
      btn.setAttribute("aria-selected", String(isActive));
    }

    const m = measureTab(tabEl);
    if (m.width > 0) {
      targetX = m.left;
      targetW = m.width;

      if (!animate || !initialized || options.reducedMotionQuery.matches) {
        window.cancelAnimationFrame(raf);
        raf = 0;
        snapToButton(tabEl);
      } else if (!raf) {
        lastTs = performance.now();
        raf = window.requestAnimationFrame(step);
      }
    }

    if (emit && (changed || options.emitOnSame)) {
      options.onChange(id);
    }
  };

  for (const item of options.tabs) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    const isActive = item.id === options.initialId;
    btn.className = isActive ? `${itemClass} ${activeClass}` : itemClass;
    btn.setAttribute("aria-selected", String(isActive));
    if (item.tooltip) {
      btn.setAttribute("aria-label", item.tooltip);
      btn.dataset.tooltip = item.tooltip;
    }
    if (item.html !== undefined) {
      btn.innerHTML = item.html;
    } else {
      btn.textContent = item.label;
    }
    btn.addEventListener("click", () => selectTab(item.id, true, true));
    buttonMap.set(item.id, btn);
    rootEl.append(btn);
  }

  if ("ResizeObserver" in window) {
    const observer = new ResizeObserver(() => {
      const activeBtn = buttonMap.get(activeId);
      if (activeBtn && !raf) snapToButton(activeBtn);
    });
    observer.observe(rootEl);
  }

  return {
    el: rootEl,
    setActive(id: T, animate = true) {
      selectTab(id, animate, false);
    },
    updateTabs(nextTabs: ReadonlyArray<DropletTabOption<T>>, ariaLabel?: string) {
      if (ariaLabel) {
        rootEl.setAttribute("aria-label", ariaLabel);
      }
      for (const item of nextTabs) {
        const btn = buttonMap.get(item.id);
        if (!btn) continue;
        if (item.tooltip) {
          btn.setAttribute("aria-label", item.tooltip);
          btn.dataset.tooltip = item.tooltip;
        } else {
          btn.removeAttribute("aria-label");
          delete btn.dataset.tooltip;
        }
        if (item.html !== undefined) {
          btn.innerHTML = item.html;
        } else {
          btn.textContent = item.label;
        }
      }
      window.cancelAnimationFrame(raf);
      raf = 0;
      const activeBtn = buttonMap.get(activeId);
      if (activeBtn) snapToButton(activeBtn);
    },
    snap() {
      const activeBtn = buttonMap.get(activeId);
      if (activeBtn && !raf) snapToButton(activeBtn);
    }
  };
}
