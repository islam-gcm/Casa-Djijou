/** Load these values from the scoped order repository, never from the request body. */
export type OrderAccessFacts = Readonly<{
  orderId: string;
  storeId: string;
  customerAccountId: string | null;
}>;

/** The caller must authenticate a canonical commerce account ID, or resolve the
 * grant by a private credential after proving control of this order's stored email.
 * An email change must revoke previous grants. Never use raw provider subjects or
 * public order codes as these authorization facts.
 */
export type OrderViewer =
  | Readonly<{ kind: "account"; authenticatedAccountId: string }>
  | Readonly<{
      kind: "verified_guest";
      grant: Readonly<{
        orderId: string;
        storeId: string;
        verificationMethod: "email";
        verifiedAt: string;
        expiresAt: string;
        state: "active" | "revoked";
      }>;
    }>;

export type OrderAccessDecision =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; reason: "NOT_FOUND_OR_FORBIDDEN" }>;
