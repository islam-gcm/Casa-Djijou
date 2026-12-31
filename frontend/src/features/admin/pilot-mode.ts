/** Server-side read-only restrictions remain authoritative. A hosted pilot
 * only enables display/read controls, never the local rollback runner. */
export const clientDemoReadOnly = import.meta.env.DEV && import.meta.env.MODE === 'client-demo';
export const hostedSiteTestReadOnly = import.meta.env.PROD && import.meta.env.VITE_HOSTED_SITE_TEST_READ_ONLY === 'true';
export const hostedClientCatalogue = import.meta.env.PROD && import.meta.env.VITE_HOSTED_CLIENT_CATALOGUE === 'true';
export const hostedPublicPreview = import.meta.env.PROD && import.meta.env.VITE_HOSTED_PUBLIC_PREVIEW === 'true';
export const restrictedHostedAdmin = hostedSiteTestReadOnly || hostedClientCatalogue;
export const hostedPreviewAdmin = restrictedHostedAdmin || hostedPublicPreview;
export const siteTestReadOnly = hostedSiteTestReadOnly || clientDemoReadOnly || (import.meta.env.DEV && import.meta.env.VITE_SITE_TEST_READ_ONLY === 'true');
export const siteTestRollback = import.meta.env.DEV && siteTestReadOnly && import.meta.env.MODE === 'site-rollback';
