// Journey graph: journeys that share a part (same vehicle between the same
// stops, or the same walk at the same time) are merged into one edge.
//
//   journeys                         graph
//   A: 🚶 ── T11 ─┐                  🚶 ── T11 ─┐
//   B: 🚶 ── S16 ─┤ S6 ──┬─ 🚶 ⌂     🚶 ── S16 ─┼═ S6 ═╤═ 🚶 ⌂
//   C: 🚶 ──────── S6 ──┘            🚶 ── S6 ──┘      └─ 759 ── 🚶 ⌂
//
// A ride boarded at different stops by different journeys is cut at every
// boarding and alighting stop of any of them, so the common stretch is one
// edge: S6 HB→Oerlikon (C only) + S6 Oerlikon→Dietlikon (A, B, C).
//
// Rows: journey i (in display order) gets row i; an edge sits on the row of
// the middle journey using it. All edges on row i belong to journey i, so
// they never overlap in time.

import { LegKind } from "./config.js";

export const EdgeKind = Object.freeze({ RIDE: "ride", WALK: "walk" });

const tripKey = (l) => `${l.line}#${l.tripId || l.dep.getTime()}`;

// Halts of a ride with times; without passes just its two ends.
function haltsOf(l) {
  const p = (l.passes || []).filter((x) => x.name);
  if (p.length >= 2 && p[0].name === l.from && p[p.length - 1].name === l.to) {
    return p.map((x, i) => ({
      name: x.name,
      dep: i === 0 ? l.dep : x.dep || x.arr,
      arr: i === p.length - 1 ? l.arr : x.arr || x.dep,
    }));
  }
  return [{ name: l.from, dep: l.dep, arr: l.dep }, { name: l.to, dep: l.arr, arr: l.arr }];
}

// Door-to-door pieces of one journey, in time order (short changes left out).
function piecesOf(j) {
  const out = [];
  if (j.walkStartMin) {
    out.push({ kind: EdgeKind.WALK, from: j.fromPlace, to: j.from, dep: j.start, arr: j.transitStart, place: "from" });
  }
  j.legs.forEach((l) => {
    if (l.kind === LegKind.RIDE) {
      out.push({ kind: EdgeKind.RIDE, leg: l });
    } else if (l.kind === LegKind.WALK) {
      out.push({ kind: EdgeKind.WALK, from: l.from, to: l.to, dep: l.dep, arr: l.arr });
    }
  });
  if (j.walkEndMin) {
    out.push({ kind: EdgeKind.WALK, from: j.to, to: j.toPlace, dep: j.transitEnd, arr: j.end, place: "to" });
  }
  return out;
}

export const JourneyGraph = (() => {
  // Stops where some journey gets on or off, per vehicle.
  function cutsByTrip(journeys) {
    const cuts = new Map();
    journeys.flatMap((j) => j.legs).filter((l) => l.kind === LegKind.RIDE).forEach((l) => {
      const set = cuts.get(tripKey(l)) || new Set();
      set.add(l.from).add(l.to);
      cuts.set(tripKey(l), set);
    });
    return cuts;
  }

  // A ride as edges between consecutive cut stops.
  function splitRide(l, cuts) {
    const halts = haltsOf(l);
    const at = halts.map((h, i) => i).filter((i) => i === 0 || i === halts.length - 1 || cuts.has(halts[i].name));
    return at.slice(1).map((k, n) => {
      const a = halts[at[n]];
      const b = halts[k];
      return {
        key: `R|${tripKey(l)}|${a.name}|${b.name}`,
        kind: EdgeKind.RIDE, line: l.line, headsign: l.headsign,
        from: a.name, to: b.name, dep: a.dep, arr: b.arr,
      };
    });
  }

  const walkEdge = (p) => ({
    key: `W|${p.from}|${p.to}|${p.dep.getTime()}|${p.arr.getTime()}`,
    kind: EdgeKind.WALK, from: p.from, to: p.to, dep: p.dep, arr: p.arr, place: p.place,
  });

  // Journeys sharing an edge stay next to each other: components in order of
  // their first journey, journeys inside keep their order.
  function order(journeys, paths) {
    const parent = journeys.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const owner = new Map();
    paths.forEach((keys, i) => keys.forEach((k) => {
      if (owner.has(k)) {
        parent[find(i)] = find(owner.get(k));
      } else {
        owner.set(k, i);
      }
    }));
    const groups = new Map();
    journeys.forEach((_, i) => {
      const r = find(i);
      groups.set(r, [...(groups.get(r) || []), i]);
    });
    return [...groups.values()].sort((a, b) => a[0] - b[0]);
  }

  // → { rows: [{ journey, group }], edges: [{ key, kind, line, from, to,
  //   dep, arr, row, journeys: [row…] }], paths: [[edge…] per row], groups }
  function build(journeys) {
    const cuts = cutsByTrip(journeys);
    const pathsIn = journeys.map((j) =>
      piecesOf(j).flatMap((p) => (p.kind === EdgeKind.RIDE ? splitRide(p.leg, cuts.get(tripKey(p.leg))) : [walkEdge(p)]))
    );
    const groups = order(journeys, pathsIn.map((p) => p.map((e) => e.key)));
    const seq = groups.flat();
    const rowOf = new Map(seq.map((i, row) => [i, row]));
    const edges = new Map();
    const paths = seq.map((i) => pathsIn[i].map((e) => {
      const known = edges.get(e.key) || { ...e, journeys: [] };
      known.journeys.push(rowOf.get(i));
      edges.set(e.key, known);
      return known;
    }));
    edges.forEach((e) => {
      const rows = [...new Set(e.journeys)].sort((a, b) => a - b);
      e.journeys = rows;
      e.row = rows[Math.floor((rows.length - 1) / 2)];
    });
    // Rows left empty (every part of that journey drawn on others) are
    // squeezed out: `lane` = drawing row, `row` = journey index.
    const usedRows = [...new Set([...edges.values()].map((e) => e.row))].sort((a, b) => a - b);
    const lineOf = new Map(usedRows.map((r, n) => [r, n]));
    const groupOfRow = seq.map((i) => groups.findIndex((g) => g.includes(i)));
    edges.forEach((e) => {
      e.lane = lineOf.get(e.row);
      e.laneGroup = groupOfRow[e.row];
    });
    return {
      lanes: usedRows.length,
      rows: seq.map((i, row) => ({ journey: journeys[i], group: groupOfRow[row] })),
      edges: [...edges.values()],
      paths,
      groups: groups.length,
    };
  }

  return { build };
})();
