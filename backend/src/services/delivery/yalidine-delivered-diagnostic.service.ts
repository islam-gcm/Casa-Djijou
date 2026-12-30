import { parseExplicitCarrierTimestamp } from "./yalidine-delivery-status.service.js";

const origin = "https://api.yalidine.app";
const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,90}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const maxBytes = 1_000_000;
const maxEvents = 100;
const delivered = "Livr\u00e9";

type DateShape = {
  format: "explicit_utc_z" | "explicit_numeric_offset" | "naive_wall_time";
  separator: "T" | "space";
  fractionalDigits: number;
  offset: string | null;
} | { format: "invalid_or_unsupported" };
type ObservedDate = { shape: DateShape; micros: bigint | null; basis: "explicit" | "naive" | "invalid" };

/** Wall-clock coordinates are for comparing two naive strings ONLY. They are
 * never evidence of an instant and never infer a carrier or host timezone. */
const observeDate = (value: unknown): ObservedDate => {
  const invalid = { shape: { format: "invalid_or_unsupported" }, micros: null, basis: "invalid" } as const;
  if (typeof value !== "string") return invalid;
  const match = /^\d{4}-\d{2}-\d{2}([T ])\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!match) return invalid;
  const offset = match[3] ?? null;
  const parsed = parseExplicitCarrierTimestamp(offset === null ? `${value}Z` : value);
  if (parsed === null) return invalid;
  return {
    shape: { format: offset === null ? "naive_wall_time" : offset === "Z" ? "explicit_utc_z" : "explicit_numeric_offset",
      separator: match[1] === "T" ? "T" : "space", fractionalDigits: match[2]?.length ?? 0, offset },
    micros: parsed.micros, basis: offset === null ? "naive" : "explicit",
  };
};

type Failure = { result: "needs_review"; reason: "invalid_tracking" | "invalid_credentials" | "carrier_unavailable" | "rate_limited" | "incomplete_or_unmatched_parcel" | "incomplete_or_unmatched_history" | "malformed_response" };
type Summary = {
  result: "diagnostic_complete";
  parcelStatus: "delivered" | "not_delivered" | "unknown";
  parcelDateShape: DateShape;
  historyRows: number;
  deliveredHistoryRows: number;
  historyDateShapes: DateShape[];
  comparisonBasis: "explicit_instant" | "naive_wall_time_only" | "unavailable";
  finalHistoryStatus: "delivered" | "not_delivered" | "unknown";
  unambiguousFinalHistoryEvent: boolean;
  finalHistoryTimeMatchesParcel: boolean | null;
  timestampContractCompatible: boolean;
};
export type DeliveredDiagnostic = Failure | Summary;

const safeStatus = (status: unknown): Summary["parcelStatus"] => status === delivered ? "delivered" : typeof status === "string" && status.length > 0 && status.length <= 80 ? "not_delivered" : "unknown";

async function boundedJson(response: Response): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Response size invalid");
  }
  if (!response.body) throw new Error("Response missing");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new Error("Response exceeds limit"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown;
}

const completeExactRows = (payload: unknown, tracking: string, maximum: number): Record<string, unknown>[] | null => {
  if (!object(payload) || payload.has_more !== false || !Number.isSafeInteger(payload.total_data) || !Array.isArray(payload.data) ||
      payload.total_data !== payload.data.length || payload.data.length < 1 || payload.data.length > maximum ||
      !payload.data.every(row => object(row) && row.tracking === tracking)) return null;
  return payload.data;
};

type ReadResult = { status: "ok"; payload: unknown } | { status: "failed"; reason: "carrier_unavailable" | "rate_limited" | "malformed_response" };
type Wait = (milliseconds: number) => Promise<void>;
const sleep: Wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

/** One operator-authorized read-only sampling operation, never a sale proof.
 * At most 2 GETs, at least one second apart; no pagination, retries, third-party
 * origins, or redirects. Return only fixed statuses and timestamp shape facts,
 * never reference, actual date, raw provider response, recipient, COD or token. */
export async function inspectDeliveredParcelTimestamp(
  credentials: Readonly<{ apiId: string; apiToken: string }>, tracking: string,
  dependencies: { fetcher?: typeof fetch; wait?: Wait; now?: () => number } = {},
): Promise<DeliveredDiagnostic> {
  if (!identifier(tracking)) return { result: "needs_review", reason: "invalid_tracking" };
  if (!credentials.apiId?.trim() || !credentials.apiToken?.trim()) return { result: "needs_review", reason: "invalid_credentials" };
  const fetcher = dependencies.fetcher ?? fetch, wait = dependencies.wait ?? sleep, now = dependencies.now ?? Date.now;
  const headers = { "X-API-ID": credentials.apiId, "X-API-TOKEN": credentials.apiToken, Accept: "application/json" };
  const read = async (kind: "parcels" | "histories"): Promise<ReadResult> => {
    const url = new URL(`/v1/${kind}/`, origin);
    url.searchParams.set("tracking", tracking);
    url.searchParams.set("page_size", kind === "parcels" ? "2" : String(maxEvents));
    // The installed SDK documents field projections. Never request recipient or payment data.
    url.searchParams.set("fields", kind === "parcels" ? "tracking,last_status,date_last_status" : "tracking,status,date_status");
    let response: Response;
    try { response = await fetcher(url.href, { method: "GET", headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) }); }
    catch { return { status: "failed", reason: "carrier_unavailable" }; }
    if (!response.ok || response.redirected || (response.url && new URL(response.url).origin !== origin)) {
      await response.body?.cancel().catch(() => undefined);
      return { status: "failed", reason: response.status === 429 ? "rate_limited" : "carrier_unavailable" };
    }
    try { return { status: "ok", payload: await boundedJson(response) }; }
    catch { return { status: "failed", reason: "malformed_response" }; }
  };
  try {
    const parcelRead = await read("parcels");
    if (parcelRead.status === "failed") return { result: "needs_review", reason: parcelRead.reason };
    const parcels = completeExactRows(parcelRead.payload, tracking, 2);
    const parcel = parcels?.[0];
    if (!parcel || parcels.length !== 1) return { result: "needs_review", reason: "incomplete_or_unmatched_parcel" };
    await wait(1000);
    const historyRead = await read("histories");
    if (historyRead.status === "failed") return { result: "needs_review", reason: historyRead.reason };
    const history = completeExactRows(historyRead.payload, tracking, maxEvents);
    if (!history) return { result: "needs_review", reason: "incomplete_or_unmatched_history" };

    const parcelDate = observeDate(parcel.date_last_status), events = history.map(row => ({ status: safeStatus(row.status), date: observeDate(row.date_status) }));
    const dates = [parcelDate, ...events.map(event => event.date)];
    const comparisonBasis = dates.every(date => date.basis === "explicit") ? "explicit_instant" : dates.every(date => date.basis === "naive") ? "naive_wall_time_only" : "unavailable";
    let latestTime: bigint | null = null, latestCount = 0, latestStatus: Summary["finalHistoryStatus"] = "unknown";
    if (comparisonBasis !== "unavailable") {
      for (const event of events) {
        if (event.date.micros === null) continue;
        if (latestTime === null || event.date.micros > latestTime) {
          latestTime = event.date.micros; latestCount = 1; latestStatus = event.status;
        } else if (latestTime === event.date.micros) latestCount++;
      }
    }
    const uniqueShapes = [...new Map(events.map(event => [JSON.stringify(event.date.shape), event.date.shape])).values()];
    const parcelStatus = safeStatus(parcel.last_status), deliveredRows = events.filter(event => event.status === "delivered").length;
    const finalTimeMatches = latestTime === null || latestCount !== 1 ? null : latestTime === parcelDate.micros;
    const observed = now();
    const timestampContractCompatible = comparisonBasis === "explicit_instant" && parcelStatus === "delivered" && latestStatus === "delivered" &&
      latestCount === 1 && finalTimeMatches === true && deliveredRows === 1 && Number.isSafeInteger(observed) &&
      dates.every(date => date.micros !== null && date.micros <= BigInt(observed) * 1000n);
    return {
      result: "diagnostic_complete", parcelStatus, parcelDateShape: parcelDate.shape,
      historyRows: events.length, deliveredHistoryRows: deliveredRows, historyDateShapes: uniqueShapes, comparisonBasis,
      finalHistoryStatus: latestCount === 1 ? latestStatus : "unknown", unambiguousFinalHistoryEvent: latestCount === 1,
      finalHistoryTimeMatchesParcel: finalTimeMatches, timestampContractCompatible,
    };
  } catch { return { result: "needs_review", reason: "carrier_unavailable" }; }
}
