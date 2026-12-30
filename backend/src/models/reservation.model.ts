export type ReservationLocationStock = {
  location_id: string;
  location_kind: "warehouse" | "retail";
  quantity_on_hand: string;
  active_reserved_quantity: string;
};

export type ReservationLineRequest = {
  line_id: string;
  source_product_id: string;
  quantity: string;
  locations: readonly ReservationLocationStock[];
};

export type StockAllocation = {
  line_id: string;
  source_product_id: string;
  location_id: string;
  location_kind: "warehouse" | "retail";
  quantity: string;
};

export type ReservationPlanResult =
  | { status: "planned"; allocations: StockAllocation[] }
  | { status: "insufficient_stock"; line_id: string; source_product_id: string; uncovered_quantity: string }
  | { status: "invalid_input" };
