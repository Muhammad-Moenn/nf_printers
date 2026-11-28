export type PricingTotalComponent = {
  amount: number | null;
  lowAmount: number | null;
  highAmount: number | null;
};

export type PricingTotals = {
  hasUnpriced: boolean;
  amount: number | null;
  lowAmount: number | null;
  highAmount: number | null;
  currency: string | null;
  uncertaintyPercent: number | null;
};

function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function summarizePricingTotals(input: {
  components: PricingTotalComponent[];
  currencies: Iterable<string>;
}): PricingTotals {
  const currencies = new Set(input.currencies);
  const hasUnpriced = input.components.some((component) => component.amount === null);
  const amount = !hasUnpriced && currencies.size === 1
    ? roundCurrency(input.components.reduce((sum, component) => sum + (component.amount ?? 0), 0))
    : null;
  const currency = amount !== null && currencies.size === 1 ? [...currencies][0] : null;
  const lowAmount = amount === null
    ? null
    : roundCurrency(input.components.reduce((sum, component) => sum + (component.lowAmount ?? 0), 0));
  const highAmount = amount === null
    ? null
    : roundCurrency(input.components.reduce((sum, component) => sum + (component.highAmount ?? 0), 0));
  const uncertaintyPercent = amount !== null && amount !== 0 && lowAmount !== null && highAmount !== null
    ? Math.round((((highAmount - lowAmount) / 2 / amount) + Number.EPSILON) * 1_000_000) / 1_000_000
    : null;

  return { hasUnpriced, amount, lowAmount, highAmount, currency, uncertaintyPercent };
}
