import { z } from "zod";
import type { QueryExecutor } from "./catalog/trackiha-source.model.js";
import type { TrackihaOwnerPrincipal } from "./identity/trackiha-owner.model.js";

const action = z.enum(["phone_confirmed", "phone_refused", "phone_unanswered", "cancel", "prepare", "dispatch"]);
const uuid = z.string().uuid();
const status = z.enum(["pending_confirmation", "confirmed", "preparing", "dispatched", "canceled", "refused"]);
const result = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("applied"), status, reason: z.null() }),
  z.object({ outcome: z.literal("blocked"), status, reason: z.enum(["insufficient_stock", "stock_conflict", "stock_source_changed"]) }),
]);
export type OnlineStockAction = z.infer<typeof action>;
export type OnlineStockOperationResult = z.infer<typeof result>;

/** Review-only server repository. Actor must come from the existing Trackiha
 * owner authentication middleware, never the request body. No live route is
 * wired until the store-specific integration guard is approved and enabled. */
export const createOnlineStockRepository = (db: QueryExecutor, storeId: string) => {
  const configuredStore = uuid.parse(storeId).toLowerCase();
  return {
    async apply(principal: TrackihaOwnerPrincipal, orderId: string, requestId: string, operation: OnlineStockAction): Promise<OnlineStockOperationResult> {
      if (principal.role !== "owner" || uuid.parse(principal.storeId).toLowerCase() !== configuredStore) throw new Error("Stock operation not authorized");
      const response = await db.query<{ result: unknown }>(
        "SELECT commerce.apply_online_stock_operation($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text) AS result",
        [configuredStore, uuid.parse(orderId), uuid.parse(principal.userId), uuid.parse(requestId), action.parse(operation)],
      );
      if (response.rows.length !== 1) throw new Error("Invalid stock operation result");
      return result.parse(response.rows[0]?.result);
    },
  };
};
