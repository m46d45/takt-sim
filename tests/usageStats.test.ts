import { afterEach, describe, expect, it, vi } from "vitest";
import { incrementSimulationCount, loadUsageStats } from "../src/ui/usageStats";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("statistik penggunaan", () => {
  it("tidak melakukan fetch saat Vitest berjalan", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(loadUsageStats()).resolves.toEqual({ visits: null, simulations: null });
    await expect(incrementSimulationCount()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tidak menggandakan hitungan kunjungan saat muat ulang dalam sesi tab yang sama", async () => {
    vi.stubEnv("MODE", "production");
    const storage = createMemoryStorage();
    vi.stubGlobal("sessionStorage", storage);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/hit/takt-sim-m46d45/visits")) return jsonResponse({ value: 12 });
      if (url.endsWith("/get/takt-sim-m46d45/visits")) return jsonResponse({ value: 12 });
      if (url.endsWith("/get/takt-sim-m46d45/simulations")) return jsonResponse({ value: 5 });
      if (url.endsWith("/hit/takt-sim-m46d45/simulations")) return jsonResponse({ value: 6 });
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    vi.resetModules();
    const firstLoad = await import("../src/ui/usageStats");
    await expect(firstLoad.loadUsageStats()).resolves.toEqual({ visits: 12, simulations: 5 });
    expect(storage.getItem("takt-sim-m46d45-visit-counted")).toBe("1");

    // Simulasikan muat ulang halaman: state memori bersih, sessionStorage tetap tersimpan.
    vi.resetModules();
    const reloaded = await import("../src/ui/usageStats");
    await expect(reloaded.loadUsageStats()).resolves.toEqual({ visits: 12, simulations: 5 });

    const requestedUrls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requestedUrls.filter((url) => url.endsWith("/hit/takt-sim-m46d45/visits"))).toHaveLength(1);
    expect(requestedUrls.filter((url) => url.endsWith("/get/takt-sim-m46d45/visits"))).toHaveLength(1);

    await expect(reloaded.incrementSimulationCount()).resolves.toBe(6);
  });

  it("aman saat offline, error server, payload rusak, atau counter simulasi 404", async () => {
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("sessionStorage", createMemoryStorage());

    const offlineFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", offlineFetch);

    vi.resetModules();
    const offlineMod = await import("../src/ui/usageStats");
    await expect(offlineMod.loadUsageStats()).resolves.toEqual({ visits: null, simulations: null });
    await expect(offlineMod.incrementSimulationCount()).resolves.toBeNull();

    // 404 untuk simulations dianggap 0; HTML non-JSON fallback menjadi null tanpa melempar error.
    vi.stubGlobal("sessionStorage", createMemoryStorage());
    const mixedFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/hit/takt-sim-m46d45/visits")) {
        return new Response("<!doctype html>", { status: 200, headers: { "Content-Type": "text/html" } });
      }
      if (url.endsWith("/get/takt-sim-m46d45/simulations")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response("Server Error", { status: 500 });
    });
    vi.stubGlobal("fetch", mixedFetch);

    vi.resetModules();
    const mixedMod = await import("../src/ui/usageStats");
    await expect(mixedMod.loadUsageStats()).resolves.toEqual({ visits: null, simulations: 0 });
    await expect(mixedMod.incrementSimulationCount()).resolves.toBeNull();
  });

  it("menghilangkan kredensial dan referrer, lalu membatalkan fetch yang melewati timeout", async () => {
    vi.stubEnv("MODE", "production");
    vi.stubGlobal("sessionStorage", createMemoryStorage());
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    vi.resetModules();
    const usageStats = await import("../src/ui/usageStats");
    const request = usageStats.incrementSimulationCount();
    const options = fetchMock.mock.calls[0]?.[1];
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://abacus.jasoncameron.dev/hit/takt-sim-m46d45/simulations",
    );
    expect(options).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      method: "GET",
      cache: "no-store",
    });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(request).resolves.toBeNull();
    expect(signal?.aborted).toBe(true);
  });
});
