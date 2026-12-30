import { ApiError } from '../../api/client';

export type VisibilityKind = 'source' | 'website';
type Envelope = { data?: unknown; error?: { code?: string }; request_id?: string };
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Calls the documented owner catalogue visibility contracts and rejects malformed success envelopes. */
export async function saveCatalogueVisibility(fetcher: Fetcher, token: string, kind: VisibilityKind, id: string, visible: boolean): Promise<void> {
  if (!id) throw new ApiError(0, 'INVALID_INPUT');
  const source = kind === 'source';
  let response: Response;
  try {
    response = await fetcher(source
      ? `/api/v1/admin/catalog/source-products/${encodeURIComponent(id)}/exclusion`
      : `/api/v1/admin/catalog/products/${encodeURIComponent(id)}/publication`, {
      method: source ? 'PUT' : 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      credentials: 'same-origin', cache: 'no-store',
      body: JSON.stringify(source ? { excluded: !visible } : { status: visible ? 'published' : 'draft' }),
    });
  } catch { throw new ApiError(0, 'NETWORK_UNAVAILABLE'); }
  let envelope: Envelope;
  try { envelope = await response.json() as Envelope; } catch { throw new ApiError(response.status, 'INVALID_RESPONSE'); }
  if (!response.ok || envelope.error) throw new ApiError(response.status, envelope.error?.code ?? 'REQUEST_FAILED', envelope.request_id);
  if (!envelope.data || typeof envelope.data !== 'object' || Array.isArray(envelope.data)) throw new ApiError(response.status, 'INVALID_RESPONSE', envelope.request_id);
  const result = envelope.data as Record<string, unknown>;
  if (result.status !== 'updated') throw new ApiError(response.status, 'INVALID_RESPONSE', envelope.request_id);
  if (source && (result.sourceProductId !== id || result.excluded !== !visible)) throw new ApiError(response.status, 'INVALID_RESPONSE', envelope.request_id);
}
