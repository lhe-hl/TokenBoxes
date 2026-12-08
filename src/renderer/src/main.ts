import { sampleProducts } from "./sample";
import {
  formatHitRate,
  formatTokens,
  hitRate,
  productCounts,
  totalTokens,
  type ModelUsage,
  type ProductUsage,
  type TokenCounts
} from "./tokens";

const app = document.querySelector("#app");
if (!app) throw new Error("Missing #app");

const openProductIds = new Set<string>();

const card = document.createElement("section");
card.className = "card";
card.append(renderHeader(), renderNote(), renderProducts());
app.append(card);

function renderHeader(): HTMLElement {
  const header = document.createElement("header");
  header.className = "header";

  const title = document.createElement("h1");
  title.textContent = "TokenBoxes";

  const day = document.createElement("p");
  day.className = "day";
  day.textContent = "今天";

  const close = document.createElement("button");
  close.className = "close";
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭");
  close.addEventListener("click", () => window.widget.close());

  header.append(title, day, close);
  return header;
}

function renderNote(): HTMLElement {
  const note = document.createElement("p");
  note.className = "sample-note";
  note.textContent = "样例数据";
  return note;
}

function renderProducts(): HTMLElement {
  const list = document.createElement("ul");
  list.className = "products";
  for (const product of sampleProducts) list.append(renderProduct(product));
  return list;
}

function renderProduct(product: ProductUsage): HTMLElement {
  const item = document.createElement("li");
  item.className = "product";

  const counts = product.status === "ready" ? productCounts(product) : null;
  const expandable = product.status === "ready" && product.models.length > 0;
  const open = expandable && openProductIds.has(product.id);
  if (open) item.classList.add("is-open");

  const row = document.createElement("button");
  row.className = "product-row";
  row.type = "button";
  row.disabled = !expandable;
  if (expandable) {
    row.setAttribute("aria-expanded", String(open));
    row.addEventListener("click", () => {
      if (openProductIds.has(product.id)) openProductIds.delete(product.id);
      else openProductIds.add(product.id);
      replaceProducts();
    });
  }

  row.append(
    labeled("name", product.name),
    counts ? labeled("tokens", `${formatTokens(totalTokens(counts))} token`) : labeled("tokens", ""),
    counts ? labeled("hit", `命中 ${formatHitRate(hitRate(counts))}`) : labeled("missing", "未检测到")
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

function labeled(className: string, text: string): HTMLElement {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function replaceProducts(): void {
  const current = card.querySelector(".products");
  current?.replaceWith(renderProducts());
}
