// Runs before everything else in every frame: time only moves when the film says so, that makes every take the same.
(() => {
  let now = 0, id = 0, seed = 7;
  const timers = new Map(), frames = new Map();
  const add = (fn, ms, every, a) => (timers.set(++id, { at: now + Math.max(1, +ms || 0), every, fn: () => fn(...a) }), id);
  const realTimeout = window.setTimeout.bind(window);
  const start = Date.UTC(2027, 0, 4, 9, 30);
  Object.assign(window, {
    setTimeout: (fn, ms, ...a) => add(fn, ms, 0, a),
    setInterval: (fn, ms, ...a) => add(fn, ms, Math.max(1, +ms || 0), a),
    clearTimeout: (n) => void timers.delete(n),
    clearInterval: (n) => void timers.delete(n),
    requestAnimationFrame: (fn) => (frames.set(++id, fn), id),
    cancelAnimationFrame: (n) => void frames.delete(n),
    realTimeout,
    tick(to) {
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        const [n, t] = next;
        now = Math.max(now, t.at);
        if (t.every) t.at += t.every;
        else timers.delete(n);
        t.fn();
      }
      now = to;
      const due = [...frames.values()];
      frames.clear();
      due.forEach((fn) => fn(now));
    },
  });
  performance.now = () => now;
  Date.now = () => start + now;
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  if (window.name === "phone") {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => (/pointer: *coarse|hover: *none/.test(q) ? { matches: true, addEventListener() {}, removeEventListener() {} } : real(q));
    Object.defineProperty(navigator, "maxTouchPoints", { get: () => 5 });
  }
  // WebGL without a graphics card is slow, and the text looks the same
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) { return /webgl/.test(type) ? null : real.call(this, type, ...a); };
})();
