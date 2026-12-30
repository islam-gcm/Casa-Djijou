import type { AutomaticDeliveryRepository, DeliveryCandidate } from "../../models/delivery/automatic-delivery-repository.model.js";
import type { DeliveryPollFailure, YalidineDeliveryPoller } from "./yalidine-delivery-status.service.js";

type PollDependencies = {
  repository: Pick<AutomaticDeliveryRepository, "claim" | "defer" | "recognize">;
  carrier: YalidineDeliveryPoller;
  // Never schedule merely because credentials are present. Startup must first
  // confirm the explicit environment switch and independent database gate.
  enabled?: boolean;
  onFailure?: () => void;
};
type TickResult = { nextDelayMs: number };
const normalIntervalMs = 30_000;
const idleIntervalMs = 60_000;
const failureIntervalMs = 60_000;
const delays: Record<Exclude<DeliveryPollFailure, "rate_limited">, number> = {
  not_delivered: 15 * 60,
  carrier_unavailable: 15 * 60,
  evidence_mismatch: 2 * 60 * 60,
};
const notifyFailure = (callback: (() => void) | undefined): void => {
  try { callback?.(); } catch { /* Notification must not break scheduling. */ }
};
const boundedCooldown = (value: number): number => Number.isFinite(value)
  ? Math.max(60, Math.min(86400, Math.ceil(value)))
  : 900;

/** Process at most one database-owned due claim. No raw carrier errors, tracking
 * values, or contact payloads are emitted to logs. DB lease/dedupe functions
 * remain authoritative for cross-process fencing and the financial posting. */
export const processNextAutomaticDelivery = async (dependencies: PollDependencies): Promise<TickResult> => {
  if (dependencies.enabled !== true) return { nextDelayMs: idleIntervalMs };
  let retryDelayMs = failureIntervalMs;
  try {
    const candidates = await dependencies.repository.claim(1);
    if (candidates.length > 1) throw new Error("Automatic delivery claim bound violated");
    const candidate: DeliveryCandidate | undefined = candidates[0];
    if (!candidate) return { nextDelayMs: idleIntervalMs };
    const result = await dependencies.carrier.inspect(candidate);
    if (result.status === "verified") {
      // No retry after an uncertain database outcome. A stale lease or
      // terminal order is benign; a later re-claim reconciles committed state.
      await dependencies.repository.recognize(candidate, result.evidence);
      return { nextDelayMs: normalIntervalMs };
    }
    const retrySeconds = result.status === "rate_limited"
      ? boundedCooldown(result.retrySeconds)
      : delays[result.status];
    retryDelayMs = result.status === "rate_limited" ? retrySeconds * 1000 : result.status === "carrier_unavailable" ? failureIntervalMs : normalIntervalMs;
    await dependencies.repository.defer(candidate, result.status, retrySeconds);
    return { nextDelayMs: retryDelayMs };
  } catch {
    // A database exception may mean recognition committed before its response
    // was lost. Never make assumptions or issue a second recognition write.
    // Lease expiry makes that candidate reclaimable only if it is still due.
    notifyFailure(dependencies.onFailure);
    return { nextDelayMs: retryDelayMs };
  }
};

/** One non-overlapping loop with graceful shutdown. Polls only the independently
 * enabled dedicated runtime. The single claim and store-wide DB cooldown
 * prevent different worker replicas from racing on distinct parcels. */
export const startAutomaticDeliveryWorker = (dependencies: PollDependencies) => {
  let running = dependencies.enabled === true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  const schedule = (delay: number) => {
    if (!running) return;
    timer = setTimeout(() => {
      timer = undefined;
      active = processNextAutomaticDelivery(dependencies)
        .then(({ nextDelayMs }) => { active = undefined; schedule(nextDelayMs); })
        .catch(() => { active = undefined; notifyFailure(dependencies.onFailure); schedule(failureIntervalMs); });
    }, delay);
    timer.unref();
  };
  schedule(normalIntervalMs);
  return { async stop() {
    running = false;
    if (timer) clearTimeout(timer);
    await active;
  } };
};