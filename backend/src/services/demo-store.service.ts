import type { DemoOrder, DemoOrderLine, DemoOrderStatus, DemoProduct, DemoStateSnapshot } from "../models/demo.model.js";
import { planStockReservation } from "./stock-reservation-planner.service.js";

const now = (): string => new Date().toISOString();
const createProducts = (): DemoProduct[] => [
  { id: "demo-sheet-set", name: "Parure de lit coton", category: "Linge de lit", description: "Cotton bedding sample.", price_dzd: 7800, active: true, stock: { warehouse: 8, retail: 3, held_warehouse: 0, held_retail: 0 } },
  { id: "demo-quilt", name: "Couette legere", category: "Couettes", description: "Quilt sample for order testing.", price_dzd: 12500, active: true, stock: { warehouse: 2, retail: 4, held_warehouse: 0, held_retail: 0 } },
  { id: "demo-towels", name: "Lot de serviettes", category: "Serviettes", description: "Lot test de serviettes de bain.", price_dzd: 3600, active: true, stock: { warehouse: 0, retail: 5, held_warehouse: 0, held_retail: 0 } },
  { id: "demo-bathrobe", name: "Sortie de bain", category: "Sorties de bain", description: "Bathrobe sample for cart testing.", price_dzd: 6400, active: true, stock: { warehouse: 3, retail: 0, held_warehouse: 0, held_retail: 0 } },
];

let products = createProducts();
let orders: DemoOrder[] = [];
let sequence = 1;

export const resetDemoStore = (): DemoStateSnapshot => {
  products = createProducts();
  orders = [];
  sequence = 1;
  return getDemoState();
};

export const getDemoState = (): DemoStateSnapshot => {
  const online = orders.filter((order) => order.status === "delivered").reduce((sum, order) => sum + order.merchandise_total_dzd, 0);
  return {
    mode: "local_demo",
    warning: "Fictitious local test data. No order, sale, or reservation is sent to Trackiha.",
    products: structuredClone(products),
    orders: structuredClone(orders),
    analytics: { retail_sales_dzd: 0, online_sales_dzd: online, combined_sales_dzd: online, delivered_orders: orders.filter((order) => order.status === "delivered").length },
    integrations: { trackiha: "not_connected", yalidine: "sample_quotes_only", email: "not_configured" },
  };
};

export const createDemoOrder = (input: {
  customer_name: string;
  phone: string;
  wilaya: string;
  commune: string;
  lines: Array<{ product_id: string; quantity: number }>;
}): DemoOrder | null => {
  if (!input.customer_name.trim() || !input.phone.trim() || !input.wilaya.trim() || !input.commune.trim() || input.lines.length === 0) return null;
  const quantities = new Map<string, number>();
  for (const requested of input.lines) {
    const product = products.find((item) => item.id === requested.product_id && item.active);
    if (!product || !Number.isSafeInteger(requested.quantity) || requested.quantity < 1) return null;
    const nextQuantity = (quantities.get(product.id) ?? 0) + requested.quantity;
    if (nextQuantity > 20) return null;
    quantities.set(product.id, nextQuantity);
  }
  const orderLines: DemoOrderLine[] = [...quantities].map(([productId, quantity]) => {
    const product = products.find((item) => item.id === productId)!;
    return { product_id: product.id, name: product.name, quantity, unit_price_dzd: product.price_dzd };
  });
  const merchandise = orderLines.reduce((sum, line) => sum + line.quantity * line.unit_price_dzd, 0);
  const order: DemoOrder = {
    id: `demo-order-${sequence}`,
    reference: `CD-DEMO-${String(sequence).padStart(4, "0")}`,
    customer_name: input.customer_name.trim(),
    phone: input.phone.trim(),
    wilaya: input.wilaya.trim(),
    commune: input.commune.trim(),
    lines: orderLines,
    merchandise_total_dzd: merchandise,
    delivery_fee_dzd: 500,
    total_dzd: merchandise + 500,
    status: "pending_confirmation",
    reservations: [],
    created_at: now(),
    demo_only: true,
  };
  sequence += 1;
  orders = [order, ...orders];
  return structuredClone(order);
};

export const updateDemoOrder = (orderId: string, action: "confirm" | "refuse" | "prepare" | "dispatch" | "deliver" | "cancel"): { order?: DemoOrder; error?: string } => {
  const order = orders.find((item) => item.id === orderId);
  if (!order) return { error: "ORDER_NOT_FOUND" };

  const statusByAction: Record<typeof action, DemoOrderStatus> = {
    confirm: "confirmed", refuse: "refused", prepare: "preparing", dispatch: "dispatched", deliver: "delivered", cancel: "canceled",
  };
  const allowed: Record<typeof action, DemoOrderStatus[]> = {
    confirm: ["pending_confirmation"], refuse: ["pending_confirmation"], prepare: ["confirmed"], dispatch: ["preparing"],
    deliver: ["dispatched"], cancel: ["pending_confirmation", "confirmed", "preparing"],
  };
  if (!allowed[action].includes(order.status)) return { error: "INVALID_STATUS_TRANSITION" };

  if (action === "confirm") {
    const plan = planStockReservation(order.lines.map((line, index) => {
      const product = products.find((item) => item.id === line.product_id);
      if (!product) throw new Error("Demo product disappeared");
      return {
        line_id: `${order.id}-${index}-${line.product_id}`,
        source_product_id: product.id,
        quantity: String(line.quantity),
        locations: [
          { location_id: `${product.id}-warehouse`, location_kind: "warehouse" as const, quantity_on_hand: String(product.stock.warehouse), active_reserved_quantity: String(product.stock.held_warehouse) },
          { location_id: `${product.id}-retail`, location_kind: "retail" as const, quantity_on_hand: String(product.stock.retail), active_reserved_quantity: String(product.stock.held_retail) },
        ],
      };
    }));
    if (plan.status !== "planned") return { error: plan.status === "insufficient_stock" ? "INSUFFICIENT_STOCK" : "INVALID_STOCK_INPUT" };
    order.reservations = plan.allocations.map((allocation) => ({
      product_id: allocation.source_product_id,
      location_kind: allocation.location_kind,
      quantity: Number(allocation.quantity),
    }));
    for (const allocation of order.reservations) {
      const product = products.find((item) => item.id === allocation.product_id);
      if (!product) return { error: "SOURCE_PRODUCT_MISSING" };
      if (allocation.location_kind === "warehouse") product.stock.held_warehouse += allocation.quantity;
      else product.stock.held_retail += allocation.quantity;
    }
  }

  if (action === "cancel") releaseHolds(order);
  if (action === "dispatch") fulfillHolds(order);
  order.status = statusByAction[action];
  return { order: structuredClone(order) };
};

export const updateDemoProduct = (productId: string, update: { active?: boolean; price_dzd?: number }): DemoProduct | null => {
  const product = products.find((item) => item.id === productId);
  if (!product) return null;
  if (update.price_dzd !== undefined && (!Number.isSafeInteger(update.price_dzd) || update.price_dzd < 0)) return null;
  if (update.active !== undefined) product.active = update.active;
  if (update.price_dzd !== undefined) {
    product.price_dzd = update.price_dzd;
  }
  return structuredClone(product);
};

const releaseHolds = (order: DemoOrder): void => {
  for (const reservation of order.reservations) {
    const product = products.find((item) => item.id === reservation.product_id);
    if (!product) continue;
    if (reservation.location_kind === "warehouse") product.stock.held_warehouse = Math.max(0, product.stock.held_warehouse - reservation.quantity);
    else product.stock.held_retail = Math.max(0, product.stock.held_retail - reservation.quantity);
  }
  order.reservations = [];
};

const fulfillHolds = (order: DemoOrder): void => {
  for (const reservation of order.reservations) {
    const product = products.find((item) => item.id === reservation.product_id);
    if (!product) continue;
    if (reservation.location_kind === "warehouse") {
      product.stock.held_warehouse = Math.max(0, product.stock.held_warehouse - reservation.quantity);
      product.stock.warehouse = Math.max(0, product.stock.warehouse - reservation.quantity);
    } else {
      product.stock.held_retail = Math.max(0, product.stock.held_retail - reservation.quantity);
      product.stock.retail = Math.max(0, product.stock.retail - reservation.quantity);
    }
  }
  order.reservations = [];
};
