// Keep these browser checks aligned with the authoritative checkout carrier
// and customer email validators in the API. Quotes do not use these values.
export function normalizeCheckoutName(value: string): string | null {
  const name = value.trim();
  if (!name || name.length > 160 || /[\u0000-\u001f\u007f\p{N}]/u.test(name)) return null;
  const [given, ...family] = name.split(/\s+/);
  const surname = family.join(' ');
  if (!given || given.length > 80 || !surname || surname.length > 80 || !/\p{L}/u.test(given) || !/\p{L}/u.test(surname)) return null;
  return `${given} ${surname}`;
}

/** Accept the usual local notation and normalize to international +213. */
export function normalizeAlgerianMobile(value: string): string | null {
  const phone = value.trim();
  if (phone.length > 32 || !/^\+?[0-9 ()-]+$/.test(phone)) return null;
  const digits = phone.replace(/[ ()-]/g, '');
  if (/^0[567]\d{8}$/.test(digits)) return `+213${digits.slice(1)}`;
  if (/^(?:\+213|00213)[567]\d{8}$/.test(digits)) return `+213${digits.slice(-9)}`;
  return null;
}

export function normalizeCheckoutEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(email) && !email.includes('..') ? email : null;
}

export function checkoutContact(name: string, email: string, phone: string) {
  const normalizedName = normalizeCheckoutName(name);
  const normalizedEmail = normalizeCheckoutEmail(email);
  const normalizedPhone = normalizeAlgerianMobile(phone);
  return normalizedName && normalizedEmail && normalizedPhone
    ? {name: normalizedName, email: normalizedEmail, phone: normalizedPhone}
    : null;
}
