/** Local pilot only. Server-side read-only restrictions remain authoritative. */
export const clientDemoReadOnly = import.meta.env.DEV && import.meta.env.MODE === 'client-demo';
export const siteTestReadOnly = clientDemoReadOnly || (import.meta.env.DEV && import.meta.env.VITE_SITE_TEST_READ_ONLY === 'true');
export const siteTestRollback = siteTestReadOnly && import.meta.env.MODE === 'site-rollback';
