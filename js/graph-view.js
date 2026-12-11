// Graph view: all shown journeys as one picture, shared parts drawn once.
//
//          17:50    18:00    18:10    18:20
//   36' 17:50 ···▮T11▮▮▮▮▮▮▮┐ Oerlikon
//   34' 17:48 ···▮S16▮▮▮▮▮▮▮┼▬▬▬S6▬▬▬▬┬··· 18:22
//   33' 17:49 ··▮S6▮▮▮▮▮▮▮▮▮┘          └▮759▮··· 18:27
//
// Thicker bar = more journeys use it. Tap a bar or a start: those
// journeys are highlighted and shown as cards under the graph.

import { MS_PER_MIN, VIEW_KEY, View } from "./config.js";
import { EdgeKind, JourneyGraph } from "./graph.js";
import { Planner } from "./planner.js";
import { hhmm, minutes } from "./dom.js";
import { durColor } from "./journey-view.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const ROW_H = 40;
const GROUP_GAP = 14;
const PAD_TOP = 24;
const PAD_LEFT = 88;
const PAD_RIGHT = 48;
const BAR_H = 12;
const BAR_GROW = 3; // px more per extra journey on the bar
const BAR_GROW_MAX = 4;
const MIN_PX_PER_MIN = 4;
const LABEL_GAP = 4;

const el = (name, attrs = {}, text) => {
  const n = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, String(v)));
  if (text !== undefined) {
    n.textContent = text;
  }
  return n;
};

export const GraphView = (() => {
  let view = localStorage.getItem(VIEW_KEY) === View.GRAPH ? View.GRAPH : View.LIST;
  let selected = null; // edge key or "start:<row>"
  let tapped = false; // this render comes from a tap (cards get scrolled to)
  let last = null; // arguments of the last render, for clear()

  const current = () => view;
  function set(v) {
    view = v;
    selected = null;
    localStorage.setItem(VIEW_KEY, v);
  }

  function ticksEvery(pxPerMin) {
    return [5, 10, 15, 30, 60].find((m) => m * pxPerMin >= 48) || 60;
  }

  // Renders into `box`; onSelect(journeys, tapped) gets the picked journeys
  // (none when nothing is picked) for the cards below; `tapped` when a tap
  // in the graph caused it.
  function render(box, journeys, scale, onSelect) {
    last = [box, journeys, scale, onSelect];
    box.replaceChildren();
    if (!journeys.length) {
      onSelect([]);
      return;
    }
    const g = JourneyGraph.build(journeys);
    const t0 = Math.min(...journeys.map((j) => j.start));
    const t1 = Math.max(...journeys.map((j) => j.end));
    const spanMin = Math.max(1, (t1 - t0) / MS_PER_MIN);
    const avail = Math.max(240, (box.clientWidth || 600) - PAD_LEFT - PAD_RIGHT);
    const pxPerMin = Math.max(MIN_PX_PER_MIN, avail / spanMin);
    const width = PAD_LEFT + spanMin * pxPerMin + PAD_RIGHT;
    const x = (t) => PAD_LEFT + ((t - t0) / MS_PER_MIN) * pxPerMin;
    const y = (e) => PAD_TOP + e.laneGroup * GROUP_GAP + e.lane * ROW_H + ROW_H * 0.6;
    const height = PAD_TOP + (g.groups - 1) * GROUP_GAP + g.lanes * ROW_H + ROW_H * 0.1;

    const svg = el("svg", { width, height, viewBox: `0 0 ${width} ${height}`, class: "graph", role: "img" });
    svg.append(el("title", {}, `${journeys.length} Verbindungen`));

    // Which edges/rows are lit by the current pick.
    const edgeByKey = new Map(g.edges.map((e) => [e.key, e]));
    let litRows = null;
    if (selected?.startsWith("start:")) {
      litRows = new Set(selected.slice(6).split(",").map(Number));
    } else if (selected && edgeByKey.has(selected)) {
      litRows = new Set(edgeByKey.get(selected).journeys);
    } else {
      selected = null;
    }
    const lit = (rows) => !litRows || rows.some((r) => litRows.has(r));
    const pick = (key) => (e) => {
      e.stopPropagation();
      selected = selected === key ? null : key;
      tapped = true;
      render(box, journeys, scale, onSelect);
    };

    // Time axis: ticks and faint lines, red line for now.
    const axis = el("g", { class: "axis" });
    const every = ticksEvery(pxPerMin) * MS_PER_MIN;
    for (let t = Math.ceil(t0 / every) * every; t <= t1; t += every) {
      axis.append(
        el("line", { x1: x(t), x2: x(t), y1: PAD_TOP - 6, y2: height, class: "g-grid" }),
        el("text", { x: x(t), y: PAD_TOP - 10, class: "g-tick" }, hhmm(new Date(t)))
      );
    }
    const now = Date.now();
    if (now > t0 && now < t1) {
      axis.append(el("line", { x1: x(now), x2: x(now), y1: PAD_TOP - 6, y2: height, class: "g-now" }));
    }
    svg.append(axis);

    // Connectors between consecutive edges of a journey: wait on the same
    // row, curve when the next edge sits on another row.
    const links = el("g", { class: "links" });
    const seen = new Set();
    g.paths.forEach((path, row) => path.slice(1).forEach((b, i) => {
      const a = path[i];
      const key = `${a.key}>${b.key}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      const xa = x(a.arr);
      const xb = x(b.dep);
      const ya = y(a);
      const yb = y(b);
      const cls = `g-link${lit([row, ...a.journeys.filter((r) => b.journeys.includes(r))]) ? "" : " g-dim"}`;
      if (ya === yb) {
        if (xb - xa > 1) {
          links.append(el("line", { x1: xa, x2: xb, y1: ya, y2: yb, class: `${cls} g-wait` }));
        }
        return;
      }
      const d = Math.max(10, (xb - xa) / 2);
      links.append(el("path", { d: `M${xa},${ya} C${xa + d},${ya} ${xb - d},${yb} ${xb},${yb}`, class: cls }));
    }));
    svg.append(links);

    // Edges: rides as bars (thicker when shared), walks dotted.
    const bars = el("g", { class: "edges" });
    const labels = [];
    g.edges.forEach((e) => {
      const x1 = x(e.dep);
      const x2 = Math.max(x(e.arr), x1 + 2);
      const yy = y(e);
      const n = e.journeys.length;
      const grp = el("g", { class: `g-edge ${e.kind}${lit(e.journeys) ? "" : " g-dim"}${selected === e.key ? " g-on" : ""}` });
      const who = `${n} Verbindung${n === 1 ? "" : "en"}`;
      if (e.kind === EdgeKind.RIDE) {
        const h = BAR_H + Math.min(n - 1, BAR_GROW_MAX) * BAR_GROW;
        grp.append(
          el("title", {}, `${e.line} → ${e.headsign}\n${hhmm(e.dep)} ${e.from}\n${hhmm(e.arr)} ${e.to}\n${who}`),
          el("rect", { x: x1, y: yy - h / 2, width: x2 - x1, height: h, rx: 3, class: "g-bar" })
        );
        const t = el("text", { x: x1 + 4, y: yy + 4, class: "g-line" }, e.line);
        grp.append(t);
        labels.push({ node: t, x1, x2, inside: true });
      } else {
        grp.append(
          el("title", {}, `Fussweg ${minutes(e.dep, e.arr)} Min.\n${e.from} → ${e.to}\n${who}`),
          el("line", { x1, x2, y1: yy, y2: yy, class: "g-walk" })
        );
      }
      // Hit area: bars are thin for fingers.
      grp.append(el("rect", { x: x1 - 2, y: yy - ROW_H / 2, width: x2 - x1 + 4, height: ROW_H, class: "g-hit" }));
      grp.addEventListener("click", pick(e.key));
      bars.append(grp);
    });
    svg.append(bars);

    // Stop names above where each edge starts (place names left out: the
    // start/end labels stand for them); last stop at the end of a ride.
    const names = el("g", { class: "stops" });
    const named = new Set();
    const stopName = (name, at, e, anchor) => {
      const key = `${e.lane}|${name}`;
      if (named.has(key)) {
        return;
      }
      named.add(key);
      const t = el("text", { x: at, y: y(e) - BAR_H / 2 - 5, class: "g-stop", "text-anchor": anchor },
        Planner.shortName(name));
      t.dataset.abbr = Planner.stopAbbr(name);
      t.append(el("title", {}, name));
      names.append(t);
    };
    g.edges.forEach((e) => {
      if (e.place !== "from") {
        stopName(e.from, x(e.dep), e, "start");
      }
    });
    g.paths.forEach((path) => {
      const last = path[path.length - 1];
      if (last.kind === EdgeKind.RIDE) {
        stopName(last.to, x(last.arr), last, "end");
      }
    });
    svg.append(names);

    // Start: "36' 17:46" left of the first edge (range if it is shared);
    // end: arrival time right of the last edge.
    const ends = el("g", { class: "ends" });
    const byFirst = new Map();
    const byLast = new Map();
    g.paths.forEach((path, row) => {
      byFirst.set(path[0], [...(byFirst.get(path[0]) || []), row]);
      byLast.set(path[path.length - 1], [...(byLast.get(path[path.length - 1]) || []), row]);
    });
    byFirst.forEach((rows, e) => {
      const js = rows.map((r) => g.rows[r].journey);
      const durs = js.map((j) => minutes(j.start, j.end));
      const lo = Math.min(...durs);
      const hi = Math.max(...durs);
      const xs = x(e.dep);
      const yy = y(e);
      const grp = el("g", { class: `g-start${lit(rows) ? "" : " g-dim"}` });
      // Departure of the first ride; the walk to it in green underneath.
      //   17:55
      //    +9'
      const time = el("text", { x: xs - 6, y: yy + 5, class: "g-time", "text-anchor": "end" }, hhmm(js[0].transitStart));
      const walk = js[0].walkStartMin
        ? [el("text", { x: xs - 6, y: yy + 17, class: "g-walkmin", "text-anchor": "end" }, `+${js[0].walkStartMin}'`)]
        : [];
      walk.forEach((w) => w.append(el("title", {}, `${js[0].walkStartMin} Min. Fussweg, los um ${hhmm(js[0].start)}`)));
      const pillW = lo === hi ? 30 : 46;
      const pillX = xs - 6 - 40 - pillW;
      grp.append(
        el("rect", { x: pillX, y: yy - 9, width: pillW, height: 18, rx: 9, style: `fill:${durColor(lo, scale.best, scale.worst)}` }),
        el("text", { x: pillX + pillW / 2, y: yy + 4, class: "g-dur", "text-anchor": "middle" }, lo === hi ? `${lo}'` : `${lo}–${hi}'`),
        time,
        ...walk,
        el("rect", { x: pillX, y: yy - ROW_H / 2, width: xs - pillX, height: ROW_H, class: "g-hit" })
      );
      grp.addEventListener("click", pick(`start:${rows.join(",")}`));
      ends.append(grp);
    });
    byLast.forEach((rows, e) => {
      ends.append(el("text", { x: x(e.arr) + 6, y: y(e) + 5, class: `g-time end${lit(rows) ? "" : " g-dim"}` }, hhmm(e.arr)));
    });
    svg.append(ends);

    svg.addEventListener("click", () => {
      if (selected) {
        selected = null;
        render(box, journeys, scale, onSelect);
      }
    });

    const scroller = document.createElement("div");
    scroller.className = "graph-scroll";
    scroller.append(svg);
    box.append(scroller);
    fit(labels, names);

    const picked = litRows ? [...litRows].sort((a, b) => a - b).map((r) => g.rows[r].journey) : [];
    onSelect(picked, tapped);
    tapped = false;
  }

  // After layout: line names that don't fit go above-left of their bar;
  // overlapping stop names on a row fall back to the abbreviation, then hide.
  function fit(labels, names) {
    labels.forEach(({ node, x1, x2 }) => {
      if (node.getComputedTextLength() + 8 > x2 - x1) {
        node.classList.add("g-out");
        node.setAttribute("x", String(x1));
        node.setAttribute("y", String(Number(node.getAttribute("y")) + BAR_H + 4));
      }
    });
    const rows = new Map();
    [...names.children].forEach((t) => {
      const yy = t.getAttribute("y");
      rows.set(yy, [...(rows.get(yy) || []), t]);
    });
    const span = (t) => {
      const w = t.getComputedTextLength();
      const xx = Number(t.getAttribute("x"));
      return t.getAttribute("text-anchor") === "end" ? [xx - w, xx] : [xx, xx + w];
    };
    rows.forEach((list) => {
      list.sort((a, b) => span(a)[0] - span(b)[0]);
      let end = -Infinity;
      list.forEach((t) => {
        if (span(t)[0] < end + LABEL_GAP) {
          t.firstChild.textContent = t.dataset.abbr;
        }
        if (span(t)[0] < end + LABEL_GAP) {
          t.style.display = "none";
          return;
        }
        end = span(t)[1];
      });
    });
  }

  // Something picked (others greyed out)? clear() lights all again.
  const hasSelection = () => view === View.GRAPH && selected !== null && Boolean(last?.[0].firstChild);
  function clear() {
    selected = null;
    if (last) {
      render(...last);
    }
  }

  return { current, set, render, hasSelection, clear };
})();
