import type { QueryExecutor } from "../../models/catalog/trackiha-source.model.js";
import type { BrevoTransactionalTemplateIds } from "../../models/email/brevo-template-catalog.model.js";
import type { ClaimedEmail, CoreTransactionalEmailKind, TransactionalMessageResolver } from "../../models/email/email-outbox.model.js";
import type { BrevoTemplateMessage } from "../../models/email/brevo.model.js";
import { supportedLocales, type SupportedLocale } from "../../models/locale.model.js";
import {
  prepareCustomerEmailChallengeSql, prepareGuestOrderEmailChallengeSql, prepareOrderPlacedEmailSql,
  type PreparedChallengeEmailRow, type PreparedOrderPlacedEmailRow,
} from "../../models/email/brevo-message-resolver.model.js";
import { normalizeCustomerEmail } from "../identity/customer-email.service.js";
import { issueCustomerToken } from "../identity/customer-token.service.js";
import { transactionalTemplateKinds } from "./brevo-template-catalog.service.js";

export type BrevoMessageResolverConfig = Readonly<{
  db: QueryExecutor;
  storeId: string;
  templateIds: BrevoTransactionalTemplateIds;
  publicSiteUrl: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const isSupportedLocale = (value: unknown): value is SupportedLocale => typeof value === "string" && supportedLocales.some((locale) => value === locale);
type ChallengeKind = Exclude<CoreTransactionalEmailKind, "order_placed">;

/** Engineering defaults; the guest email lifetime is also capped in the DB. */
export const challengeLifetimesMinutes: Readonly<Record<ChallengeKind, number>> = Object.freeze({
  account_verify: 30,
  password_reset: 15,
  guest_order_access: 10,
});

const actionPaths: Readonly<Record<ChallengeKind, string>> = Object.freeze({
  account_verify: "/account/verify-email",
  password_reset: "/account/reset-password",
  guest_order_access: "/orders/guest-access",
});

/** Only a configured HTTPS origin is accepted. Never build security links from
 * HTTP request host, forwarded headers, or redirect parameters. */
export const parsePublicSiteOrigin = (value: string): string => {
  let url: URL;
  if (typeof value !== "string" || value.length > 512 || !value.startsWith("https://") || /[\s\\]/.test(value) || /[?#]/.test(value)) {
    throw new Error("PUBLIC_SITE_URL must be an HTTPS origin");
  }
  try { url = new URL(value); } catch { throw new Error("PUBLIC_SITE_URL must be an HTTPS origin"); }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("PUBLIC_SITE_URL must be an HTTPS origin");
  }
  return url.origin;
};

/** PostgreSQL bigint centimes arrive as text. Never round through IEEE 754. */
export const formatOrderEmailTotalDzd = (value: unknown): string | null => {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,18})$/.test(value)) return null;
  const minor = BigInt(value);
  if (minor > 9_223_372_036_854_775_807n) return null;
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, "0")}`;
};

const resolveRecipient = (row: PreparedChallengeEmailRow | undefined, templateIds: BrevoTransactionalTemplateIds, kind: CoreTransactionalEmailKind): { to: string; templateId: number } => {
  const to = normalizeCustomerEmail(row?.recipient_email);
  if (!row || !to || to !== row.recipient_email || !isSupportedLocale(row.locale)) throw new Error("Email resolution failed");
  return { to, templateId: templateIds[kind][row.locale] };
};

/** Caller must use an autocommit executor. This factory performs no sends and
 * leaves the worker responsible for fencing accepted/uncertain/blocked outcomes.
 * The resolve statement commits the preparation markers BEFORE Brevo is called.
 */
export const createBrevoMessageResolver = (config: BrevoMessageResolverConfig): TransactionalMessageResolver => {
  if (!isUuid(config.storeId)) throw new Error("Invalid mail resolver store configuration");
  const storeId = config.storeId.toLowerCase();
  const db = config.db;
  const siteOrigin = parsePublicSiteOrigin(config.publicSiteUrl);
  const allIds = new Set<number>();
  const templateIds = {} as Record<CoreTransactionalEmailKind, Record<SupportedLocale, number>>;
  for (const kind of transactionalTemplateKinds) {
    const mapped = {} as Record<SupportedLocale, number>;
    for (const locale of supportedLocales) {
      const id = config.templateIds[kind]?.[locale];
      if (!Number.isSafeInteger(id) || id <= 0 || allIds.has(id)) throw new Error("Invalid or duplicate Brevo template ID");
      allIds.add(id);
      mapped[locale] = id;
    }
    templateIds[kind] = Object.freeze(mapped);
  }
  Object.freeze(templateIds);

  return async (claim: ClaimedEmail): Promise<BrevoTemplateMessage> => {
    if(claim.kind==="email_change_verify"||claim.kind==="email_change_notice")throw new Error("Email change resolver not configured");
    // Never pass attacker-controlled strings to SQL or allow cross-store resolution.
    if (!claim || !isUuid(claim.id) || !isUuid(claim.claimToken) || !isUuid(claim.aggregateId) ||
      !isUuid(claim.storeId) || claim.storeId.toLowerCase() !== storeId ||
      !transactionalTemplateKinds.includes(claim.kind) || !Number.isSafeInteger(claim.eventVersion) ||
      claim.eventVersion < 1 || claim.eventVersion > 2_147_483_647 ||
      claim.priority !== (claim.kind === "order_placed" ? "order" : "account")) throw new Error("Invalid mail claim");
    const commonParams = [storeId, claim.id, claim.claimToken, claim.kind, claim.aggregateId, claim.eventVersion];
    try {
      if (claim.kind === "order_placed") {
        const result = await db.query<PreparedOrderPlacedEmailRow>(prepareOrderPlacedEmailSql, commonParams);
        const row = result.rows[0];
        if (result.rows.length !== 1 || !row || typeof row.order_reference !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(row.order_reference)) throw new Error("Email resolution failed");
        const total = formatOrderEmailTotalDzd(row.total_minor);
        if (total === null) throw new Error("Email resolution failed");
        return { ...resolveRecipient(row, templateIds, claim.kind), params: { order_reference: row.order_reference, total_dzd: total } };
      }

      // Generate exactly once and write only the digest to the database. The raw
      // token exists only in the returned message, never in SQL or logs.
      const { raw, tokenHash } = issueCustomerToken();
      const sql = claim.kind === "guest_order_access" ? prepareGuestOrderEmailChallengeSql : prepareCustomerEmailChallengeSql;
      const result = await db.query<PreparedChallengeEmailRow>(sql, [...commonParams, tokenHash, challengeLifetimesMinutes[claim.kind]]);
      if (result.rows.length !== 1) throw new Error("Email resolution failed");
      const recipient = resolveRecipient(result.rows[0], templateIds, claim.kind);
      // Fragments are not sent to the HTTP origin when rendering the landing
      // page. Frontend must POST redemption after intentional user interaction,
      // remove the fragment, and never consume the challenge on GET/link preview.
      const url = new URL(actionPaths[claim.kind], siteOrigin);
      url.hash = new URLSearchParams({ challenge_id: claim.aggregateId, token: raw }).toString();
      return { ...recipient, params: { action_url: url.toString() } };
    } catch {
      // DB errors may contain personal data. Do not include SQL exception details
      // in worker logs. A prepared but unresolved event remains blocked/uncertain;
      // its marker/challenge must never be reset for an automatic duplicate send.
      throw new Error("Email resolution failed");
    }
  };
};
