import type { ProductUsage } from "./tokens";

/** Step 1 fixture. Numbers are chosen so the hit rates on the card are exact. */
export const sampleProducts: ProductUsage[] = [
  {
    id: "claude",
    name: "Claude Code",
    status: "ready",
    models: [
      {
        id: "claude-sonnet-4-6",
        counts: { freshInput: 200_000, cacheRead: 560_000, cacheWrite: 30_000, output: 110_000 }
      },
      {
        id: "claude-haiku-4-5",
        counts: { freshInput: 120_000, cacheRead: 90_000, cacheWrite: 15_000, output: 75_000 }
      }
    ]
  },
  {
    id: "codex",
    name: "Codex",
    status: "ready",
    models: [
      {
        id: "gpt-5.4",
        counts: { freshInput: 180_000, cacheRead: 157_440, cacheWrite: 46_560, output: 96_000 }
      },
      {
        id: "gpt-5.4-mini",
        counts: { freshInput: 120_000, cacheRead: 104_960, cacheWrite: 31_040, output: 64_000 }
      }
    ]
  },
  {
    id: "antigravity",
    name: "Antigravity",
    status: "missing",
    models: []
  },
  {
    id: "zcode",
    name: "Zcode",
    status: "ready",
    models: [
      {
        id: "glm-4.6",
        counts: { freshInput: 70_000, cacheRead: 17_280, cacheWrite: 8_720, output: 24_000 }
      }
    ]
  }
];
