import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pricesPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "model-prices.json");
const modelPrices = JSON.parse(fs.readFileSync(pricesPath, "utf8"));

export async function loadModelPricing() {
  return modelPrices;
}
