const PRICE_SUFFIXES = [
  "-thinking",
  "-tiered",
  "-fast",
  "-extra-high",
  "-reasoning",
  "-low",
  "-medium",
  "-high",
  "-xhigh",
  "-max",
  "-minimal",
  "-none"
];

const PAREN_EFFORT_WORD =
  "(?:thinking|reasoning|tiered|fast|extra[\\s-]?high|xhigh|high|medium|low|max|minimal|none)";
const PAREN_EFFORT_RE = new RegExp(
  `\\s*\\(\\s*${PAREN_EFFORT_WORD}(?:\\s+${PAREN_EFFORT_WORD})*\\s*\\)\\s*$`,
  "iu"
);
const DATE_SUFFIX_RE = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/u;
const FREE_MODEL_RE = /(?:^|[-_.\s(])free(?:$|[-_.\s)])/iu;
const ORCHESTRATOR_PREFIX = "gemini-pro-orchestrator";
const ORCHESTRATOR_BASE_MODEL = "gemini-4-neon";
const ORCHESTRATOR_SCALE = 0.75;

const ZERO_PRICE = Object.freeze({
  inputPerMillion: 0,
  outputPerMillion: 0,
  cacheReadPerMillion: 0,
  cacheWritePerMillion: 0
});

function roundPrice(value) {
  return Math.round(value * 1e8) / 1e8;
}

/** Normalize raw model identifiers, stripping provider prefixes, parenthesized effort labels, and date tags. */
export function normalizeModelId(modelId) {
  const afterSlash = modelId.slice(modelId.lastIndexOf("/") + 1);
  const beforeColon = afterSlash.split(":")[0] ?? "";
  let normalized = beforeColon.trim().replaceAll("@", "-").toLowerCase();
  if (normalized.endsWith("[1m]")) {
    normalized = normalized.slice(0, -"[1m]".length).trim();
  }
  while (PAREN_EFFORT_RE.test(normalized)) {
    normalized = normalized.replace(PAREN_EFFORT_RE, "").trim();
  }
  normalized = normalized.replace(/\s+/gu, "-");
  return normalized.replace(DATE_SUFFIX_RE, "");
}

const EFFORT_SUFFIXES = [
  "-extra-high",
  "-thinking",
  "-tiered",
  "-xhigh",
  "-minimal",
  "-medium",
  "-high",
  "-low",
  "-none"
];

const MODEL_ALIASES = Object.freeze({
  "gemini-4-helium": "gemini-helium"
});

function applyModelAlias(id) {
  return MODEL_ALIASES[id] ?? id;
}

function matchPriceKey(id, pricing) {
  if (!pricing || !id) return null;
  const aliased = applyModelAlias(id);
  if (pricing[aliased]) return aliased;
  const dashed = applyModelAlias(aliased.replaceAll(".", "-"));
  if (pricing[dashed]) return dashed;
  return null;
}

function samePrice(left, right) {
  return (
    left.inputPerMillion === right.inputPerMillion &&
    left.outputPerMillion === right.outputPerMillion &&
    left.cacheReadPerMillion === right.cacheReadPerMillion &&
    left.cacheWritePerMillion === right.cacheWritePerMillion
  );
}

/** Resolve a raw model id to a canonical key for usage aggregation, collapsing effort variants when pricing matches. */
export function canonicalModelId(modelId, pricing) {
  const normalized = normalizeModelId(modelId);
  if (!normalized) return modelId.trim() || "unknown";

  let matchedKey = matchPriceKey(normalized, pricing);
  if (matchedKey === null && pricing) {
    let current = normalized;
    for (let index = 0; index < 4; index += 1) {
      const suffix = PRICE_SUFFIXES.find((item) => current.endsWith(item));
      if (!suffix) break;
      current = current.slice(0, -suffix.length).replace(DATE_SUFFIX_RE, "");
      const found = matchPriceKey(current, pricing);
      if (found !== null) {
        matchedKey = found;
        break;
      }
    }
  }

  if (matchedKey !== null && pricing) {
    let canonical = matchedKey;
    for (let index = 0; index < 4; index += 1) {
      const suffix = EFFORT_SUFFIXES.find((item) => canonical.endsWith(item));
      if (!suffix) break;
      const stripped = canonical.slice(0, -suffix.length).replace(DATE_SUFFIX_RE, "");
      const baseKey = matchPriceKey(stripped, pricing);
      if (baseKey && samePrice(pricing[canonical], pricing[baseKey])) {
        canonical = baseKey;
      } else {
        break;
      }
    }
    return canonical;
  }

  let fallback = normalized;
  for (let index = 0; index < 4; index += 1) {
    const suffix = EFFORT_SUFFIXES.find((item) => fallback.endsWith(item));
    if (!suffix) break;
    const stripped = fallback.slice(0, -suffix.length).replace(DATE_SUFFIX_RE, "");
    if (!stripped) break;
    fallback = stripped;
  }
  return applyModelAlias(fallback);
}

/** Look up per-million pricing for a model id, handling effort suffixes, orchestrator scaling, and free models. */
export function findModelPrice(modelId, pricing) {
  if (!pricing) return null;
  const normalized = normalizeModelId(modelId);
  const initialKey = matchPriceKey(normalized, pricing);
  if (initialKey !== null) return pricing[initialKey];
  let current = normalized;
  for (let index = 0; index < 4; index += 1) {
    const suffix = PRICE_SUFFIXES.find((item) => current.endsWith(item));
    if (!suffix) break;
    current = current.slice(0, -suffix.length).replace(DATE_SUFFIX_RE, "");
    const foundKey = matchPriceKey(current, pricing);
    if (foundKey !== null) return pricing[foundKey];
  }
  if (
    normalized === ORCHESTRATOR_PREFIX ||
    normalized.startsWith(`${ORCHESTRATOR_PREFIX}-`)
  ) {
    const neon = pricing[ORCHESTRATOR_BASE_MODEL];
    if (neon) {
      return {
        inputPerMillion: roundPrice(neon.inputPerMillion * ORCHESTRATOR_SCALE),
        outputPerMillion: roundPrice(neon.outputPerMillion * ORCHESTRATOR_SCALE),
        cacheReadPerMillion: roundPrice(neon.cacheReadPerMillion * ORCHESTRATOR_SCALE),
        cacheWritePerMillion: roundPrice(neon.cacheWritePerMillion * ORCHESTRATOR_SCALE)
      };
    }
  }
  if (FREE_MODEL_RE.test(normalized)) {
    return ZERO_PRICE;
  }
  return null;
}

/** Compute total USD cost for token counts given per-million model pricing. */
export function modelCost(counts, price) {
  return (
    counts.freshInput * price.inputPerMillion +
    counts.output * price.outputPerMillion +
    counts.cacheRead * price.cacheReadPerMillion +
    counts.cacheWrite * price.cacheWritePerMillion
  ) / 1_000_000;
}
