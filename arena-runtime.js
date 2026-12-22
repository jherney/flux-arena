// Arena runtime: browser plumbing shared by Flux Arena and Neon Arena.
// The two games live in separate repositories, so each keeps an identical copy of this file.
// After changing it, copy it into Neon Arena too (github.com/jherney/fps-shooter; clone it if it is not checked out).
"use strict";
(function (root) {

// Call onLost when the window loses focus or the tab is hidden, so a game can pause
// and release held keys instead of running (and shooting) unattended.
function onFocusLost(onLost) {
  addEventListener("blur", onLost);
  document.addEventListener("visibilitychange", () => { if (document.hidden) onLost(); });
}

// Picks a render-resolution scale from measured frame times, in 1-second windows.
// Each window is judged by its median frame time, so a lone driver or GC stall (which a lower
// resolution would not fix) cannot drop the scale: a window slower than slowMs drops one step;
// fastWindows windows in a row faster than fastMs raise one step. On a vsynced display frames
// never beat the refresh interval, so fastMs must sit above it (16.7 ms at 60 Hz).
// apply(scale) is called whenever the scale changes. start is the scale to begin at (one of steps; default the first).
function createResolutionGovernor({ steps, slowMs, fastMs, fastWindows = 3, start, apply }) {
  let i = Math.max(0, steps.indexOf(start)), total = 0, fastRun = 0;
  const window = [];
  return {
    get scale() { return steps[i]; },
    sample(frameMs) {
      total += frameMs; window.push(frameMs);
      if (total < 1000) return;
      window.sort((a, b) => a - b);
      const median = window[window.length >> 1]; total = 0; window.length = 0;
      if (median > slowMs && i < steps.length - 1) { i++; fastRun = 0; apply(steps[i]); }
      else if (median < fastMs && i > 0) { if (++fastRun >= fastWindows) { i--; fastRun = 0; apply(steps[i]); } }
      else fastRun = 0;
    },
  };
}

root.ArenaRuntime = { onFocusLost, createResolutionGovernor };
})(typeof globalThis !== "undefined" ? globalThis : this);
