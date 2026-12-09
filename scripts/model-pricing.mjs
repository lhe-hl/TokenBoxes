import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function priceNumber(value) {
  const parsed = Number(String(value ?? "").trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export async function loadModelPricing(home = os.homedir()) {
  const file = path.join(home, ".cc-switch", "cc-switch.db");
  if (!fs.existsSync(file)) return {};
  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db
      .prepare(
        `SELECT model_id, input_cost_per_million, output_cost_per_million,
                cache_read_cost_per_million, cache_creation_cost_per_million
         FROM model_pricing`
      )
      .all();
    const pricing = {};
    for (const row of rows) {
      const id = String(row.model_id || "").trim().toLowerCase();
      if (!id) continue;
      pricing[id] = {
        inputPerMillion: priceNumber(row.input_cost_per_million),
        outputPerMillion: priceNumber(row.output_cost_per_million),
        cacheReadPerMillion: priceNumber(row.cache_read_cost_per_million),
        cacheWritePerMillion: priceNumber(row.cache_creation_cost_per_million)
      };
    }
    return pricing;
  } catch {
    return {};
  } finally {
    db?.close();
  }
}
