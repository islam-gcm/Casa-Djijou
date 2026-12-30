import { supportedLocales, type SupportedLocale } from "../../models/locale.model.js";
import type { CoreTransactionalEmailKind } from "../../models/email/email-outbox.model.js";
import type { BrevoTemplateKind, BrevoTransactionalTemplateIds, EmailTemplateDefinition } from "../../models/email/brevo-template-catalog.model.js";

export const transactionalTemplateKinds = ["account_verify", "password_reset", "guest_order_access", "order_placed"] as const satisfies readonly CoreTransactionalEmailKind[];
const marketingKinds = ["announcement", "sale"] as const;

type Copy = Readonly<{
  subject: string;
  heading: string;
  body: string;
  button?: string;
  note?: string;
}>;

const copy: Record<BrevoTemplateKind, Record<SupportedLocale, Copy>> = {
  account_verify: {
    fr: { subject: "Activez votre compte Casa Djijou", heading: "Bienvenue chez Casa Djijou", body: "Confirmez votre adresse e-mail pour activer votre compte.", button: "Activer mon compte", note: "Ce lien est temporaire et à usage unique. Si vous n’avez pas créé de compte, ignorez ce message." },
    ar: { subject: "تفعيل حسابك في Casa Djijou", heading: "مرحبًا بك في Casa Djijou", body: "أكّد عنوان بريدك الإلكتروني لتفعيل حسابك.", button: "تفعيل حسابي", note: "هذا الرابط مؤقت وصالح للاستخدام مرة واحدة. إذا لم تنشئ حسابًا، تجاهل هذه الرسالة." },
    en: { subject: "Activate your Casa Djijou account", heading: "Welcome to Casa Djijou", body: "Verify your email address to activate your account.", button: "Activate my account", note: "This link is temporary and can only be used once. If you did not create an account, ignore this message." },
  },
  password_reset: {
    fr: { subject: "Réinitialisez votre mot de passe Casa Djijou", heading: "Réinitialisation du mot de passe", body: "Utilisez le lien ci-dessous pour choisir un nouveau mot de passe.", button: "Réinitialiser mon mot de passe", note: "Ce lien est temporaire et à usage unique. Si vous n’avez pas demandé cette réinitialisation, ignorez ce message." },
    ar: { subject: "إعادة تعيين كلمة مرور Casa Djijou", heading: "إعادة تعيين كلمة المرور", body: "استخدم الرابط أدناه لاختيار كلمة مرور جديدة.", button: "إعادة تعيين كلمة المرور", note: "هذا الرابط مؤقت وصالح للاستخدام مرة واحدة. إذا لم تطلب إعادة التعيين، تجاهل هذه الرسالة." },
    en: { subject: "Reset your Casa Djijou password", heading: "Reset your password", body: "Use the link below to choose a new password.", button: "Reset my password", note: "This link is temporary and can only be used once. If you did not request a reset, ignore this message." },
  },
  guest_order_access: {
    fr: { subject: "Accédez au suivi de votre commande Casa Djijou", heading: "Suivi sécurisé de votre commande", body: "Confirmez votre adresse e-mail pour accéder au suivi de votre commande.", button: "Suivre ma commande", note: "Ce lien est temporaire et à usage unique. Ne le partagez pas. Si vous n’avez pas demandé cet accès, ignorez ce message." },
    ar: { subject: "متابعة طلبك من Casa Djijou", heading: "متابعة طلبك بأمان", body: "أكّد عنوان بريدك الإلكتروني للوصول إلى متابعة طلبك.", button: "متابعة طلبي", note: "هذا الرابط مؤقت وصالح للاستخدام مرة واحدة. لا تشاركه مع الآخرين. إذا لم تطلب هذا الوصول، تجاهل هذه الرسالة." },
    en: { subject: "Track your Casa Djijou order", heading: "Secure order tracking", body: "Verify your email address to access tracking for your order.", button: "Track my order", note: "This link is temporary and can only be used once. Do not share it. If you did not request access, ignore this message." },
  },
  order_placed: {
    fr: { subject: "Votre commande Casa Djijou a bien été reçue", heading: "Merci pour votre commande", body: "Nous avons reçu votre commande. Notre équipe vous contactera par téléphone pour la confirmer avant son expédition.", note: "Le paiement se fait à la livraison. Votre référence de commande ne permet pas à elle seule d’accéder au suivi privé." },
    ar: { subject: "تم استلام طلبك من Casa Djijou", heading: "شكرًا على طلبك", body: "لقد استلمنا طلبك. سيتواصل معك فريقنا هاتفيًا لتأكيده قبل إرساله.", note: "يتم الدفع عند الاستلام. لا يتيح رقم الطلب وحده الوصول إلى معلومات المتابعة الخاصة." },
    en: { subject: "We received your Casa Djijou order", heading: "Thank you for your order", body: "We received your order. Our team will call to confirm it before shipment.", note: "Payment is due on delivery. Your order reference alone does not provide access to private tracking." },
  },
  announcement: {
    fr: { subject: "Les actualités de Casa Djijou", heading: "Les nouvelles de Casa Djijou", body: "Découvrez les dernières nouvelles de notre boutique.", button: "Découvrir la boutique" },
    ar: { subject: "أخبار Casa Djijou", heading: "جديد Casa Djijou", body: "اكتشف آخر أخبار متجرنا.", button: "اكتشاف المتجر" },
    en: { subject: "News from Casa Djijou", heading: "What’s new at Casa Djijou", body: "Discover the latest news from our store.", button: "Explore the store" },
  },
  sale: {
    fr: { subject: "Les offres Casa Djijou", heading: "Nos offres du moment", body: "Découvrez les offres de notre boutique de linge de maison.", button: "Voir les offres", note: "Consultez la boutique pour les conditions et la disponibilité des offres." },
    ar: { subject: "عروض Casa Djijou", heading: "عروضنا الحالية", body: "اكتشف عروض متجرنا للأقمشة والمنسوجات المنزلية.", button: "عرض التخفيضات", note: "راجع المتجر للاطلاع على شروط العروض ومدى توفرها." },
    en: { subject: "Casa Djijou offers", heading: "Discover our offers", body: "Explore offers from our home textile store.", button: "View offers", note: "See the store for offer terms and availability." },
  },
};

const footer = {
  fr: { reference: "Référence de commande", total: "Total à payer à la livraison", unsubscribe: "Me désabonner", marketing: "Vous recevez ce message car vous avez choisi de recevoir nos actualités et offres." },
  ar: { reference: "رقم الطلب", total: "المبلغ الإجمالي عند الاستلام", unsubscribe: "إلغاء الاشتراك", marketing: "تصلك هذه الرسالة لأنك اخترت تلقي أخبارنا وعروضنا." },
  en: { reference: "Order reference", total: "Total due on delivery", unsubscribe: "Unsubscribe", marketing: "You received this email because you opted in to our news and offers." },
} as const;

const displayName: Record<BrevoTemplateKind, string> = {
  account_verify: "Account activation", password_reset: "Password reset", guest_order_access: "Guest order tracking", order_placed: "Order received", announcement: "Announcements", sale: "Sales and offers",
};

const param = (name: string): string => `{{ params.${name} }}`;
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const p = (value: string): string => `<p style="font-size:16px;line-height:1.65;margin:0 0 18px;color:#4a4540">${escapeHtml(value)}</p>`;

const createDefinition = (kind: BrevoTemplateKind, locale: SupportedLocale): EmailTemplateDefinition => {
  const content = copy[kind][locale];
  const labels = footer[locale];
  const marketing = kind === "announcement" || kind === "sale";
  const direction = locale === "ar" ? "rtl" : "ltr";
  const align = locale === "ar" ? "right" : "left";
  const requiredParams = marketing ? ["headline", "message", "shop_url"] : kind === "order_placed" ? ["order_reference", "total_dzd"] : ["action_url"];
  const button = content.button ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px"><tr><td style="background:#40372f;border-radius:6px"><a href="${param(marketing ? "shop_url" : "action_url")}" style="display:inline-block;padding:13px 22px;color:#fff;text-decoration:none;font-size:15px;font-weight:600">${escapeHtml(content.button)}</a></td></tr></table>` : "";
  const details = kind === "order_placed"
    ? `<div style="background:#f7f3ee;padding:16px;margin:0 0 24px"><p style="margin:0 0 10px">${escapeHtml(labels.reference)}: <strong dir="ltr">${param("order_reference")}</strong></p><p style="margin:0">${escapeHtml(labels.total)}: <strong dir="ltr">${param("total_dzd")} DZD</strong></p></div>`
    : marketing ? `<h2 style="font-size:20px;line-height:1.4;margin:0 0 12px">${param("headline")}</h2><p style="font-size:16px;line-height:1.65;margin:0 0 24px">${param("message")}</p>` : "";
  const note = content.note ? `<p style="font-size:13px;line-height:1.6;color:#6a645f;margin:0">${escapeHtml(content.note)}</p>` : "";
  const unsubscribe = marketing ? `<p style="margin:12px 0 0;font-size:12px;line-height:1.6">${escapeHtml(labels.marketing)}</p><p style="margin:8px 0 0"><a href="{{ unsubscribe }}" style="font-size:12px;color:#5e5147;text-decoration:underline">${escapeHtml(labels.unsubscribe)}</a></p>` : "";
  const htmlContent = `<!doctype html><html lang="${locale}" dir="${direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(content.subject)}</title></head><body style="margin:0;padding:0;background:#f4f1ed;font-family:Arial,Tahoma,sans-serif;color:#302920"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f1ed"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#fff;border-radius:8px" dir="${direction}"><tr><td style="padding:26px 30px 20px;text-align:center;border-bottom:1px solid #eae4dd"><strong style="font-size:22px;letter-spacing:1px;color:#40372f" dir="ltr">Casa Djijou</strong></td></tr><tr><td style="padding:32px 30px;text-align:${align}"><h1 style="font-size:26px;line-height:1.35;margin:0 0 20px;font-weight:600">${escapeHtml(content.heading)}</h1>${p(content.body)}${details}${button}${note}</td></tr><tr><td style="padding:20px 30px;text-align:center;color:#6a645f;background:#faf8f5;font-size:12px"><span dir="ltr">Casa Djijou</span>${unsubscribe}</td></tr></table></td></tr></table></body></html>`;
  const category = marketing ? "marketing" : "transactional";
  return Object.freeze({ kind, locale, category, name: `Casa Djijou - ${marketing ? "Marketing" : "Transactional"} - ${displayName[kind]} - ${locale.toUpperCase()} - v1`, tag: `casadjijou-${category}-v1`, subject: content.subject, htmlContent, requiredParams: Object.freeze(requiredParams) });
};

/** Marketing templates are design assets only, never events in the transactional outbox. */
export const brevoTemplateCatalog: readonly EmailTemplateDefinition[] = Object.freeze(
  [...transactionalTemplateKinds, ...marketingKinds].flatMap((kind) => supportedLocales.map((locale) => createDefinition(kind, locale))),
);

export const brevoTemplateEnvironmentKey = (kind: CoreTransactionalEmailKind, locale: SupportedLocale): string => `BREVO_TEMPLATE_${kind.toUpperCase()}_${locale.toUpperCase()}`;

/** Empty configuration is disabled; a partially populated or duplicate mapping fails closed. */
export const readBrevoTransactionalTemplateIds = (env: NodeJS.ProcessEnv): BrevoTransactionalTemplateIds | undefined => {
  const entries = transactionalTemplateKinds.flatMap((kind) => supportedLocales.map((locale) => ({ kind, locale, key: brevoTemplateEnvironmentKey(kind, locale) })));
  if (entries.every(({ key }) => !env[key]?.trim())) return undefined;
  const ids = new Set<number>();
  const mapping = {} as Record<CoreTransactionalEmailKind, Record<SupportedLocale, number>>;
  for (const kind of transactionalTemplateKinds) mapping[kind] = {} as Record<SupportedLocale, number>;
  for (const { kind, locale, key } of entries) {
    const value = env[key]?.trim();
    const id = Number(value);
    if (!value || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(id) || ids.has(id)) {
      throw new Error(`Invalid or duplicate Brevo template ID: ${key}`);
    }
    ids.add(id);
    mapping[kind][locale] = id;
  }
  for (const kind of transactionalTemplateKinds) Object.freeze(mapping[kind]);
  return Object.freeze(mapping);
};
