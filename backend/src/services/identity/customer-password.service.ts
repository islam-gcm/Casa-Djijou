import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// OWASP's scrypt baseline. Revisit cost after benchmarking the deployment host.
const N = 1 << 17;
const r = 8;
const p = 1;
const maxmem = 256 * 1024 * 1024;
const saltBytes = 16;
const keyBytes = 64;
const prefix = `scrypt$v1$${N}$${r}$${p}`;

export const validCustomerPassword = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const normalized = value.normalize("NFC");
  return [...normalized].length >= 8 && /[A-Z]/.test(normalized) && /[0-9]/.test(normalized) && Buffer.byteLength(normalized, "utf8") <= 1024;
};

const derive = (password: string, salt: Buffer): Promise<Buffer> => new Promise((resolve, reject) => {
  scrypt(password.normalize("NFC"), salt, keyBytes, { N, r, p, maxmem }, (error, key) => {
    if (error) reject(error);
    else resolve(key);
  });
});

/** Encodes only a salted password verifier; no password or reversible secret is stored. */
export const hashCustomerPassword = async (password: string): Promise<string> => {
  if (!validCustomerPassword(password)) throw new Error("Invalid customer password");
  const salt = randomBytes(saltBytes);
  const key = await derive(password, salt);
  return `${prefix}$${salt.toString("base64url")}$${key.toString("base64url")}`;
};

export const verifyCustomerPassword = async (password: unknown, encoded: unknown): Promise<boolean> => {
  if (typeof password !== "string" || Buffer.byteLength(password, "utf8") > 1024 || typeof encoded !== "string") return false;
  const fields = encoded.split("$");
  if (fields.length !== 7 || fields.slice(0, 5).join("$") !== prefix ||
      !/^[A-Za-z0-9_-]{22}$/.test(fields[5] ?? "") || !/^[A-Za-z0-9_-]{86}$/.test(fields[6] ?? "")) return false;
  const salt = Buffer.from(fields[5]!, "base64url");
  const expected = Buffer.from(fields[6]!, "base64url");
  if (salt.length !== saltBytes || expected.length !== keyBytes) return false;
  const actual = await derive(password, salt);
  return timingSafeEqual(actual, expected);
};
