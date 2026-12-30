/** Trusted order snapshot plus committed return count and newly verified physical receipt.
 * The caller must lock the order/line, authorize and dedupe the receipt, and atomically
 * persist the return, stock restock and financial adjustment. Amounts are centimes.
 */
export type ReturnPricingLineInput = Readonly<{
  lineId: string;
  netLineMinor: number;
  orderedQuantity: number;
  previouslyReturnedQuantity: number;
  newlyReceivedQuantity: number;
}>;

export type ReturnPricingInput = Readonly<{ lines: readonly ReturnPricingLineInput[] }>;

export type ReturnPricingResult =
  | { valid: true; lines: readonly Readonly<{ lineId: string; newlyReceivedQuantity: number; reversalMinor: number }>[]; totalReversalMinor: number }
  | { valid: false; reason: "INVALID_INPUT" | "DUPLICATE_LINE" | "OVER_RETURN" };
