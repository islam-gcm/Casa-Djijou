/** Trackiha stores product prices and sale amounts as numeric(12,2) DZD.
 * This boundary deliberately accepts database decimal text, not JS floats.
 */
const numeric12Scale2 = /^(?:0|[1-9]\d{0,9})(?:\.(\d{1,2}))?$/;
const maximumMinor = 999_999_999_999n;

export const parseTrackihaDzdMinor = (value: unknown): number | null => {
  if (typeof value !== "string") return null;
  const match = numeric12Scale2.exec(value);
  if (!match) return null;
  const [whole] = value.split(".");
  const minor = BigInt(whole!) * 100n + BigInt((match[1] ?? "").padEnd(2, "0") || "0");
  return minor <= maximumMinor ? Number(minor) : null;
};

export const formatTrackihaDzdMinor = (value: unknown): string | null => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  const minor = BigInt(value);
  if (minor > maximumMinor) return null;
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, "0")}`;
};
