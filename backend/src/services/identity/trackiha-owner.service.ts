import type { TrackihaOwnerAuthenticator, TrackihaOwnerAuthResult } from "../../models/identity/trackiha-owner.model.js";

export type TrackihaOwnerAuthConfig = Readonly<{
  supabaseUrl: string;
  apiKey: string;
  storeId: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const maxResponseBytes = 128_000;
const maxTokenLength = 8192;

/** Shape check only. Supabase Auth, not this regex, verifies the token. */
export const isTrackihaAccessToken = (value: unknown): value is string =>
  typeof value === "string" && value.length <= maxTokenLength && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);

const parseBoundedJson = async (response: Response): Promise<unknown> => {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) throw new Error("Invalid auth response length");
  if (!response.body) throw new Error("Empty auth response");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        // Do not wait for an untrusted upstream to acknowledge cancellation.
        void reader.cancel().catch(() => undefined);
        throw new Error("Auth response exceeds size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown;
};

const configuredOrigin = (value: string): string | null => {
  try {
    const url = new URL(value);
    // The configured URL is server-owned; lock requests to its HTTPS origin.
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
};

/**
 * Verify an existing Trackiha access token with Supabase Auth and read a single
 * active owner membership using the SAME user's token and exact configured
 * store. No signup, token decoding trust, user metadata, or store provided by
 * the browser. Check again for every request; do not cache membership results.
 * Mutating DB operations must also check authorization in the transaction.
 */
export const createTrackihaOwnerAuthenticator = (
  config: TrackihaOwnerAuthConfig | undefined,
  fetcher: typeof fetch = fetch,
): TrackihaOwnerAuthenticator => {
  const origin = config && configuredOrigin(config.supabaseUrl);
  const apiKey = config?.apiKey;
  const storeId = config?.storeId.toLowerCase();
  const unavailable: TrackihaOwnerAuthResult = { status: "unavailable" };
  const unauthenticated: TrackihaOwnerAuthResult = { status: "unauthenticated" };
  const forbidden: TrackihaOwnerAuthResult = { status: "forbidden" };

  return async (accessToken) => {
    if (!isTrackihaAccessToken(accessToken) || accessToken === apiKey) return unauthenticated;
    if (!origin || !apiKey?.trim() || !isUuid(storeId)) return unavailable;
    try {
      const headers = { apikey: apiKey, Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
      const response = await fetcher(new URL("/auth/v1/user", origin), {
        method: "GET", redirect: "error", cache: "no-store", headers, signal: AbortSignal.timeout(5_000),
      });
      if (response.status === 401 || response.status === 403) return unauthenticated;
      if (!response.ok) return unavailable;
      const user = await parseBoundedJson(response);
      if (!object(user) || !isUuid(user.id)) return unavailable;
      if (user.role !== "authenticated" || user.aud !== "authenticated" || user.is_anonymous === true) return forbidden;
      const userId = user.id.toLowerCase();

      const membershipUrl = new URL("/rest/v1/store_members", origin);
      membershipUrl.searchParams.set("select", "store_id,user_id,role,active");
      membershipUrl.searchParams.set("store_id", `eq.${storeId}`);
      membershipUrl.searchParams.set("user_id", `eq.${userId}`);
      membershipUrl.searchParams.set("role", "eq.owner");
      membershipUrl.searchParams.set("active", "eq.true");
      membershipUrl.searchParams.set("limit", "2");
      const membershipResponse = await fetcher(membershipUrl, {
        method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5_000),
        headers: { ...headers, "Accept-Profile": "public" },
      });
      if (membershipResponse.status === 401) return unauthenticated;
      if (!membershipResponse.ok) return unavailable;
      const memberships = await parseBoundedJson(membershipResponse);
      if (!Array.isArray(memberships)) return unavailable;
      if (memberships.length !== 1) return forbidden;
      const membership: unknown = memberships[0];
      if (!object(membership) || !isUuid(membership.store_id) || !isUuid(membership.user_id) ||
        membership.store_id.toLowerCase() !== storeId || membership.user_id.toLowerCase() !== userId ||
        membership.role !== "owner" || membership.active !== true) return forbidden;
      return { status: "authorized", principal: Object.freeze({ userId, storeId, role: "owner" }) };
    } catch {
      // No upstream response, URL, token, or credentials leave this boundary.
      return unavailable;
    }
  };
};
