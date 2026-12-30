export type DemoStock = { warehouse: number; retail: number; held_warehouse: number; held_retail: number };
export type DemoProduct = {
  id: string;
  name: string;
  category: string;
  description: string;
  price_dzd: number;
  active: boolean;
  stock: DemoStock;
};
export type DemoOrderLine = { product_id: string; name: string; quantity: number; unit_price_dzd: number };
export type DemoOrderStatus = "pending_confirmation" | "confirmed" | "preparing" | "dispatched" | "delivered" | "canceled" | "refused";
export type DemoOrder = {
  id: string;
  reference: string;
  customer_name: string;
  phone: string;
  wilaya: string;
  commune: string;
  lines: DemoOrderLine[];
  merchandise_total_dzd: number;
  delivery_fee_dzd: number;
  total_dzd: number;
  status: DemoOrderStatus;
  reservations: Array<{ product_id: string; location_kind: "warehouse" | "retail"; quantity: number }>;
  created_at: string;
  demo_only: true;
};
export type DemoStateSnapshot = {
  mode: "local_demo";
  warning: string;
  products: DemoProduct[];
  orders: DemoOrder[];
  analytics: { retail_sales_dzd: number; online_sales_dzd: number; combined_sales_dzd: number; delivered_orders: number };
  integrations: { trackiha: "not_connected"; yalidine: "sample_quotes_only"; email: "not_configured" };
};
