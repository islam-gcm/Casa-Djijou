import type {
  ReservationLineRequest,
  ReservationPlanResult,
  ReservationLocationStock,
  StockAllocation,
} from "../models/reservation.model.js";

const quantityScale = 3;
const quantityFactor = 10n ** BigInt(quantityScale);
const decimalPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/;

/**
 * Calculates an all-or-nothing warehouse-first plan using exact thousandths.
 * This is a pure planner: it does not reserve or mutate Trackiha stock.
 */
export const planStockReservation = (lines: readonly ReservationLineRequest[]): ReservationPlanResult => {
  if (lines.length === 0) return { status: "invalid_input" };
  if (new Set(lines.map((line) => line.line_id)).size !== lines.length) return { status: "invalid_input" };

  const normalized = lines.map((line) => normalizeLine(line));
  if (normalized.some((line) => line === null)) return { status: "invalid_input" };

  // Validate the whole snapshot before allocating. Otherwise an early success
  // or shortage could hide contradictory data in a later line/location.
  const snapshots = new Map<string, Map<string, { onHand: bigint; reserved: bigint; kind: ReservationLocationStock["location_kind"] }>>();
  for (const line of normalized) {
    if (!line) return { status: "invalid_input" };
    let byLocation = snapshots.get(line.source_product_id);
    if (!byLocation) {
      byLocation = new Map();
      snapshots.set(line.source_product_id, byLocation);
    }
    for (const location of line.locations) {
      const onHand = parseQuantity(location.quantity_on_hand);
      const reserved = parseQuantity(location.active_reserved_quantity);
      if (onHand === null || reserved === null) return { status: "invalid_input" };
      const previous = byLocation.get(location.location_id);
      if (previous && (previous.onHand !== onHand || previous.reserved !== reserved || previous.kind !== location.location_kind)) {
        return { status: "invalid_input" };
      }
      byLocation.set(location.location_id, { onHand, reserved, kind: location.location_kind });
    }
  }

  const remainingByProduct = new Map<string, Map<string, bigint>>();
  const allocations: StockAllocation[] = [];

  for (const line of normalized) {
    if (!line) return { status: "invalid_input" };
    const locations = [...line.locations].sort((left, right) => {
      const priority = (left.location_kind === "warehouse" ? 0 : 1) - (right.location_kind === "warehouse" ? 0 : 1);
      return priority || left.location_id.localeCompare(right.location_id);
    });
    let unallocated = line.quantity;
    const lineAllocations: StockAllocation[] = [];

    for (const location of locations) {
      let balances = remainingByProduct.get(line.source_product_id);
      if (!balances) {
        balances = new Map();
        remainingByProduct.set(line.source_product_id, balances);
      }
      const remaining = balances.get(location.location_id) ?? location.available;
      const quantity = remaining < unallocated ? remaining : unallocated;
      if (quantity > 0n) {
        lineAllocations.push({
          line_id: line.line_id,
          source_product_id: line.source_product_id,
          location_id: location.location_id,
          location_kind: location.location_kind,
          quantity: formatQuantity(quantity),
        });
        balances.set(location.location_id, remaining - quantity);
        unallocated -= quantity;
      }
      if (unallocated === 0n) break;
    }

    if (unallocated > 0n) {
      return {
        status: "insufficient_stock",
        line_id: line.line_id,
        source_product_id: line.source_product_id,
        uncovered_quantity: formatQuantity(unallocated),
      };
    }
    allocations.push(...lineAllocations);
  }

  return { status: "planned", allocations };
};

type NormalizedLine = {
  line_id: string;
  source_product_id: string;
  quantity: bigint;
  locations: Array<ReservationLocationStock & { available: bigint }>;
};

const normalizeLine = (line: ReservationLineRequest): NormalizedLine | null => {
  if (!line.line_id.trim() || !line.source_product_id.trim() || !Array.isArray(line.locations)) return null;
  const quantity = parseQuantity(line.quantity);
  if (quantity === null || quantity === 0n) return null;
  const ids = new Set<string>();
  const locations: NormalizedLine["locations"] = [];

  for (const location of line.locations) {
    if (!location.location_id.trim() || ids.has(location.location_id)) return null;
    if (location.location_kind !== "warehouse" && location.location_kind !== "retail") return null;
    const onHand = parseQuantity(location.quantity_on_hand);
    const reserved = parseQuantity(location.active_reserved_quantity);
    if (onHand === null || reserved === null || reserved > onHand) return null;
    ids.add(location.location_id);
    locations.push({ ...location, available: onHand - reserved });
  }

  return { line_id: line.line_id, source_product_id: line.source_product_id, quantity, locations };
};

const parseQuantity = (value: string): bigint | null => {
  if (!decimalPattern.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole ?? "0") * quantityFactor + BigInt(fraction.padEnd(quantityScale, "0"));
};

const formatQuantity = (value: bigint): string => {
  const whole = value / quantityFactor;
  const fraction = (value % quantityFactor).toString().padStart(quantityScale, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
};
