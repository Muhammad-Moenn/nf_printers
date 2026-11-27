export function strictNumeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !/^\s*\d+(?:\.\d+)?\s*$/.test(value)) return null;
  const numeric = Number(value.trim());
  return Number.isFinite(numeric) ? numeric : null;
}
