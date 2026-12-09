import {
  addCounts,
  formatHitRate,
  formatTokens,
  hitRate,
  productCounts,
  sumModels,
  totalTokens,
  type ModelUsage,
  type ProductUsage,
  type TokenCounts,
  type UsageReport
} from "./tokens";

const app = document.querySelector("#app");
if (!app) throw new Error("Missing #app");

const REFRESH_SECONDS = [5, 10, 30, 60];

const openIds = new Set<string>();
let report: UsageReport | null = null;
let selectedDay = defaultDay();
let refreshSeconds = 30;
let refreshTimer = 0;
let loading = false;
let refreshQueued = false;

const card = document.createElement("section");
card.className = "card";
app.append(card);
renderLoading();
void loadReport();
scheduleRefresh();

async function loadReport(): Promise<void> {
  if (loading) {
    refreshQueued = true;
    return;
  }
  loading = true;
  try {
    const response = await fetch("/api/week");
    if (!response.ok) throw new Error(String(response.status));
    report = await response.json() as UsageReport;
    render();
  } catch {
    if (!report) card.replaceChildren(renderHeader(), message("用量读取失败"));
  } finally {
    loading = false;
    if (refreshQueued) {
      refreshQueued = false;
      void loadReport();
    }
  }
}

function scheduleRefresh(): void {
  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    void loadReport();
  }, refreshSeconds * 1000);
}

function refreshNow(): void {
  void loadReport();
  scheduleRefresh();
}

function render(): void {
  if (!report) return;
  card.replaceChildren(renderHeader(), renderSection("week", weekProducts()), renderSection("day", dayProducts()));
}

function renderLoading(): void {
  card.replaceChildren(renderHeader(), message("正在读取本机记录"));
}

function renderHeader(): HTMLElement {
  const header = document.createElement("header");
  header.className = "header";
  const title = document.createElement("h1");
  title.textContent = "TokenBoxes";
  const refreshSelect = document.createElement("select");
  refreshSelect.className = "day-select";
  refreshSelect.setAttribute("aria-label", "刷新间隔");
  for (const seconds of REFRESH_SECONDS) {
    const option = document.createElement("option");
    option.value = String(seconds);
    option.textContent = `${seconds}s`;
    option.selected = seconds === refreshSeconds;
    refreshSelect.append(option);
  }
  refreshSelect.addEventListener("change", () => {
    refreshSeconds = Number(refreshSelect.value);
    scheduleRefresh();
  });
  const refresh = document.createElement("button");
  refresh.className = "refresh";
  refresh.type = "button";
  refresh.textContent = "刷新";
  refresh.addEventListener("click", refreshNow);
  const actions = document.createElement("div");
  actions.className = "header-actions";
  actions.append(refreshSelect, refresh);
  const select = document.createElement("select");
  select.className = "day-select";
  select.setAttribute("aria-label", "选择日期");
  for (const day of rangeDays()) {
    const option = document.createElement("option");
    option.value = day;
    option.textContent = labelDay(day);
    option.selected = day === selectedDay;
    select.append(option);
  }
  select.addEventListener("change", () => {
    selectedDay = select.value;
    render();
  });
  const close = document.createElement("button");
  close.className = "close";
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭");
  close.addEventListener("click", () => window.widget?.close());
  header.append(title, actions, select, close);
  return header;
}

function renderSection(key: string, products: ProductUsage[]): HTMLElement {
  const section = document.createElement("section");
  const heading = document.createElement("h2");
  heading.textContent = key === "day" ? `${labelDay(selectedDay)} 当天消耗` : "总消耗";
  section.append(heading, renderGrand(products));
  const list = document.createElement("ul");
  list.className = "products";
  for (const product of products) list.append(renderProduct(key, product));
  section.append(list);
  return section;
}

function renderGrand(products: ProductUsage[]): HTMLElement {
  const ready = products.filter((product) => product.status === "ready");
  const counts = ready.map(productCounts).reduce(addCounts, { freshInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
  const row = document.createElement("p");
  row.className = "grand";
  row.textContent = `${formatTokens(totalTokens(counts))} token，命中 ${formatHitRate(hitRate(counts))}`;
  return row;
}

function renderProduct(section: string, product: ProductUsage): HTMLElement {
  const item = document.createElement("li");
  item.className = "product";
  const counts = product.status === "ready" ? productCounts(product) : null;
  const expandable = product.status === "ready" && product.models.length > 0;
  const openKey = `${section}:${product.id}`;
  const open = expandable && openIds.has(openKey);
  if (open) item.classList.add("is-open");
  const row = document.createElement("button");
  row.className = "product-row";
  row.type = "button";
  row.disabled = !expandable;
  if (expandable) {
    row.setAttribute("aria-expanded", String(open));
    row.addEventListener("click", () => {
      if (openIds.has(openKey)) openIds.delete(openKey);
      else openIds.add(openKey);
      render();
    });
  }
  row.append(
    labeled("name", product.name),
    counts ? labeled("tokens", `${formatTokens(totalTokens(counts))} token`) : labeled("tokens", ""),
    counts ? labeled("hit", `命中 ${formatHitRate(hitRate(counts))}`) : labeled("missing", product.status === "error" ? "读取失败" : "未检测到")
  );
  item.append(row);
  if (open && counts) {
    item.append(renderColumns(counts));
    const models = document.createElement("div");
    models.className = "models";
    for (const model of product.models) models.append(renderModel(model));
    item.append(models);
  }
  return item;
}

function renderModel(model: ModelUsage): HTMLElement {
  const row = document.createElement("div");
  row.className = "model-row";
  row.append(
    labeled("name", model.id),
    labeled("tokens", `${formatTokens(totalTokens(model.counts))} token`),
    labeled("hit", `命中 ${formatHitRate(hitRate(model.counts))}`)
  );
  return row;
}

function renderColumns(counts: TokenCounts): HTMLElement {
  const columns = document.createElement("div");
  columns.className = "columns";
  for (const [label, value] of [
    ["新输入", counts.freshInput],
    ["缓存命中", counts.cacheRead],
    ["缓存写入", counts.cacheWrite],
    ["输出", counts.output]
  ] as const) {
    const cell = document.createElement("span");
    const caption = document.createElement("em");
    caption.textContent = label;
    const amount = document.createElement("strong");
    amount.textContent = formatTokens(value);
    cell.append(caption, amount);
    columns.append(cell);
  }
  return columns;
}

function weekProducts(): ProductUsage[] {
  return (report?.products ?? []).map((product) => ({
    id: product.id,
    name: product.name,
    status: product.status,
    models: sumModels(rangeDays().map((day) => product.days[day] ?? []))
  }));
}

function dayProducts(): ProductUsage[] {
  return (report?.products ?? []).map((product) => ({
    id: product.id,
    name: product.name,
    status: product.status,
    models: product.days[selectedDay] ?? []
  }));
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

function defaultDay(): string {
  return localDay(new Date());
}

function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function labelDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${Number(month)}/${Number(date)}`;
}

function labeled(className: string, text: string): HTMLElement {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function message(text: string): HTMLElement {
  const note = document.createElement("p");
  note.className = "sample-note";
  note.textContent = text;
  return note;
}
