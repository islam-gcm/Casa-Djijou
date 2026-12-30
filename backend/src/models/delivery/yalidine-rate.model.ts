/** Read-only provider boundary. The released SDK has no fees.calculate method. */
export type YalidineHttpReader = {
  get<T = unknown>(endpoint: string): Promise<{ data: T }>;
};

export type YalidineRateRoute = Readonly<{
  fromWilayaCode: number;
  toWilayaCode: number;
  toCommuneCode: number;
}>;

/** A carrier base tariff, not a final customer quote or a promise of service coverage. */
export type YalidineBaseRates = Readonly<{
  source: "yalidine";
  route: YalidineRateRoute;
  expressHomeMinor: number | null;
  expressDeskMinor: number | null;
  fetchedAt: string;
  finalFeeVerified: false;
}>;

export type YalidineRateReadResult =
  | { status: "available"; rates: YalidineBaseRates }
  | { status: "unavailable"; reason: "INVALID_ROUTE" | "PROVIDER_UNAVAILABLE" | "INVALID_RESPONSE" | "UNKNOWN_COMMUNE" };
