// Shared date-formatting helpers for usage/spend-cap tracking. Both the writer
// (usage.ts) and reader (readerUsage.ts) spend-cap logic depend on this exact
// first-of-month string convention, so it lives in one place to avoid drift.
export function currentMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
