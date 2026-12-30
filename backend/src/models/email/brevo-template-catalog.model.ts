import type { SupportedLocale } from "../locale.model.js";
import type { CoreTransactionalEmailKind, EmailChangeKind } from "./email-outbox.model.js";

export type MarketingEmailKind = "announcement" | "sale";
export type BrevoTemplateKind = CoreTransactionalEmailKind | MarketingEmailKind;

export type EmailTemplateDefinition = Readonly<{
  kind: BrevoTemplateKind;
  locale: SupportedLocale;
  category: "transactional" | "marketing";
  name: string;
  tag: string;
  subject: string;
  htmlContent: string;
  requiredParams: readonly string[];
}>;

export type BrevoTransactionalTemplateIds = Readonly<Record<CoreTransactionalEmailKind, Readonly<Record<SupportedLocale, number>>>>;
export type BrevoEmailChangeTemplateIds=Readonly<Record<EmailChangeKind,Readonly<Record<SupportedLocale,number>>>>;
