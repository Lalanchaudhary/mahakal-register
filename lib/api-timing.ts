import { AsyncLocalStorage } from "node:async_hooks";
import { NextResponse } from "next/server";
import type { mongo } from "mongoose";

type Metrics = { connect: number; auth: number; query: number; serialize: number; total: number };
// The Mongo client can outlive a route bundle or a dev hot reload.
const shared = globalThis as typeof globalThis & { hisabTiming?: AsyncLocalStorage<Metrics> };
const storage = shared.hisabTiming ??= new AsyncLocalStorage<Metrics>();

export function timed<A extends unknown[], R extends Response>(handler: (...args: A) => Promise<R>) {
  return (...args: A) => storage.run({ connect: 0, auth: 0, query: 0, serialize: 0, total: 0 }, async () => {
    const start = performance.now();
    const response = await handler(...args);
    const metrics = storage.getStore()!;
    metrics.total = performance.now() - start;
    response.headers.set("Server-Timing", Object.entries(metrics).map(([key, ms]) => key + ";dur=" + ms.toFixed(2)).join(", "));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  });
}

export async function measure<T>(key: "auth" | "connect", work: () => PromiseLike<T>) {
  const start = performance.now();
  try { return await work(); }
  finally {
    const metrics = storage.getStore();
    if (metrics) metrics[key] += performance.now() - start;
  }
}

export function syncTime<T>(key: "auth" | "serialize", work: () => T) {
  const start = performance.now();
  try { return work(); }
  finally {
    const metrics = storage.getStore();
    if (metrics) metrics[key] += performance.now() - start;
  }
}

export function json<T>(body: T, init?: ResponseInit) {
  return syncTime("serialize", () => NextResponse.json(body, init));
}

// Commands can complete outside the initiating request's async context.
export function monitor(client: mongo.MongoClient) {
  const requests = new Map<number, Metrics>();
  client.on("commandStarted", event => {
    const metrics = storage.getStore();
    if (metrics) requests.set(event.requestId, metrics);
  });
  function finish(event: { requestId: number; duration: number }) {
    const metrics = requests.get(event.requestId);
    if (metrics) metrics.query += event.duration;
    requests.delete(event.requestId);
  }
  client.on("commandSucceeded", finish);
  client.on("commandFailed", finish);
}
