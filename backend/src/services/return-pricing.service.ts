import type { ReturnPricingInput, ReturnPricingResult } from "../models/return-pricing.model.js";

const safeNonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const safePositive = (value: unknown): value is number => safeNonnegative(value) && value > 0;

/** Plans merchandise reversal for newly physically received units; does not write stock or financial records. */
export const planReturnReversal = (input: ReturnPricingInput): ReturnPricingResult => {
  if (!input || !Array.isArray(input.lines) || input.lines.length === 0) return { valid: false, reason: "INVALID_INPUT" };
  const seen = new Set<string>();
  const result: { lineId: string; newlyReceivedQuantity: number; reversalMinor: number }[] = [];
  let total = 0n;
  for (const line of input.lines) {
    if (!line || typeof line.lineId !== "string" || line.lineId.trim().length === 0 ||
        !safeNonnegative(line.netLineMinor) || !safePositive(line.orderedQuantity) ||
        !safeNonnegative(line.previouslyReturnedQuantity) || !safePositive(line.newlyReceivedQuantity)) {
      return { valid: false, reason: "INVALID_INPUT" };
    }
    if (seen.has(line.lineId)) return { valid: false, reason: "DUPLICATE_LINE" };
    seen.add(line.lineId);
    const previous = BigInt(line.previouslyReturnedQuantity);
    const newlyReceived = BigInt(line.newlyReceivedQuantity);
    const ordered = BigInt(line.orderedQuantity);
    const cumulative = previous + newlyReceived;
    if (cumulative > ordered) return { valid: false, reason: "OVER_RETURN" };

    const net = BigInt(line.netLineMinor);
    // Half-up cumulative proportional allocation; differencing adjacent cumulative
    // amounts makes all partial returns reconcile exactly to the snapshotted net.
    const previousReversal = (net * previous * 2n + ordered) / (ordered * 2n);
    const cumulativeReversal = (net * cumulative * 2n + ordered) / (ordered * 2n);
    const reversal = cumulativeReversal - previousReversal;
    total += reversal;
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) return { valid: false, reason: "INVALID_INPUT" };
    result.push({ lineId: line.lineId, newlyReceivedQuantity: line.newlyReceivedQuantity, reversalMinor: Number(reversal) });
  }
  return { valid: true, lines: Object.freeze(result.map((line) => Object.freeze(line))), totalReversalMinor: Number(total) };
};
