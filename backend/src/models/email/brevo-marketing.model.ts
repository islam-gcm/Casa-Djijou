import type { SupportedLocale } from "../locale.model.js";
import type { MarketingEmailKind } from "./brevo-template-catalog.model.js";

/** Separate marketing credentials are mandatory, even in explicitly shared-account mode. */
export type BrevoMarketingConfig = Readonly<{
  apiKey: string;
  transactionalApiKey: string;
  senderEmail: string;
  senderName: string;
  transactionalSenderEmail: string;
  protectedSenderEmails: readonly string[];
  isolation: "dedicated_account" | "shared_account";
  publicSiteUrl: string;
}>;

export type BrevoMarketingMessage = Readonly<{
  recipient: string;
  kind: MarketingEmailKind;
  locale: SupportedLocale;
  title: string;
  message: string;
  dispatchId: string;
  unsubscribeToken: string;
}>;

export type MarketingSuppression = "clear" | "suppressed" | "unavailable";
export type MarketingReadiness = "ready" | "unavailable";
export type BrevoMarketingSendResult =
  | { status: "accepted"; messageId: string }
  | { status: "uncertain" | "blocked"; code: string };

export interface BrevoMarketingProvider {
  checkReadiness(): Promise<MarketingReadiness>;
  checkSuppression(email: string): Promise<MarketingSuppression>;
  send(input: BrevoMarketingMessage): Promise<BrevoMarketingSendResult>;
}
