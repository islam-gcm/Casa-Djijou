import { z } from "zod";
import type { QueryExecutor } from "../../models/catalog/trackiha-source.model.js";
import { hashPresentedCustomerToken } from "../identity/customer-token.service.js";

const resultSchema = z.object({ subscribed: z.boolean(), policyVersion: z.literal("marketing-v1") }).strict();
const inputSchema = z.object({ subscribed: z.boolean(), policyVersion: z.literal("marketing-v1") }).strict();
type Result = { status: "available"; preference: z.infer<typeof resultSchema> }
  | { status: "unauthenticated" | "invalid_input" | "unavailable" };

/** No marketing delivery side effect. The database atomically scopes the
 * session, verifies account eligibility and appends an explicit consent event. */
export const createMarketingConsentService = (db: QueryExecutor, configuredStoreId: string) => {
  const storeId = z.string().uuid().parse(configuredStoreId).toLowerCase();
  const preference = async (cookie: unknown, subscribed: boolean | null): Promise<Result> => {
    const hash = hashPresentedCustomerToken(cookie);
    if (!hash) return { status: "unauthenticated" };
    try {
      const { rows } = await db.query<{ result: unknown }>(
        "SELECT commerce.customer_marketing_preference($1::uuid,$2::text,$3::boolean) AS result",
        [storeId, hash, subscribed],
      );
      if (rows.length !== 1) return { status: "unavailable" };
      if (rows[0]?.result === null) return { status: "unauthenticated" };
      const parsed = resultSchema.safeParse(rows[0]?.result);
      return parsed.success ? { status: "available", preference: parsed.data } : { status: "unavailable" };
    } catch { return { status: "unavailable" }; }
  };
  return {
    read: (cookie: unknown) => preference(cookie, null),
    update: async (cookie: unknown, raw: unknown): Promise<Result> => {
      const input = inputSchema.safeParse(raw);
      if (!input.success) return { status: "invalid_input" };
      return preference(cookie, input.data.subscribed);
    },
  };
};
export type MarketingConsentService = ReturnType<typeof createMarketingConsentService>;
