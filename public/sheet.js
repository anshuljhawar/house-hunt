// On phones the panel is a sheet over the map, dragged between three heights:
//   peek  just the house (or the welcome), with the map filling the rest
//   half  the house and the top of the lists
//   full  the lists, under the search box
// The map area ends where the sheet begins (the --sheet-h variable), so the map's
// credits stay visible. On wider screens the panel is the left sidebar and none of
// this applies.
const Sheet = (() => {
  const phone = window.matchMedia("(max-width: 760px)");
  const sheet = document.getElementById("sheet");
  const handle = document.getElementById("sheet-handle");
  const body = document.getElementById("sheet-body");
  const ORDER = ["peek", "half", "full"];
  let snap = "half", shown = 0, lastDrag = 0;

  function heights() {
    const vh = window.innerHeight;
    const top = document.getElementById("topbar").getBoundingClientRect().bottom;
    const first = [...body.children].find((n) => !n.hidden && n.offsetHeight > 0);
    const peek = Math.min(Math.round(vh * 0.4), Math.max(120, 30 + (first ? first.offsetHeight : 90)));
    return { peek, half: Math.max(peek + 60, Math.round(vh * 0.5)), full: Math.max(peek + 120, vh - top - 6) };
  }

  // The map takes the space above the sheet. Growing: move the map after the sheet
  // has slid up; shrinking: first, so no gap shows while it slides.
  const setMapSpace = (h) => document.documentElement.style.setProperty("--sheet-h", `${h}px`);

  function apply(h, animate) {
    const growing = h > shown;
    shown = h;
    sheet.style.transition = animate ? "height .28s cubic-bezier(.2, .8, .2, 1)" : "none";
    sheet.style.height = `${h}px`;
    sheet.classList.toggle("full", snap === "full");
    handle.setAttribute("aria-label", snap === "full" ? "Make the panel smaller" : "Make the panel bigger");
    if (growing && animate) setTimeout(() => { if (shown === h) setMapSpace(h); }, 290);
    else setMapSpace(h);
  }

  function set(name, animate = true) {
    if (!phone.matches) return;
    snap = name;
    if (name !== "full") body.scrollTop = 0;
    apply(heights()[name], animate);
  }

  // Dragging, from the handle or the top card (not from its buttons and boxes).
  let drag = null;
  function start(e) {
    if (!phone.matches || e.button > 0 || e.target.closest("button:not(.sheet-handle), select, input, a, summary")) return;
    drag = { y: e.clientY, h: sheet.offsetHeight, t: e.timeStamp, lastY: e.clientY, lastT: e.timeStamp, moved: false };
    sheet.style.transition = "none";
  }
  function move(e) {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 6) return;
    drag.moved = true;
    const hs = heights();
    sheet.style.height = `${Math.min(hs.full, Math.max(hs.peek - 30, drag.h - dy))}px`;
    drag.v = (e.clientY - drag.lastY) / Math.max(1, e.timeStamp - drag.lastT);   // px per ms, + is down
    drag.lastY = e.clientY; drag.lastT = e.timeStamp;
    e.preventDefault();
  }
  function end() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) { sheet.style.transition = ""; return; }
    lastDrag = Date.now();
    const hs = heights(), h = sheet.offsetHeight;
    let next;
    if (Math.abs(d.v || 0) > 0.5) {   // a flick goes one step in its direction
      const i = ORDER.indexOf(nearest(hs, d.h));
      next = ORDER[Math.max(0, Math.min(2, i + (d.v > 0 ? -1 : 1)))];
    } else next = nearest(hs, h);
    set(next);
  }
  const nearest = (hs, h) => ORDER.reduce((a, b) => (Math.abs(hs[b] - h) < Math.abs(hs[a] - h) ? b : a));

  for (const el of [handle, ...document.querySelectorAll(".sheet-grab")]) {
    el.addEventListener("pointerdown", start);
  }
  window.addEventListener("pointermove", move, { passive: false });
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);

  // A tap (or Enter) on the handle steps through the heights.
  const step = () => set(snap === "peek" ? "half" : snap === "half" ? "full" : "half");
  handle.addEventListener("click", () => { if (Date.now() - lastDrag > 300) step(); });
  handle.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); step(); } });

  // The map starts just under the floating search box, so nothing it frames is hidden.
  function layout() {
    const root = document.documentElement.style;
    if (phone.matches) {
      root.setProperty("--map-top", `${Math.round(document.getElementById("topbar").getBoundingClientRect().bottom + 6)}px`);
      set(snap, false);
    } else {
      sheet.style.height = ""; sheet.style.transition = "";
      root.removeProperty("--sheet-h"); root.removeProperty("--map-top");
    }
  }
  window.addEventListener("resize", layout);
  phone.addEventListener("change", layout);
  requestAnimationFrame(layout);

  return { set, get: () => snap, isPhone: () => phone.matches, refresh: () => layout() };
})();
