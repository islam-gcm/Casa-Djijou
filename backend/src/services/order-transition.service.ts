import type {
  DeliveryReceiptDecision,
  DeliveryReceiptGuardFacts,
  ConfirmationReservationResult,
  ReservationGuardFacts,
  OrderStatus,
  PhoneCallOutcome,
  PhoneConfirmationDecision,
  StageEntryDecision,
} from "../models/order.model.js";
import { isValidUtcTimestamp } from "./utc-timestamp.service.js";

/**
 * Decide the result of a staff phone-call outcome for an order still awaiting
 * confirmation. The returned attempt and status event can be persisted
 * atomically by a later authorized service. A successful call advances only
 * with trusted full reservation; shortage records the call but leaves the
 * order pending. The reservation result must come from the same controlled
 * transaction, never a browser flag. No retry count or expiry is chosen.
 */
export const decidePhoneConfirmation = (
  currentStatus: OrderStatus,
  outcome: PhoneCallOutcome,
  reservationResult?: ConfirmationReservationResult,
): PhoneConfirmationDecision => {
  if (currentStatus !== "pending_confirmation") {
    return { allowed: false, reason: "ORDER_NOT_PENDING_CONFIRMATION" };
  }
  if (outcome !== "confirmed" && outcome !== "refused" && outcome !== "unanswered") {
    return { allowed: false, reason: "INVALID_CALL_OUTCOME" };
  }

  if (outcome === "unanswered") {
    return {
      allowed: true,
      outcome,
      status: "pending_confirmation",
      status_changed: false,
      status_event: null,
    };
  }

  if (outcome === "confirmed") {
    if (reservationResult !== "reserved" && reservationResult !== "insufficient") {
      return { allowed: false, reason: "RESERVATION_RESULT_REQUIRED" };
    }
    if (reservationResult === "insufficient") {
      return {
        allowed: true,
        outcome,
        status: "pending_confirmation",
        status_changed: false,
        status_event: null,
        reservation_result: "insufficient",
      };
    }
    return {
      allowed: true,
      outcome,
      status: "confirmed",
      status_changed: true,
      status_event: { from: "pending_confirmation", to: "confirmed" },
      reservation_result: "reserved",
    };
  }

  return {
    allowed: true,
    outcome,
    status: "refused",
    status_changed: true,
    status_event: { from: "pending_confirmation", to: "refused" },
  };
};

/**
 * Guard only the confirmed V1 stage-entry rules. Confirmation is derived from
 * server-loaded order status and reservation facts; callers must not pass
 * browser-supplied authorization booleans. Preparation and dispatch both
 * require an active hold. Dispatch returns an intent for the
 * later transaction to consume the hold and deduct physical stock exactly once.
 * Generic status changes can never deliver an order.
 */
export const decideStageEntry = (
  currentStatus: OrderStatus,
  targetStatus: OrderStatus,
  reservationFacts?: ReservationGuardFacts,
): StageEntryDecision => {
  if (targetStatus === "delivered") {
    return { allowed: false, reason: "DELIVERY_RECEIPT_REQUIRED" };
  }

  if (targetStatus === "preparing") {
    if (currentStatus !== "confirmed") return { allowed: false, reason: "CONFIRMATION_REQUIRED" };
    return reservationFacts?.reservation_state === "active"
      ? { allowed: true, from: "confirmed", to: "preparing" }
      : { allowed: false, reason: "ACTIVE_RESERVATION_REQUIRED" };
  }

  if (targetStatus === "dispatched") {
    if (currentStatus === "confirmed") return { allowed: false, reason: "STAGE_SEQUENCE_UNDECIDED" };
    if (currentStatus !== "preparing") return { allowed: false, reason: "CONFIRMATION_REQUIRED" };
    if (reservationFacts?.reservation_state !== "active") {
      return { allowed: false, reason: "ACTIVE_RESERVATION_REQUIRED" };
    }
    return {
      allowed: true,
      from: currentStatus,
      to: "dispatched",
      intent: "atomically_consume_active_hold_and_deduct_physical_stock_once",
    };
  }

  return { allowed: false, reason: "INVALID_STAGE_ORDER" };
};

/**
 * Gate the receipt milestone using trusted server-loaded order, fulfillment,
 * proof-verification, and linked-sale facts. This is only a decision: a later
 * authorized transaction must persist delivery and create the unique linked
 * online sale together, without another stock deduction. The proof reference
 * and event time are required; correction/return transactions are separate.
 */
export const decideDeliveryReceipt = (
  currentStatus: OrderStatus,
  facts?: DeliveryReceiptGuardFacts,
): DeliveryReceiptDecision => {
  if (currentStatus !== "dispatched") {
    return { allowed: false, reason: "DELIVERY_RECEIPT_REQUIRED" };
  }
  if (facts?.stock_fulfillment_state !== "fulfilled") {
    return { allowed: false, reason: "FULFILLED_STOCK_EVIDENCE_REQUIRED" };
  }
  const proof = facts?.yalidine_proof;
  if (proof?.state !== "staff_verified" || typeof proof.reference !== "string" || !proof.reference.trim() ||
      !isValidUtcTimestamp(proof.event_time)) {
    return { allowed: false, reason: "STAFF_VERIFIED_YALIDINE_PROOF_REQUIRED" };
  }
  if (facts?.linked_sale_state === "present") {
    return { allowed: false, reason: "LINKED_SALE_ALREADY_EXISTS" };
  }
  if (facts?.linked_sale_state !== "absent") {
    return { allowed: false, reason: "LINKED_SALE_STATE_INVALID" };
  }
  return {
    allowed: true,
    from: "dispatched",
    to: "delivered",
    intent: "atomically_record_delivery_and_post_one_linked_online_sale_without_stock_deduction",
  };
};
