import type { DeliveryCandidate, DeliveryEvidence } from "../../models/delivery/automatic-delivery-repository.model.js";

export type DeliveryPollFailure = "not_delivered" | "carrier_unavailable" | "evidence_mismatch" | "rate_limited";
export type DeliveryPollResult = { status: "verified"; evidence: DeliveryEvidence }
  | { status: Exclude<DeliveryPollFailure, "rate_limited"> }
  | { status: "rate_limited"; retrySeconds: number };

const origin = "https://api.yalidine.app";
const maxResponseBytes = 1_000_000;
const maxHistoryRows = 100;
const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,90}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const delivered = "Livr\u00e9" as const;
const knownStatuses = new Set([
  "Pas encore exp\u00e9di\u00e9", "A v\u00e9rifier", "En pr\u00e9paration", "Pas encore ramass\u00e9", "Pr\u00eat \u00e0 exp\u00e9dier",
  "Ramass\u00e9", "Bloqu\u00e9", "D\u00e9bloqu\u00e9", "Transfert", "Exp\u00e9di\u00e9", "Centre", "En localisation", "Vers Wilaya",
  "Re\u00e7u \u00e0 Wilaya", "En attente du client", "Pr\u00eat pour livreur", "Sorti en livraison", "En attente", "En alerte",
  "Tentative \u00e9chou\u00e9e", delivered, "Echec livraison", "Retour vers centre", "Retourn\u00e9 au centre",
  "Retour transfert", "Retour group\u00e9", "Retour \u00e0 retirer", "Retour vers vendeur", "Retourn\u00e9 au vendeur", "Echange \u00e9chou\u00e9",
]);
const isStatus = (value: unknown): value is string => typeof value === "string" && knownStatuses.has(value);

/**
 * Carrier dates must carry an explicit offset (or UTC marker). Never rely on
 * the host timezone or silently assume that a naive API timestamp is Algerian.
 * Validate calendar and clock components before ISO normalization, as
 * Date.parse accepts impossible dates through rollover.
 */
export type ExplicitCarrierTimestamp = { micros: bigint; iso: string };
export const parseExplicitCarrierTimestamp = (value: unknown): ExplicitCarrierTimestamp | null => {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = "", offset, sign, zoneHours, zoneMinutes] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  const h = Number(hour), mm = Number(minute), ss = Number(second);
  const zh = Number(zoneHours ?? "0"), zm = Number(zoneMinutes ?? "0");
  if (y < 1900 || m < 1 || m > 12 || d < 1 || h > 23 || mm > 59 || ss > 59 ||
      zh > 14 || zm > 59 || (zh === 14 && zm !== 0) || (sign === "-" && zh === 0 && zm === 0)) return null;
  const midnight = new Date(Date.UTC(y, m - 1, d));
  if (midnight.getUTCFullYear() !== y || midnight.getUTCMonth() !== m - 1 || midnight.getUTCDate() !== d) return null;
  const digits = fraction.padEnd(6, "0");
  const stamp = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}.${digits.slice(0, 3)}${offset}`);
  if (!Number.isSafeInteger(stamp)) return null;
  const tail = digits.slice(3);
  const iso = new Date(stamp).toISOString().replace("Z", tail === "000" ? "Z" : `${tail}Z`);
  return { micros: BigInt(stamp) * 1000n + BigInt(tail), iso };
};

const codMinorFromDzd = (value: unknown): number | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const amount = String(value);
  if (!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(amount)) return null;
  const [whole, part = ""] = amount.split(".");
  const minor = Number(whole) * 100 + Number(part.padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : null;
};

const completeRows = (raw: unknown, maximum: number): Record<string, unknown>[] | null => {
  if (!object(raw) || raw.has_more !== false || !Number.isSafeInteger(raw.total_data) ||
      !Array.isArray(raw.data) || raw.data.length > maximum || raw.total_data !== raw.data.length ||
      !raw.data.every(object)) return null;
  return raw.data;
};

const boundedJson = async (response: Response): Promise<unknown> => {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Invalid carrier response length");
  }
  if (!response.body) throw new Error("Missing carrier payload");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel();
        throw new Error("Carrier payload exceeds bound");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown;
};

const retryAfterSeconds = (header: string | null, now: number): number => {
  const requested = header !== null && /^\d+$/.test(header)
    ? Number(header)
    : header !== null && Number.isFinite(Date.parse(header))
      ? Math.ceil((Date.parse(header) - now) / 1000)
      : 900;
  return Math.min(86400, Math.max(60, requested));
};

type ReadResult = { status: "ok"; payload: unknown } | { status: "rate_limited"; retrySeconds: number }
  | { status: "carrier_unavailable" | "evidence_mismatch" };
export type YalidineDeliveryPoller = { inspect(candidate: DeliveryCandidate): Promise<DeliveryPollResult> };
type Clock = () => number;
type Wait = (ms: number) => Promise<void>;
const sleep: Wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Dedicated GET-only carrier reader. It never exposes provider payloads to
 * callers, follows redirects, uses a browser-supplied tracking number, or
 * sends an automatic parcel mutation. One in-flight candidate at a time;
 * local request-spacing and rate-limit cooldown supplement DB lease fences.
 */
export const createYalidineDeliveryPoller = (
  credentials: Readonly<{ apiId: string; apiToken: string }>,
  fetcher: typeof fetch = fetch,
  now: Clock = Date.now,
  wait: Wait = sleep,
): YalidineDeliveryPoller => {
  if (!credentials.apiId?.trim() || !credentials.apiToken?.trim()) throw new Error("Yalidine credentials required");
  const headers = { "X-API-ID": credentials.apiId, "X-API-TOKEN": credentials.apiToken, Accept: "application/json" };
  let active = false, nextRequestAt = 0, cooldownUntil = 0;
  const read = async (kind: "parcels" | "histories", key: string): Promise<ReadResult> => {
    const initial = now();
    if (!Number.isFinite(initial)) return { status: "carrier_unavailable" };
    if (cooldownUntil > initial) return { status: "rate_limited", retrySeconds: retryAfterSeconds(String(Math.ceil((cooldownUntil - initial) / 1000)), initial) };
    const gap = nextRequestAt - initial;
    if (gap > 1000) return { status: "carrier_unavailable" };
    if (gap > 0) await wait(gap);
    nextRequestAt = now() + 1000;
    const url = new URL(kind === "parcels" ? "/v1/parcels/" : "/v1/histories/", origin);
    url.searchParams.set(kind === "parcels" ? "order_id" : "tracking", key);
    url.searchParams.set("page_size", kind === "parcels" ? "2" : String(maxHistoryRows));
    let response: Response;
    try {
      response = await fetcher(url.toString(), { method: "GET", redirect: "error", cache: "no-store", headers, signal: AbortSignal.timeout(10_000) });
    } catch {
      return { status: "carrier_unavailable" };
    }
    if (response.status === 429) {
      const observed = now(), retrySeconds = retryAfterSeconds(response.headers.get("Retry-After"), observed);
      cooldownUntil = observed + retrySeconds * 1000;
      await response.body?.cancel().catch(() => undefined);
      return { status: "rate_limited", retrySeconds };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { status: "carrier_unavailable" };
    }
    try {
      return { status: "ok", payload: await boundedJson(response) };
    } catch {
      // A malformed, incomplete, or oversized payload is not delivery proof.
      return { status: "evidence_mismatch" };
    }
  };

  return {
    async inspect(candidate) {
      if (active) return { status: "carrier_unavailable" };
      const dispatchedAt = parseExplicitCarrierTimestamp(candidate?.dispatchedAt);
      if (!identifier(candidate?.orderReference) || !identifier(candidate?.tracking) ||
          !Number.isSafeInteger(candidate.expectedCodMinor) || candidate.expectedCodMinor < 0 || candidate.expectedCodMinor > 15_000_000 ||
          dispatchedAt === null || !Number.isSafeInteger(now()) || dispatchedAt.micros > BigInt(now()) * 1000n) return { status: "evidence_mismatch" };
      active = true;
      try {
        const parcel = await read("parcels", candidate.orderReference);
        if (parcel.status !== "ok") return parcel;
        const rows = completeRows(parcel.payload, 2);
        const row = rows?.[0];
        if (!row || rows?.length !== 1 || row.order_id !== candidate.orderReference ||
            row.tracking !== candidate.tracking || codMinorFromDzd(row.price) !== candidate.expectedCodMinor ||
            !(row.freeshipping === true || row.freeshipping === 1) || !isStatus(row.last_status)) return { status: "evidence_mismatch" };
        if (row.last_status !== delivered) return { status: "not_delivered" };

        const parcelEventTime = parseExplicitCarrierTimestamp(row.date_last_status);
        if (parcelEventTime === null || parcelEventTime.micros < dispatchedAt.micros || !Number.isSafeInteger(now()) || parcelEventTime.micros > BigInt(now()) * 1000n) return { status: "evidence_mismatch" };
        const history = await read("histories", candidate.tracking);
        if (history.status !== "ok") return history;
        const timeline = completeRows(history.payload, maxHistoryRows);
        if (!timeline?.length) return { status: "evidence_mismatch" };

        const observed = now();
        if (!Number.isSafeInteger(observed) || BigInt(observed) * 1000n < parcelEventTime.micros) return { status: "evidence_mismatch" };
        let latest: bigint | null = null, latestStatus: string | null = null, latestCount = 0, deliveredRows = 0;
        for (const event of timeline) {
          const stamp = parseExplicitCarrierTimestamp(event.date_status);
          if (event.tracking !== candidate.tracking || !isStatus(event.status) || stamp === null || stamp.micros > BigInt(observed) * 1000n)
            return { status: "evidence_mismatch" };
          if (event.status === delivered) deliveredRows++;
          if (latest === null || stamp.micros > latest) {
            latest = stamp.micros;
            latestStatus = event.status;
            latestCount = 1;
          } else if (stamp.micros === latest) latestCount++;
        }
        // A duplicated/tied final event, later return, or multiple delivered
        // history rows is ambiguous and stays in manual reconciliation.
        if (latest !== parcelEventTime.micros || latestStatus !== delivered || latestCount !== 1 || deliveredRows !== 1)
          return { status: "evidence_mismatch" };
        return { status: "verified", evidence: {
          tracking: candidate.tracking, orderReference: candidate.orderReference, codMinor: candidate.expectedCodMinor,
          parcelStatus: delivered, historyStatus: delivered, eventTime: parcelEventTime.iso,
          observedAt: new Date(observed).toISOString(),
        } };
      } catch {
        // Do not include a fetch exception, raw response, or recipient in logs.
        return { status: "carrier_unavailable" };
      } finally {
        active = false;
      }
    },
  };
};
