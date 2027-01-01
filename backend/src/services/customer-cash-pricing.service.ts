/** Customer cash increment: 10 DZD = 1,000 centimes. Never round down,
 * and never apply this policy to historical ledger amounts or carrier costs. */
export const CUSTOMER_CASH_INCREMENT_MINOR = 1000n;

export const ceilCustomerPriceMinor = (value: unknown): number | null => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  const rounded = (BigInt(value) + CUSTOMER_CASH_INCREMENT_MINOR - 1n) / CUSTOMER_CASH_INCREMENT_MINOR * CUSTOMER_CASH_INCREMENT_MINOR;
  return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : null;
};
