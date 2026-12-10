// API cache: an identical request within API_CACHE_MS is answered from memory.
// Run: npm test

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { loadApp, at, ride, conn } from "./load-app.mjs";

const trip = conn(ride("S", "8", "Wallisellen", [10, 2], "Zürich HB", [10, 13]));

describe("TransportApi cache", () => {
  test("same connections request twice: one call, same trips", async () => {
    const app = loadApp();
    app.setRoute(() => ({ connections: [trip] }));
    const a = await app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 0), "depart");
    const b = await app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 0), "depart");
    assert.equal(app.requests.length, 1);
    assert.equal(a[0].dep.getTime(), b[0].dep.getTime());
  });

  test("another time or stop: a new call", async () => {
    const app = loadApp();
    app.setRoute(() => ({ connections: [trip] }));
    await app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 0), "depart");
    await app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 1), "depart");
    await app.TransportApi.connections("Dietlikon", "Zürich HB", at(10, 0), "depart");
    assert.equal(app.requests.length, 3);
  });

  test("a failed request is not kept: asked again", async () => {
    const app = loadApp();
    let fail = true;
    app.setRoute(() => (fail ? { status: 429 } : { connections: [trip] }));
    await assert.rejects(app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 0), "depart"));
    fail = false;
    const [t] = await app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 0), "depart");
    assert.ok(t);
    assert.equal(app.requests.length, 2);
  });

  test("connections are asked with limit 12", async () => {
    const app = loadApp();
    app.setRoute(() => ({ connections: [trip] }));
    await app.TransportApi.connections("Wallisellen", "Zürich HB", at(10, 0), "depart");
    assert.equal(app.requests[0].params.get("limit"), "12");
  });
});
