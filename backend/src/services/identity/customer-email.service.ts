/** Preserve aliases and dots. Restrict only the syntax this website can verify. */
export const normalizeCustomerEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(email) ||
      email.includes("..") || /\r|\n/.test(email)) return null;
  return email;
};
