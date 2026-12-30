export type OrderStatus =
  | "pending_confirmation"
  | "confirmed"
  | "refused"
  | "preparing"
  | "dispatched"
  | "delivered"
  | "canceled"
  | "delivery_failed"
  | "returned";

export type PhoneCallOutcome = "confirmed" | "refused" | "unanswered";
export type ConfirmationReservationResult = "reserved" | "insufficient";

export type PhoneConfirmationDecision =
  | {
      allowed: true;
      outcome: PhoneCallOutcome;
      status: OrderStatus;
      status_changed: boolean;
      status_event: { from: "pending_confirmation"; to: "confirmed" | "refused" } | null;
      reservation_result?: ConfirmationReservationResult;
    }
  | { allowed: false; reason: "ORDER_NOT_PENDING_CONFIRMATION" | "RESERVATION_RESULT_REQUIRED" | "INVALID_CALL_OUTCOME" };

export type StageEntryDecision =
  | { allowed: true; from: "confirmed"; to: "preparing" }
  | {
      allowed: true;
      from: "preparing";
      to: "dispatched";
      intent: "atomically_consume_active_hold_and_deduct_physical_stock_once";
    }
  | {
      allowed: false;
      reason:
        | "CONFIRMATION_REQUIRED"
        | "INVALID_STAGE_ORDER"
        | "STAGE_SEQUENCE_UNDECIDED"
        | "ACTIVE_RESERVATION_REQUIRED"
        | "DELIVERY_RECEIPT_REQUIRED";
    };

/** Facts loaded and validated by the server from authoritative order/hold state.
 * Never populate these authorization facts from request-body booleans.
 */
export type ReservationGuardFacts = {
  reservation_state: "active" | "consumed" | "released";
};

export type DeliveryReceiptGuardFacts = {
  /** Trusted result of reconciling the dispatched order's fulfillment movement. */
  stock_fulfillment_state: "fulfilled" | "missing" | "conflict";
  /** Trusted persisted staff verification, not a request-body authorization flag. */
  yalidine_proof:
    | { state: "staff_verified"; reference: string; event_time: string }
    | { state: "unverified" | "missing" };
  /** Existing linked sale lookup; any value other than absent closes the gate. */
  linked_sale_state: "absent" | "present" | "duplicate";
};

export type DeliveryReceiptDecision =
  | {
      allowed: true;
      from: "dispatched";
      to: "delivered";
      intent: "atomically_record_delivery_and_post_one_linked_online_sale_without_stock_deduction";
    }
  | {
      allowed: false;
      reason:
        | "DELIVERY_RECEIPT_REQUIRED"
        | "FULFILLED_STOCK_EVIDENCE_REQUIRED"
        | "STAFF_VERIFIED_YALIDINE_PROOF_REQUIRED"
        | "LINKED_SALE_ALREADY_EXISTS"
        | "LINKED_SALE_STATE_INVALID";
    };
