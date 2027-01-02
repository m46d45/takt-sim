import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const origin = "https://takt-sim.test";

interface MockRequest {
  url: string;
  method: string;
  mode: string;
}

interface WorkerEvent {
  request?: MockRequest;
  respondWith?: (response: Promise<Response>) => void;
  waitUntil?: (promise: Promise<unknown>) => void;
}

type WorkerListener = (event: WorkerEvent) => void;

function createWorker(fetcher: typeof fetch) {
  const listeners = new Map<string, WorkerListener>();
  const entries = new Map<string, Response>();
  const keyFor = (request: string | MockRequest) =>
    new URL(typeof request === "string" ? request : request.url, origin).href;
  const cache = {
    addAll: vi.fn(async () => undefined),
    put: vi.fn(async (request: string | MockRequest, response: Response) => {
      entries.set(keyFor(request), response.clone());
    }),
  };
  const cachesMock = {
    open: vi.fn(async () => cache),
    match: vi.fn(async (request: string | MockRequest) => entries.get(keyFor(request))),
    keys: vi.fn(async () => ["takt-sim-v4", "takt-sim-v5"]),
    delete: vi.fn(async () => true),
  };
  const selfMock = {
    location: { origin },
    addEventListener: (name: string, listener: WorkerListener) => listeners.set(name, listener),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  runInNewContext(source, { self: selfMock, caches: cachesMock, fetch: fetcher, URL, Promise, console });
  return { listeners, entries, cache, caches: cachesMock, self: selfMock };
}

function fetchResponse(worker: ReturnType<typeof createWorker>, request: MockRequest) {
  let response: Promise<Response> | undefined;
  const listener = worker.listeners.get("fetch");
  if (!listener) throw new Error("Service worker fetch handler was not registered.");
  listener({
    request,
    respondWith: (promise) => {
      response = promise;
    },
  });
  return response;
}

describe("service worker cache strategy", () => {
  it("installs cache v5 and prefers the network for navigations", async () => {
    const fetcher = vi.fn(async () => new Response("fresh-index"));
    const worker = createWorker(fetcher);
    worker.entries.set(`${origin}/`, new Response("stale-index"));

    let installPromise: Promise<unknown> | undefined;
    worker.listeners.get("install")?.({
      waitUntil: (promise) => {
        installPromise = promise;
      },
    });
    await installPromise;
    const response = await fetchResponse(worker, {
      url: `${origin}/`,
      method: "GET",
      mode: "navigate",
    });

    await expect(response?.text()).resolves.toBe("fresh-index");
    await expect(worker.entries.get(`${origin}/`)?.text()).resolves.toBe("fresh-index");
    expect(worker.caches.open).toHaveBeenCalledWith("takt-sim-v5");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("falls back to the cached index offline and serves cached hashed assets first", async () => {
    const fetcher = vi.fn(async () => {
      throw new TypeError("offline");
    });
    const worker = createWorker(fetcher);
    worker.entries.set(`${origin}/index.html`, new Response("offline-index"));
    const offlineResponse = await fetchResponse(worker, {
      url: `${origin}/index.html`,
      method: "GET",
      mode: "cors",
    });
    await expect(offlineResponse?.text()).resolves.toBe("offline-index");

    worker.entries.set(`${origin}/assets/app-a1b2.js`, new Response("cached-asset"));
    const callsBeforeAsset = fetcher.mock.calls.length;
    const assetResponse = await fetchResponse(worker, {
      url: `${origin}/assets/app-a1b2.js`,
      method: "GET",
      mode: "cors",
    });
    await expect(assetResponse?.text()).resolves.toBe("cached-asset");
    expect(fetcher).toHaveBeenCalledTimes(callsBeforeAsset);
  });

  it("does not intercept external statistics requests", () => {
    const worker = createWorker(vi.fn());
    const respondWith = vi.fn();
    worker.listeners.get("fetch")?.({
      request: {
        url: "https://abacus.jasoncameron.dev/hit/takt-sim-m46d45/simulations",
        method: "GET",
        mode: "cors",
      },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  });
});
