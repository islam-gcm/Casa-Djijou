import type {
  BrevoMarketingConfig, BrevoMarketingMessage, BrevoMarketingProvider,
  BrevoMarketingSendResult, MarketingSuppression,
} from "../../models/email/brevo-marketing.model.js";
import { normalizeCustomerEmail } from "../identity/customer-email.service.js";
import { hashPresentedCustomerToken } from "../identity/customer-token.service.js";
import { parsePublicSiteOrigin } from "./brevo-message-resolver.service.js";
import { brevoTemplateCatalog } from "./brevo-template-catalog.service.js";

const providerOrigin = "https://api.brevo.com";
const timeoutMs = 10_000;
const readinessMs = 5 * 60_000;
const suppressionMs = 60_000;
const pageLimit = 100;
const pageCap = 10;
const maxResponseBytes = 1024 * 1024;
const dispatchPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unsafeControl = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const canonicalEmail = (value: unknown): value is string => typeof value === "string" && normalizeCustomerEmail(value) === value;
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const safeKey = (value: unknown): value is string => typeof value === "string" && /^[!-~]{1,1024}$/.test(value);
const safeText = (value: unknown, max: number, multiline: boolean): value is string => typeof value === "string" &&
  value.length <= max && value.trim().length > 0 && !unsafeControl.test(value) && (multiline || !/[\r\n\t]/.test(value));
const escapeHtml = (value: string): string => value.replace(/[&<>"'{}]/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "{": "&#123;", "}": "&#125;",
})[character]!);

/** The deployed path never permits shared-account mode. Read only server-side
 * configuration; no secret values are returned to the browser or log. */
export const readDedicatedBrevoMarketingConfig=(env:NodeJS.ProcessEnv,publicSiteUrl:string):BrevoMarketingConfig=>{
  const apiKey=env.BREVO_MARKETING_API_KEY,transactionalApiKey=env.BREVO_API_KEY,senderEmail=env.BREVO_MARKETING_SENDER_EMAIL,senderName=env.BREVO_MARKETING_SENDER_NAME,transactionalSenderEmail=env.BREVO_SENDER_EMAIL;
  const protectedSenderEmails=(env.BREVO_MARKETING_PROTECTED_SENDERS??"").split(",").map(value=>value.trim()).filter(Boolean);
  // Trackiha uses Supabase's built-in SMTP and has no custom Brevo sender.
  // The optional denylist still protects any explicitly configured addresses.
  if(!apiKey||!transactionalApiKey||!senderEmail||!senderName||!transactionalSenderEmail)throw new Error("Dedicated marketing configuration incomplete");
  return {apiKey,transactionalApiKey,senderEmail,senderName,transactionalSenderEmail,protectedSenderEmails,isolation:"dedicated_account",publicSiteUrl};
};

/** Render only trusted local designs. Inputs are plain text (not HTML or templates).
 * The shop and unsubscribe URLs cannot come from a campaign/admin/request Host.
 * A fragment keeps the private unsubscribe token out of origin HTTP GETs. The
 * frontend must intentionally POST redemption, not unsubscribe on link preview.
 */
export const renderBrevoMarketingMessage = (
  input: BrevoMarketingMessage, publicSiteUrl: string,
): { subject: string; htmlContent: string } | null => {
  if (!input || !canonicalEmail(input.recipient) || !dispatchPattern.test(input.dispatchId) ||
      !safeText(input.title, 120, false) || !safeText(input.message, 4_000, true) ||
      !hashPresentedCustomerToken(input.unsubscribeToken) ||
      Buffer.from(input.unsubscribeToken, "base64url").toString("base64url") !== input.unsubscribeToken) return null;
  const definition = brevoTemplateCatalog.find((entry) => entry.category === "marketing" && entry.kind === input.kind && entry.locale === input.locale);
  if (!definition) return null;
  let origin: string;
  try { origin = parsePublicSiteOrigin(publicSiteUrl); } catch { return null; }
  const unsubscribe = new URL("/marketing/unsubscribe", origin);
  unsubscribe.hash = new URLSearchParams({ token: input.unsubscribeToken }).toString();
  const replacements: Record<string, string> = {
    "{{ params.headline }}": escapeHtml(input.title),
    "{{ params.message }}": escapeHtml(input.message).replace(/\r\n?|\n/g, "<br>"),
    "{{ params.shop_url }}": escapeHtml(`${origin}/`),
    "{{ unsubscribe }}": escapeHtml(unsubscribe.toString()),
  };
  const seen = new Set<string>();
  // Single pass. Escaped campaign content can never be processed as another placeholder.
  const htmlContent = definition.htmlContent.replace(/\{\{[^{}]*\}\}/g, (placeholder) => {
    if (!Object.hasOwn(replacements, placeholder)) return placeholder;
    seen.add(placeholder);
    return replacements[placeholder]!;
  });
  if (seen.size !== Object.keys(replacements).length || /\{\{|\}\}/.test(htmlContent)) return null;
  return { subject: definition.subject, htmlContent };
};

/** Limit JSON reads, including the response stream; provider errors may contain
 * private contact/account data and must never appear in logs or public results. */
const readJson = async (response: Response): Promise<unknown> => {
  const length = response.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) throw new Error("Provider response invalid");
  if (!response.body) throw new Error("Provider response invalid");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxResponseBytes) throw new Error("Provider response invalid");
      chunks.push(value);
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    throw new Error("Provider response invalid");
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
};

const recordJson = async (response: Response): Promise<Record<string, unknown>> => {
  const body = await readJson(response);
  if (!object(body)) throw new Error("Provider response invalid");
  return body;
};

export const createBrevoMarketingProvider = (
  config: BrevoMarketingConfig,
  fetcher: typeof fetch = fetch,
): BrevoMarketingProvider => {
  const senderEmail = normalizeCustomerEmail(config.senderEmail);
  const transactionalSenderEmail = normalizeCustomerEmail(config.transactionalSenderEmail);
  if (!safeKey(config.apiKey) || !safeKey(config.transactionalApiKey) || config.apiKey === config.transactionalApiKey ||
      !senderEmail || !transactionalSenderEmail || senderEmail === transactionalSenderEmail || !safeText(config.senderName, 100, false) ||
      !Array.isArray(config.protectedSenderEmails) || config.protectedSenderEmails.length > 100 ||
      config.protectedSenderEmails.some((email) => !normalizeCustomerEmail(email) || normalizeCustomerEmail(email) === senderEmail) ||
      !["dedicated_account", "shared_account"].includes(config.isolation)) throw new Error("Invalid isolated marketing provider configuration");
  const siteOrigin = parsePublicSiteOrigin(config.publicSiteUrl);
  // Capture configuration values rather than retaining mutable caller data.
  const { apiKey, transactionalApiKey, senderName, isolation } = config;
  let readyUntil = 0;
  // Only one immediate receipt may exist for a bounded worker's sequential dispatch.
  // Never retain a list of recipients. A fresh check invalidates the prior receipt.
  let receipt: { email: string; until: number } | undefined;
  const isReady = (): boolean => Date.now() < readyUntil;

  const request = async (path: string, key: string, payload?: unknown): Promise<Response> => {
    const url = new URL(path, providerOrigin);
    if (url.origin !== providerOrigin) throw new Error("Provider response invalid");
    const response = await fetcher(url.toString(), {
      method: payload === undefined ? "GET" : "POST", redirect: "error", cache: "no-store",
      headers: { "api-key": key, accept: "application/json", ...(payload === undefined ? {} : { "content-type": "application/json" }) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }), signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.redirected || (response.url && response.url !== url.toString())) throw new Error("Provider response invalid");
    return response;
  };

  const accountIdentity = async (key: string): Promise<string> => {
    const response = await request("/v3/account", key);
    if (response.status !== 200) throw new Error("Provider response invalid");
    const body = await recordJson(response);
    // User IDs can belong to different operators in one organization. Check the
    // account's organization identity, not key identity or user identity.
    if (typeof body.organization_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.organization_id)) throw new Error("Provider account identity unavailable");
    return body.organization_id;
  };

  const checkReadiness: BrevoMarketingProvider["checkReadiness"] = async () => {
    receipt = undefined;
    // A short-lived successful account/sender check avoids requesting the
    // transactional account metadata on every marketing recipient.
    if(isReady())return "ready";
    readyUntil = 0;
    try {
      const ownAccount = await accountIdentity(apiKey);
      const transactionAccount = await accountIdentity(transactionalApiKey);
      if ((ownAccount === transactionAccount) !== (isolation === "shared_account")) return "unavailable";
      const response = await request("/v3/senders", apiKey);
      if (response.status !== 200) return "unavailable";
      const body = await recordJson(response);
      if (!Array.isArray(body.senders) || body.senders.length > 10_000 ||
          body.senders.some((sender: unknown) => !object(sender) || !normalizeCustomerEmail(sender.email) || typeof sender.active !== "boolean")) return "unavailable";
      const configured = body.senders.filter((sender: Record<string, unknown>) => normalizeCustomerEmail(sender.email) === senderEmail);
      if (configured.length !== 1 || configured[0]?.active !== true) return "unavailable";
      readyUntil = Date.now() + readinessMs;
      return "ready";
    } catch { return "unavailable"; }
  };

  const contactSuppression = async (email: string): Promise<MarketingSuppression> => {
    const response = await request(`/v3/contacts/${encodeURIComponent(email)}?identifierType=email_id`, apiKey);
    if (response.status === 404) {
      const body = await recordJson(response);
      return body.code === "document_not_found" && typeof body.message === "string" && body.message.trim() ? "clear" : "unavailable";
    }
    if (response.status !== 200) return "unavailable";
    const body = await recordJson(response);
    // The documented contact-info response may omit email; if present it must
    // match the email-address identifier used in the fixed-origin request.
    if (typeof body.emailBlacklisted !== "boolean" || !Number.isSafeInteger(body.id) || Number(body.id) <= 0 ||
        (Object.hasOwn(body, "email") && normalizeCustomerEmail(body.email) !== email)) return "unavailable";
    return body.emailBlacklisted ? "suppressed" : "clear";
  };

  const transactionalSuppression = async (email: string): Promise<MarketingSuppression> => {
    let total: number | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < pageCap; page++) {
      const offset = page * pageLimit;
      // No sender filter: conservatively include provider-global/other-sender
      // blocks in this account. Never store or log any returned contact records.
      const response = await request(`/v3/smtp/blockedContacts?limit=${pageLimit}&offset=${offset}&sort=asc`, apiKey);
      if (response.status !== 200) return "unavailable";
      const body = await recordJson(response);
      if (!Number.isSafeInteger(body.count) || Number(body.count) < 0 || !Array.isArray(body.contacts) || body.contacts.length > pageLimit) return "unavailable";
      const count = Number(body.count);
      if (total !== undefined && count !== total) return "unavailable";
      total = count;
      if (body.contacts.length !== Math.min(pageLimit, Math.max(0, total - offset))) return "unavailable";
      for (const entry of body.contacts) {
        if (!object(entry) || !normalizeCustomerEmail(entry.email) || typeof entry.blockedAt !== "string" || !Number.isFinite(Date.parse(entry.blockedAt)) ||
            !object(entry.reason) || typeof entry.reason.code !== "string" || !entry.reason.code.trim() ||
            (entry.senderEmail !== null && entry.senderEmail !== "" && !normalizeCustomerEmail(entry.senderEmail))) return "unavailable";
        if (normalizeCustomerEmail(entry.email) === email) return "suppressed";
        const identity = JSON.stringify([normalizeCustomerEmail(entry.email), normalizeCustomerEmail(entry.senderEmail), entry.blockedAt, entry.reason.code]);
        if (seen.has(identity)) return "unavailable";
        seen.add(identity);
      }
      if (offset + body.contacts.length === total) return "clear";
    }
    // Count beyond bounded traversal: never guess that a recipient is clear.
    return "unavailable";
  };

  const checkSuppression: BrevoMarketingProvider["checkSuppression"] = async (email) => {
    receipt = undefined;
    if (!isReady() || !canonicalEmail(email)) return "unavailable";
    try {
      const contact = await contactSuppression(email);
      if (contact !== "clear") return contact;
      const blocks = await transactionalSuppression(email);
      if (blocks !== "clear") return blocks;
      if (!isReady()) return "unavailable";
      receipt = { email, until: Date.now() + suppressionMs };
      return "clear";
    } catch { return "unavailable"; }
  };

  const send = async (input: BrevoMarketingMessage): Promise<BrevoMarketingSendResult> => {
    const approval = receipt;
    receipt = undefined;
    if (!isReady() || !approval || approval.email !== input?.recipient || Date.now() >= approval.until) return { status: "blocked", code: "NOT_READY" };
    const rendered = renderBrevoMarketingMessage(input, siteOrigin);
    if (!rendered) return { status: "blocked", code: "INVALID_MESSAGE" };
    try {
      // No provider template state, contact/list, unsubscribe, or transactional
      // sender mutations. No retries: durable authorization owns deduplication.
      const response = await request("/v3/smtp/email", apiKey, {
        sender: { email: senderEmail, name: senderName }, to: [{ email: input.recipient }], ...rendered,
        headers: { IdempotencyKey: input.dispatchId }, tags: ["casadjijou-marketing-v1"],
      });
      if (response.status !== 201) {
        // 408, 409, unexpected statuses and server errors may follow acceptance.
        if ([400, 401, 402, 403, 404, 405, 413, 415, 422, 429].includes(response.status)) return { status: "blocked", code: "PROVIDER_REJECTED" };
        return { status: "uncertain", code: "PROVIDER_UNCERTAIN" };
      }
      const body = await recordJson(response);
      if (typeof body.messageId !== "string" || !body.messageId.trim() || body.messageId.length > 256 || /[^\x21-\x7e]/.test(body.messageId)) return { status: "uncertain", code: "PROVIDER_UNCERTAIN" };
      return { status: "accepted", messageId: body.messageId };
    } catch { return { status: "uncertain", code: "PROVIDER_UNCERTAIN" }; }
  };

  return { checkReadiness, checkSuppression, send };
};
