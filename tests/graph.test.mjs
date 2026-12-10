// Journey graph: shared parts of journeys merged into one edge.
// Run: npm test

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { at, loadApp } from "./load-app.mjs";

const { JourneyGraph, EdgeKind } = loadApp();

// Ride leg; `halts` = [[name, [h, m]], ...] from boarding to alighting stop.
function ride(line, trip, halts) {
  const t = (i) => at(...halts[i][1]);
  return {
    kind: "ride", line, tripId: trip, headsign: halts[halts.length - 1][0],
    from: halts[0][0], to: halts[halts.length - 1][0], dep: t(0), arr: t(halts.length - 1),
    passes: halts.map(([name, hm]) => ({ name, arr: at(...hm), dep: at(...hm) })),
  };
}

// Journey from "Büro" to "Zuhause" with walks at both ends.
function journey(walkStart, legs, walkEnd) {
  const transitStart = legs[0].dep;
  const transitEnd = legs[legs.length - 1].arr;
  return {
    fromPlace: "Büro", toPlace: "Zuhause", from: legs[0].from, to: legs[legs.length - 1].to,
    walkStartMin: walkStart, walkEndMin: walkEnd, transitStart, transitEnd, legs,
    start: new Date(transitStart - walkStart * 60000), end: new Date(+transitEnd + walkEnd * 60000),
  };
}

const S6_HALTS = [["Zürich HB", [18, 1]], ["Zürich Oerlikon", [18, 8]], ["Wallisellen", [18, 13]], ["Dietlikon", [18, 17]]];
const s6From = (stop) => ride("S6", "S6-1801", S6_HALTS.slice(S6_HALTS.findIndex(([n]) => n === stop)));
// Results come from the vm realm: compare as plain JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));
const rides = (g) => g.edges.filter((e) => e.kind === EdgeKind.RIDE);

describe("JourneyGraph.build", () => {
  test("same train boarded at different stops: the common stretch is one edge", () => {
    const a = journey(9, [s6From("Zürich HB")], 6);
    const b = journey(3, [ride("T11", "T11-1750", [["Zürich, Bellevue", [17, 50]], ["Zürich Oerlikon", [18, 4]]]), s6From("Zürich Oerlikon")], 6);
    const g = JourneyGraph.build([a, b]);
    const s6 = rides(g).filter((e) => e.line === "S6");
    assert.deepEqual(plain(s6.map((e) => [e.from, e.to, e.journeys.length])), [
      ["Zürich HB", "Zürich Oerlikon", 1],
      ["Zürich Oerlikon", "Dietlikon", 2],
    ]);
    assert.equal(g.groups, 1);
    // Same walk home at the same time: merged too.
    assert.equal(g.edges.filter((e) => e.kind === EdgeKind.WALK && e.to === "Zuhause").length, 1);
  });

  test("same line, other trip: not merged, separate groups", () => {
    const a = journey(9, [s6From("Zürich HB")], 6);
    const later = ride("S6", "S6-1831", [["Zürich HB", [18, 31]], ["Dietlikon", [18, 47]]]);
    const g = JourneyGraph.build([a, journey(9, [later], 6)]);
    assert.equal(rides(g).length, 2);
    assert.equal(g.groups, 2);
  });

  test("a journey drawn entirely on other rows leaves no empty lane", () => {
    const bus = ride("759", "759-1820", [["Dietlikon", [18, 20]], ["Dietlikon, Hofwiesen", [18, 24]]]);
    const t11 = ride("T11", "T11-1750", [["Zürich, Bellevue", [17, 50]], ["Zürich Oerlikon", [18, 4]]]);
    const s16 = ride("S16", "S16-1754", [["Zürich Stadelhofen", [17, 54]], ["Zürich Oerlikon", [18, 2]]]);
    const g = JourneyGraph.build([
      journey(3, [t11, s6From("Zürich Oerlikon")], 6),
      journey(4, [s16, s6From("Zürich Oerlikon"), bus], 3),
      journey(9, [s6From("Zürich HB")], 6),
      journey(9, [s6From("Zürich HB"), bus], 3), // every part shared with rows 1 and 2
    ]);
    assert.equal(g.rows.length, 4);
    assert.equal(g.lanes, 3);
    assert.deepEqual(plain([...new Set(g.edges.map((e) => e.lane))].sort()), [0, 1, 2]);
  });

  test("each journey's path follows its edges in time order", () => {
    const b = journey(3, [ride("T11", "T11-1750", [["Zürich, Bellevue", [17, 50]], ["Zürich Oerlikon", [18, 4]]]), s6From("Zürich Oerlikon")], 6);
    const g = JourneyGraph.build([b]);
    const path = g.paths[0];
    assert.deepEqual(plain(path.map((e) => e.kind)), ["walk", "ride", "ride", "walk"]);
    path.slice(1).forEach((e, i) => assert.ok(e.dep >= path[i].arr));
  });
});
