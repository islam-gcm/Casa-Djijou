# Casa Djijou deployment snapshot

Source-only hosting snapshot; do not add local environment files or production backups. Render starts in locked mode. The Cloudflare Pages root is frontend, build output dist. See the deployment instructions in the original project workspace. Do not activate commerce or connect production data from this snapshot without separate reviewed approval.

SEO: only the canonical public-preview build can enable indexing, with Cloudflare Pages production runtime CASA_SEO_INDEXING_ENABLED=true. It does not enable commercial operations. Verify robots.txt, sitemap.xml, raw metadata, API health and private noindex after redeploy. Submit sitemap.xml in the client-owned Google Search Console only after successful live checks.
