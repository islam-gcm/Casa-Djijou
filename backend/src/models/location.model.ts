export type EffectivePeriod = {
  valid_from: string;
  valid_until: string | null;
};

export type WilayaRecord = EffectivePeriod & {
  id: string;
  store_id: string;
  dataset_version_id: string;
};

export type CommuneRecord = EffectivePeriod & {
  id: string;
  store_id: string;
  wilaya_id: string;
  dataset_version_id: string;
};

export type LocationDataset = EffectivePeriod & {
  id: string;
  store_id: string;
  status: "draft" | "verified" | "superseded";
  wilayas: WilayaRecord[];
  communes: CommuneRecord[];
};

export type GeographyPairResult =
  | { valid: true }
  | {
      valid: false;
      reason:
        | "INVALID_DATE"
        | "STORE_MISMATCH"
        | "DATASET_NOT_VERIFIED"
        | "DATASET_NOT_EFFECTIVE"
        | "UNKNOWN_WILAYA"
        | "WILAYA_VERSION_MISMATCH"
        | "WILAYA_NOT_EFFECTIVE"
        | "UNKNOWN_COMMUNE"
        | "COMMUNE_VERSION_MISMATCH"
        | "COMMUNE_WILAYA_MISMATCH"
        | "COMMUNE_NOT_EFFECTIVE";
    };

/**
 * Checks geographic identity and date validity only. A valid pair does not
 * mean that the merchant or carrier offers delivery to that location.
 */
export function validateGeographyPair(
  dataset: LocationDataset,
  requestedStoreId: string,
  wilayaId: string,
  communeId: string,
  asOfDate: string,
): GeographyPairResult {
  if (!isDate(asOfDate)) return { valid: false, reason: "INVALID_DATE" };
  if (dataset.store_id !== requestedStoreId) return { valid: false, reason: "STORE_MISMATCH" };
  if (dataset.status !== "verified") return { valid: false, reason: "DATASET_NOT_VERIFIED" };
  if (!isEffective(dataset, asOfDate)) return { valid: false, reason: "DATASET_NOT_EFFECTIVE" };

  const wilaya = dataset.wilayas.find((candidate) => candidate.id === wilayaId);
  if (!wilaya) return { valid: false, reason: "UNKNOWN_WILAYA" };
  if (wilaya.store_id !== requestedStoreId) return { valid: false, reason: "STORE_MISMATCH" };
  if (wilaya.dataset_version_id !== dataset.id) return { valid: false, reason: "WILAYA_VERSION_MISMATCH" };
  if (!isEffective(wilaya, asOfDate)) return { valid: false, reason: "WILAYA_NOT_EFFECTIVE" };

  const commune = dataset.communes.find((candidate) => candidate.id === communeId);
  if (!commune) return { valid: false, reason: "UNKNOWN_COMMUNE" };
  if (commune.store_id !== requestedStoreId) return { valid: false, reason: "STORE_MISMATCH" };
  if (commune.dataset_version_id !== dataset.id) {
    return { valid: false, reason: "COMMUNE_VERSION_MISMATCH" };
  }
  if (commune.wilaya_id !== wilaya.id) return { valid: false, reason: "COMMUNE_WILAYA_MISMATCH" };
  if (!isEffective(commune, asOfDate)) return { valid: false, reason: "COMMUNE_NOT_EFFECTIVE" };

  return { valid: true };
}

function isEffective(period: EffectivePeriod, date: string): boolean {
  return period.valid_from <= date && (period.valid_until === null || date < period.valid_until);
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
