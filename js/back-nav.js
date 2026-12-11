// Back button / back gesture: steps up the page instead of leaving it.
//
//   open panel (★ / ⚙)            → close it
//   open connection (details)     → collapse it
//   pick in the graph             → clear it (all lit again)
//   below the graph (graph view)  → scroll to the graph
//   scrolled down                 → scroll to the top
//   at the top                    → leave as usual
//
// How: while there is somewhere to go back to, one extra history entry
// (state { homeApprox: true }) sits on top. Back pops it (popstate), we do
// one step, and push it again if another step remains.
// Browsers may skip an entry pushed without a tap since; every tap
// re-arms it, so in practice only two backs in a row without tapping
// can leave early.

import { $ } from "./dom.js";
import { GraphView } from "./graph-view.js";

const SCROLL_MIN_PX = 80; // less than this counts as "at the top"
const GRAPH_MARGIN_PX = 8;
const SETTLE_MAX_MS = 1500; // give up waiting for a smooth scroll

export const BackNav = (() => {
  const panels = () => [["saved-btn", "saved-panel"], ["settings", "places-panel"]]
    .filter(([, panel]) => !$(panel).hidden);

  // Cards with their leg details open.
  const openCards = () => [...document.querySelectorAll("#results > li")]
    .filter((li) => li.querySelector(":scope > .details")?.hidden === false);

  // Graph's top in page coordinates, when the graph is shown.
  function graphTop() {
    const g = $("graph");
    if (g.hidden || !g.firstChild) {
      return null;
    }
    return Math.max(0, g.getBoundingClientRect().top + window.scrollY - GRAPH_MARGIN_PX);
  }

  // Where one back step leads; null = nowhere, let the browser leave.
  function nextStep() {
    if (panels().length) {
      return { close: true };
    }
    if (openCards().length) {
      return { collapse: true };
    }
    if (GraphView.hasSelection()) {
      return { unpick: true };
    }
    const y = window.scrollY;
    const g = graphTop();
    if (g !== null && y > g + SCROLL_MIN_PX) {
      return { to: g };
    }
    return y > SCROLL_MIN_PX ? { to: 0 } : null;
  }

  const trapped = () => Boolean(history.state?.homeApprox);
  // Target of a running back-scroll: scroll events meanwhile don't re-arm
  // (halfway up is not "somewhere to go back to").
  let settling = null;

  function arm() {
    if (settling === null && !trapped() && nextStep()) {
      history.pushState({ homeApprox: true }, "");
    }
  }

  function onBack() {
    const step = nextStep();
    if (!step) {
      // Popped our entry at the top: nothing to do, the next back leaves.
      return;
    }
    if (step.close) {
      panels().forEach(([btn]) => $(btn).click());
      arm();
      return;
    }
    if (step.unpick) {
      // Its cards go away; the graph comes into view.
      GraphView.clear();
      const g = graphTop();
      if (g !== null && window.scrollY > g) {
        window.scrollTo({ top: g, behavior: "smooth" });
      }
      setTimeout(arm, 600);
      return;
    }
    if (step.collapse) {
      const cards = openCards();
      cards.forEach((li) => { li.querySelector(":scope > .details").hidden = true; });
      // Card top scrolled away above? Bring it back so you see what closed.
      const top = cards[0].getBoundingClientRect().top;
      if (top < 0) {
        window.scrollBy({ top: top - 8 });
      }
      arm();
      return;
    }
    settling = step.to;
    window.scrollTo({ top: step.to, behavior: "smooth" });
    // Another step left (graph → top)? Re-arm once the scroll is done.
    const started = Date.now();
    const wait = () => {
      if (Math.abs(window.scrollY - settling) > 2 && Date.now() - started < SETTLE_MAX_MS) {
        requestAnimationFrame(wait);
        return;
      }
      settling = null;
      arm();
    };
    requestAnimationFrame(wait);
  }

  let scrollQueued = false;
  function onScroll() {
    if (scrollQueued) {
      return;
    }
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      arm();
    });
  }

  function init() {
    // Else the browser jumps back to where the entry was pushed.
    history.scrollRestoration = "manual";
    window.addEventListener("popstate", onBack);
    window.addEventListener("scroll", onScroll, { passive: true });
    // A tap gives the entry user activation; panels opening need it armed.
    document.addEventListener("click", () => setTimeout(arm, 0), true);
  }

  return { init };
})();
