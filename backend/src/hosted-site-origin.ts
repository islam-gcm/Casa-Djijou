/** Two reviewed configuration choices; a running deployment accepts only the selected origin. */
export const isReviewedSiteOrigin = (value: unknown): value is "https://casa-djijou.pages.dev" | "https://casadjijou.com" =>
  value === "https://casa-djijou.pages.dev" || value === "https://casadjijou.com";
