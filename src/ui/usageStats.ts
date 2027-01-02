const API_ROOT = "https://abacus.jasoncameron.dev";
const NAMESPACE = "takt-sim-m46d45";
const VISIT_SESSION_KEY = `${NAMESPACE}-visit-counted`;
const REQUEST_TIMEOUT_MS = 5000;

export interface UsageStats {
  visits: number | null;
  simulations: number | null;
}

let visitAttemptedInMemory = false;

function isVitest(): boolean {
  return import.meta.env.MODE === "test";
}

function countedVisitInThisTab(): boolean {
  if (visitAttemptedInMemory) return true;
  try {
    visitAttemptedInMemory = sessionStorage.getItem(VISIT_SESSION_KEY) === "1";
  } catch {
    return false;
  }
  return visitAttemptedInMemory;
}

function markVisitCountedInThisTab(): void {
  visitAttemptedInMemory = true;
  try {
    sessionStorage.setItem(VISIT_SESSION_KEY, "1");
  } catch {
    // In-memory protection still prevents duplicate hits during this page load.
  }
}

function counterValue(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null || !("value" in payload)) return null;
  const value = payload.value;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function requestCounter(action: "get" | "hit", key: "visits" | "simulations", missingIsZero = false): Promise<number | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_ROOT}/${action}/${NAMESPACE}/${key}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (response.status === 404 && missingIsZero) return 0;
    if (!response.ok) return null;
    return counterValue(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function loadUsageStats(): Promise<UsageStats> {
  if (isVitest()) return { visits: null, simulations: null };

  let visitsRequest: Promise<number | null>;
  if (countedVisitInThisTab()) {
    visitsRequest = requestCounter("get", "visits");
  } else {
    markVisitCountedInThisTab();
    visitsRequest = requestCounter("hit", "visits");
  }

  const [visits, simulations] = await Promise.all([
    visitsRequest,
    requestCounter("get", "simulations", true),
  ]);
  return { visits, simulations };
}

export function incrementSimulationCount(): Promise<number | null> {
  if (isVitest()) return Promise.resolve(null);
  return requestCounter("hit", "simulations");
}
