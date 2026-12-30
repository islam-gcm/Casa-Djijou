import type { OrderAccessDecision, OrderAccessFacts, OrderViewer } from "../models/order-access.model.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";

const denied = (): OrderAccessDecision => ({ allowed: false, reason: "NOT_FOUND_OR_FORBIDDEN" });
const validId = (id: unknown): id is string => typeof id === "string" && id.trim().length > 0 && id === id.trim();

/** Pure decision over trusted, server-loaded facts. It neither verifies an email nor authenticates a session. */
export const decideOrderDetailAccess = (
  order: OrderAccessFacts,
  viewer: OrderViewer,
  expectedStoreId: string,
  now: string,
): OrderAccessDecision => {
  if (!order || !validId(order.orderId) || !validId(order.storeId) ||
      !validId(expectedStoreId) || order.storeId !== expectedStoreId ||
      (order.customerAccountId !== null && !validId(order.customerAccountId)) ||
      !viewer || !isValidUtcTimestamp(now)) return denied();

  if (viewer.kind === "account") {
    return validId(viewer.authenticatedAccountId) &&
      order.customerAccountId !== null && viewer.authenticatedAccountId === order.customerAccountId
      ? { allowed: true } : denied();
  }

  if (viewer.kind !== "verified_guest" || order.customerAccountId !== null || !viewer.grant) return denied();
  const grant = viewer.grant;
  if (!validId(grant.orderId) || !validId(grant.storeId) ||
      grant.orderId !== order.orderId || grant.storeId !== order.storeId ||
      grant.verificationMethod !== "email" || grant.state !== "active" ||
      !isValidUtcTimestamp(grant.verifiedAt) || !isValidUtcTimestamp(grant.expiresAt)) return denied();
  const nowMs = Date.parse(now);
  return Date.parse(grant.verifiedAt) <= nowMs && nowMs < Date.parse(grant.expiresAt)
    ? { allowed: true } : denied();
};
