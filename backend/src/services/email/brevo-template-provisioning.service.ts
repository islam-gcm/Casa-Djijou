import type { EmailTemplateDefinition } from "../../models/email/brevo-template-catalog.model.js";
import type {EmailChangeKind} from "../../models/email/email-outbox.model.js";
import { brevoTemplateCatalog } from "./brevo-template-catalog.service.js";

const API_ORIGIN = "https://api.brevo.com/v3";
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const PAGE_SIZE = 50;
const MAX_TEMPLATES = 10_000;

export type BrevoProvisionConfig = Readonly<{
  apiKey: string;
  sender: { email: string } | { id: number };
  senderName: string;
}>;

type ProvisionableTemplate=Omit<EmailTemplateDefinition,"kind"> & {kind:EmailTemplateDefinition["kind"]|EmailChangeKind};
export type BrevoTemplateProvisionResult<D extends ProvisionableTemplate=EmailTemplateDefinition> = Readonly<{
  definition: D;
  status: "missing" | "existing" | "created" | "conflict";
  templateId?: number;
  isActive?: boolean;
}>;

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Brevo returned an invalid response");
  return value as Record<string, unknown>;
};
const positiveInteger = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const validEmail = (value: string): boolean => value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);

export const readBrevoProvisionConfig = (env: NodeJS.ProcessEnv): BrevoProvisionConfig => {
  const apiKey = env.BREVO_API_KEY?.trim();
  const email = env.BREVO_SENDER_EMAIL?.trim();
  const rawId = env.BREVO_SENDER_ID?.trim();
  const senderName = env.BREVO_SENDER_NAME?.trim();
  if (!apiKey || /[\r\n]/.test(apiKey)) throw new Error("BREVO_API_KEY is required");
  if (!senderName || senderName.length > 128 || /[\u0000-\u001f\u007f]/.test(senderName)) throw new Error("BREVO_SENDER_NAME is required and must be a valid sender name");
  if (Boolean(email) === Boolean(rawId)) throw new Error("Set exactly one of BREVO_SENDER_EMAIL or BREVO_SENDER_ID");
  if (email) {
    if (!validEmail(email)) throw new Error("BREVO_SENDER_EMAIL is invalid");
    return { apiKey, sender: { email }, senderName };
  }
  const id = Number(rawId);
  if (!rawId || !/^[1-9]\d*$/.test(rawId) || !positiveInteger(id)) throw new Error("BREVO_SENDER_ID is invalid");
  return { apiKey, sender: { id }, senderName };
};

/** Read bounded JSON without logging a response body, which may contain account data or secrets. */
const readJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Brevo returned an empty response");
  const decoder = new TextDecoder();
  let size = 0;
  let json = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("Brevo response exceeded the size limit");
      json += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new Error("Brevo returned unreadable or oversized JSON");
  } finally {
    reader.releaseLock();
  }
};

type RequestPath = "/senders" | "/smtp/templates" | `/smtp/templates?limit=${number}&offset=${number}&sort=asc`;

class ProviderHttpError extends Error {
  constructor(readonly status: number, method: "GET" | "POST") {
    super(`Brevo ${method} returned HTTP ${status}; inspect the provider account before retrying`);
  }
}

const request = async (config: BrevoProvisionConfig, path: RequestPath, fetcher: typeof fetch, payload?: Record<string, unknown>): Promise<unknown> => {
  const method = payload ? "POST" : "GET";
  let response: Response;
  try {
    response = await fetcher(`${API_ORIGIN}${path}`, {
      method,
      headers: { "api-key": config.apiKey, accept: "application/json", ...(payload ? { "content-type": "application/json" } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(`Brevo ${method} request failed; inspect the provider account before retrying`);
  }
  if (response.status !== (payload ? 201 : 200)) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderHttpError(response.status, method);
  }
  return readJson(response);
};

type ResolvedSender = { id?: number; email: string };

const resolveSender = async (config: BrevoProvisionConfig, fetcher: typeof fetch, senderConfirmed: boolean): Promise<ResolvedSender> => {
  let result: Record<string, unknown>;
  try {
    result = object(await request(config, "/senders", fetcher));
  } catch (error) {
    if (error instanceof ProviderHttpError && error.status === 403) {
      // A transactional-only key may lack sender-list access. The documented create
      // endpoint accepts a sender email instead of ID. Never guess the sender or
      // fall back after an inactive sender from a successful list response.
      if (senderConfirmed && "email" in config.sender) return { email: config.sender.email };
      throw new Error("The Brevo key cannot list senders (HTTP 403). Verify the sender in Brevo, configure BREVO_SENDER_EMAIL and BREVO_SENDER_NAME, then use --sender-confirmed; otherwise use a key with sender-list access");
    }
    throw error;
  }
  if (!Array.isArray(result.senders)) throw new Error("Brevo returned an invalid sender list");
  const matches = result.senders.map(object).filter((sender) => sender.active === true && (
    "id" in config.sender ? sender.id === config.sender.id : typeof sender.email === "string" && sender.email.toLowerCase() === config.sender.email.toLowerCase()
  ));
  const sender = matches[0];
  if (matches.length !== 1 || !sender || !positiveInteger(sender.id) || typeof sender.email !== "string" || !validEmail(sender.email)) {
    throw new Error("The configured Brevo sender is not a unique active sender; verify it in Brevo first");
  }
  return { id: sender.id, email: sender.email };
};

const listTemplates = async (config: BrevoProvisionConfig, fetcher: typeof fetch): Promise<Record<string, unknown>[]> => {
  const templates: Record<string, unknown>[] = [];
  const ids = new Set<number>();
  let expectedCount: number | undefined;
  do {
    const body = object(await request(config, `/smtp/templates?limit=${PAGE_SIZE}&offset=${templates.length}&sort=asc`, fetcher));
    // The live merchant account returns {} for its empty first page; both
    // count and templates are optional in Brevo's published response schema.
    // Never accept this shape after a non-empty page.
    if (expectedCount === undefined && Object.keys(body).length === 0) return [];
    if (typeof body.count !== "number" || !Number.isSafeInteger(body.count) || body.count < 0 || body.count > MAX_TEMPLATES ||
      (expectedCount !== undefined && expectedCount !== body.count) || !Array.isArray(body.templates) || body.templates.length > PAGE_SIZE ||
      (body.templates.length === 0 && templates.length < body.count)) throw new Error("Brevo template list changed or is invalid; try inspecting again");
    expectedCount = body.count;
    for (const value of body.templates) {
      const template = object(value);
      if (!positiveInteger(template.id) || ids.has(template.id) || typeof template.name !== "string" || typeof template.isActive !== "boolean") {
        throw new Error("Brevo returned invalid or duplicate template metadata");
      }
      ids.add(template.id);
      templates.push(template);
    }
    if (templates.length > expectedCount) throw new Error("Brevo template count changed; try inspecting again");
  } while (templates.length < expectedCount);
  return templates;
};

const normalizeHtml = (value: string): string => value.replace(/\r\n/g, "\n").trim();

/** Treat any drift as requiring a human review, instead of overwriting an existing Brevo asset. */
const matchesDefinition = (provider: Record<string, unknown>, definition: ProvisionableTemplate, sender: ResolvedSender, senderName: string): boolean => {
  if (provider.subject !== definition.subject || provider.tag !== definition.tag || typeof provider.htmlContent !== "string" ||
      normalizeHtml(provider.htmlContent) !== normalizeHtml(definition.htmlContent)) return false;
  if (!provider.sender || typeof provider.sender !== "object" || Array.isArray(provider.sender)) return false;
  const existingSender = object(provider.sender);
  return (sender.id === undefined || existingSender.id === sender.id || existingSender.id === String(sender.id)) &&
    typeof existingSender.email === "string" && existingSender.email.toLowerCase() === sender.email.toLowerCase() && existingSender.name === senderName;
};

/**
 * Inspect or create a narrowly namespaced template catalog. Existing templates are never
 * updated, deleted, activated, or sent. Run a single provisioner at a time (Brevo's create
 * endpoint does not document an idempotency key). A failed write must be reconciled by
 * re-inspection before any retry. New templates are inactive unless explicitly opting in
 * to create active transactional templates; marketing designs are always inactive.
 */
type ProvisionDependencies={
  config: BrevoProvisionConfig;
  apply: boolean;
  activateNewTransactional?: boolean;
  senderConfirmed?: boolean;
  fetcher?: typeof fetch;
};
export const provisionSelectedBrevoTemplates = async <D extends ProvisionableTemplate>(dependencies:ProvisionDependencies,definitions:readonly D[]): Promise<readonly BrevoTemplateProvisionResult<D>[]> => {
  if(!definitions.length||new Set(definitions.map(x=>x.name)).size!==definitions.length)throw new Error("Invalid template set");
  const fetcher = dependencies.fetcher ?? fetch;
  const sender = await resolveSender(dependencies.config, fetcher, dependencies.senderConfirmed === true);
  const currentTemplates = await listTemplates(dependencies.config, fetcher);
  const result: BrevoTemplateProvisionResult<D>[] = definitions.map((definition) => {
    const matches = currentTemplates.filter((entry) => entry.name === definition.name);
    if (matches.length > 1) return { definition, status: "conflict" };
    if (matches.length === 0) return { definition, status: "missing" };
    const existing = matches[0]!;
    const matching = matchesDefinition(existing, definition, sender, dependencies.config.senderName);
    return {
      definition, status: matching ? "existing" : "conflict", templateId: existing.id as number, isActive: existing.isActive as boolean,
    };
  });
  if (!dependencies.apply) return result;
  if (result.some((item) => item.status === "conflict")) throw new Error("Conflicting Casa Djijou template names or content; inspect and resolve before provisioning");

  const templateIds = new Set(currentTemplates.map((template) => template.id));
  for (const [index, item] of result.entries()) {
    if (item.status !== "missing") continue;
    const definition = item.definition;
    const isActive = definition.category === "transactional" && dependencies.activateNewTransactional === true;
    const response = object(await request(dependencies.config, "/smtp/templates", fetcher, {
      templateName: definition.name, sender: { ...(sender.id === undefined ? { email: sender.email } : { id: sender.id }), name: dependencies.config.senderName }, subject: definition.subject,
      htmlContent: definition.htmlContent, tag: definition.tag, isActive,
    }));
    if (!positiveInteger(response.id) || templateIds.has(response.id)) throw new Error("Brevo returned an invalid or duplicate new ID; inspect provider templates before retrying");
    templateIds.add(response.id);
    result[index] = { definition, status: "created", templateId: response.id, isActive };
  }
  return result;
};
export const provisionBrevoTemplates=(dependencies:ProvisionDependencies)=>provisionSelectedBrevoTemplates(dependencies,brevoTemplateCatalog);
