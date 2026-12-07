export function formatPriceRange(
  lowAmount: number | null | undefined,
  highAmount: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (typeof lowAmount !== "number" || typeof highAmount !== "number" || !currency) {
    return null;
  }
  const low = lowAmount.toLocaleString("en-PK");
  const high = highAmount.toLocaleString("en-PK");
  return lowAmount === highAmount
    ? `${currency} ${low}`
    : `${currency} ${low} – ${high}`;
}
