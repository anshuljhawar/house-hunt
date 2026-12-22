// Builds the /tools/ landing pages (public/tools/<slug>/index.html), their figures
// (public/tools/fig/*.svg) and public/sitemap-tools.xml. Each page explains one thing the map does,
// shows it on real data for a few sample neighbourhoods, and has an address box that
// opens the map at /?q=<address>&from=<slug>.
//
//   node tools/build_tool_pages.mjs             rebuild the pages from the saved snapshot
//   node tools/build_tool_pages.mjs --refresh   re-read public/data first (after a data build)
//
// The real-data snapshot is tools/tool-pages-data.json (see tool_pages_data.mjs).
// tests/tool-pages.test.mjs fails if the committed pages are out of date.

import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { SAMPLES, GO_LINES, extract } from "./tool_pages_data.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HouseAge = createRequire(import.meta.url)(join(ROOT, "public/tools/house-age.js"));
const SNAPSHOT = join(ROOT, "tools/tool-pages-data.json");
const SITE = "https://househunt.pro";
const GITHUB = "https://github.com/anshuljhawar/house-hunt";
const LASTMOD = "2026-12-17";
const CSS_V = 3;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// A link that opens the map on a place without an address lookup (no free search used).
const placeLink = (lat, lng, address) =>
  `/?${new URLSearchParams({ at: `${lat.toFixed(5)},${lng.toFixed(5)}`, a: address })}`;
const sampleLink = (key) => placeLink(SAMPLES[key].lat, SAMPLES[key].lng, SAMPLES[key].address);

// ---------- colours ----------

const INK = "#16231d", PAPER = "#fbf8f1", GRID = "#ebe3d3", CORAL = "#d9481f";
const BAND = { good: "#2f7d4f", mid: "#c98a0b", low: "#c4452c", none: "#a3a69f" };
const band = (pct) => (pct == null ? "none" : pct >= 67 ? "good" : pct >= 33 ? "mid" : "low");
const LEVEL_COLOUR = { Elementary: CORAL, Middle: "#2563a8", High: "#2f7d4f", Secondary: "#2f7d4f" };
const KIND_COLOUR = { train: "#2563a8", subway: "#9f1239", light_rail: "#7c3aed", tram: "#7c3aed" };
const LINE_COLOUR = {
  "Lakeshore West": "#d9481f", "Lakeshore East": "#9f1239", Kitchener: "#2f7d4f", Milton: "#b7791f",
  Barrie: "#2563a8", "Richmond Hill": "#0e7490", Stouffville: "#7c3aed", "Union Pearson Express": "#4b5563",
};

// ---------- figures (plain SVG, literal colours so they also work as image files) ----------

let figId = 0;
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

function houseMark(x, y) {
  return `<g transform="translate(${x} ${y})">
    <circle r="24" fill="${CORAL}" opacity=".14" class="pulse"/>
    <circle r="13" fill="${CORAL}" stroke="${PAPER}" stroke-width="2.5"/>
    <path d="M-6 1 L0 -5 L6 1 M-4 -0.5 V5 H4 V-0.5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>
  </g>`;
}

// A map around one place: km grid, distance rings, outlines, pins, the house in the middle.
function mapFigure({ center, radiusKm, rings = [], points = [], outlines = [], tags = [], arrow = null, w = 600, h = 480, title }) {
  const id = `f${++figId}`;
  const kx = Math.cos(center.lat * Math.PI / 180) * 111.32, ky = 110.57;
  const scale = (Math.min(w, h) / 2 - 26) / radiusKm;
  const P = (lat, lng) => [w / 2 + (lng - center.lng) * kx * scale, h / 2 - (lat - center.lat) * ky * scale];
  const step = radiusKm <= 2.5 ? 0.5 : radiusKm <= 7 ? 1 : 5;
  const grid = [];
  for (let d = step; d * scale < Math.max(w, h); d += step) {
    for (const s of [-1, 1]) {
      grid.push(`<line x1="${w / 2 + s * d * scale}" y1="0" x2="${w / 2 + s * d * scale}" y2="${h}"/>`);
      grid.push(`<line x1="0" y1="${h / 2 + s * d * scale}" x2="${w}" y2="${h / 2 + s * d * scale}"/>`);
    }
  }
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="${id}t" class="fig">`);
  out.push(`<title id="${id}t">${esc(title)}</title>`);
  out.push(`<defs><clipPath id="${id}c"><rect width="${w}" height="${h}" rx="0"/></clipPath></defs>`);
  out.push(`<rect width="${w}" height="${h}" fill="${PAPER}"/>`);
  out.push(`<g clip-path="url(#${id}c)">`);
  out.push(`<g stroke="${GRID}" stroke-width="1">${grid.join("")}</g>`);
  for (const o of outlines) {
    const d = o.points.map(([la, ln], i) => `${i ? "L" : "M"}${P(la, ln).map((v) => v.toFixed(1)).join(" ")}`).join("") + "Z";
    out.push(`<path d="${d}" fill="${o.color}" fill-opacity=".09" stroke="${o.color}" stroke-width="2" stroke-dasharray="${o.dash || "none"}" stroke-linejoin="round"><title>${esc(o.title)}</title></path>`);
  }
  for (const r of rings) {
    out.push(`<circle cx="${w / 2}" cy="${h / 2}" r="${(r * scale).toFixed(1)}" fill="none" stroke="${INK}" stroke-opacity=".38" stroke-width="1.2" stroke-dasharray="4 5"/>`);
  }
  if (arrow) {
    const [ax, ay] = P(arrow.lat, arrow.lng);
    const dx = ax - w / 2, dy = ay - h / 2, len = Math.hypot(dx, dy);
    const ex = w / 2 + (dx / len) * (Math.min(w, h) / 2 - 34), ey = h / 2 + (dy / len) * (Math.min(w, h) / 2 - 34);
    out.push(`<line x1="${w / 2}" y1="${h / 2}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="${INK}" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>`);
    out.push(`<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="5" fill="${INK}"/>`);
    const tx = Math.min(w - 12, Math.max(12, ex + (dx > 0 ? -10 : 10))), anchor = dx > 0 ? "end" : "start";
    out.push(`<text x="${tx.toFixed(1)}" y="${(ey + (dy > 0 ? -12 : 22)).toFixed(1)}" text-anchor="${anchor}" font-family="${MONO}" font-size="12" fill="${INK}" paint-order="stroke" stroke="${PAPER}" stroke-width="4">${esc(arrow.label)}</text>`);
  }
  for (const p of points) {
    const [x, y] = P(p.lat, p.lng);
    if (x < -10 || y < -10 || x > w + 10 || y > h + 10) continue;
    out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${p.r || 5.5}" fill="${p.color}" stroke="${PAPER}" stroke-width="1.6"><title>${esc(p.title)}</title></circle>`);
  }
  out.push(houseMark(w / 2, h / 2));
  for (const t of tags) {
    const [x, y] = P(t.lat, t.lng);
    const right = x < w * 0.62;
    const tx = x + (right ? 11 : -11);
    out.push(`<g font-family="${MONO}" font-size="11.5" fill="${INK}" paint-order="stroke" stroke="${PAPER}" stroke-width="4" stroke-linejoin="round">`
      + `<text x="${tx.toFixed(1)}" y="${(y - 2).toFixed(1)}" text-anchor="${right ? "start" : "end"}" font-weight="700">${esc(t.text)}</text>`
      + (t.sub ? `<text x="${tx.toFixed(1)}" y="${(y + 11).toFixed(1)}" text-anchor="${right ? "start" : "end"}" fill="#5d655f">${esc(t.sub)}</text>` : "") + `</g>`);
  }
  for (const r of rings) {
    const y = h / 2 - r * scale;
    if (y < 14) continue;
    out.push(`<text x="${w / 2}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-family="${MONO}" font-size="11" letter-spacing=".08em" fill="${INK}" paint-order="stroke" stroke="${PAPER}" stroke-width="5">${fmt(r)} KM</text>`);
  }
  out.push(`</g>`);
  // scale bar and north mark
  const bar = step * scale;
  out.push(`<g font-family="${MONO}" font-size="11" fill="${INK}">
    <rect x="14" y="${h - 30}" width="${bar.toFixed(1)}" height="5" fill="${INK}"/><rect x="${(14 + bar / 2).toFixed(1)}" y="${h - 30}" width="${(bar / 2).toFixed(1)}" height="5" fill="${PAPER}" stroke="${INK}"/>
    <text x="14" y="${h - 38}" letter-spacing=".06em">${fmt(step)} KM</text>
    <path d="M${w - 24} ${36} l6 -16 l6 16 l-6 -4z" fill="${INK}"/><text x="${w - 18}" y="52" text-anchor="middle" letter-spacing=".06em">N</text>
  </g>`);
  out.push(`<rect width="${w}" height="${h}" fill="none" stroke="${INK}" stroke-opacity=".18"/>`);
  out.push(`</svg>`);
  return out.join("\n");
}

// Order a line's stations as a path out from Union: each next stop is the closest left.
function orderLine(stations, union) {
  const left = stations.filter((s) => s !== union);
  const path = [union];
  while (left.length) {
    const last = path[path.length - 1];
    let best = 0, bestD = Infinity;
    left.forEach((s, i) => { const d = (s.lat - last.lat) ** 2 + ((s.lng - last.lng) * 0.72) ** 2; if (d < bestD) { bestD = d; best = i; } });
    path.push(left.splice(best, 1)[0]);
  }
  return path;
}

function goLines(go) {
  const union = go.find((s) => s.name === "Union Station");
  const lines = {};
  for (const line of GO_LINES) {
    const on = go.filter((s) => s !== union && s.lines.includes(line));
    if (on.length) lines[line] = orderLine([union, ...on], union);
  }
  return { union, lines };
}

function goFigure(go, w = 760, h = 520) {
  const { union, lines } = goLines(go);
  const lats = go.map((s) => s.lat), lngs = go.map((s) => s.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const kx = Math.cos(43.7 * Math.PI / 180);
  const pad = 34;
  const scale = Math.min((w - 2 * pad) / ((maxLng - minLng) * kx), (h - 2 * pad) / (maxLat - minLat));
  const offX = (w - (maxLng - minLng) * kx * scale) / 2, offY = (h - (maxLat - minLat) * scale) / 2;
  const P = (s) => [offX + (s.lng - minLng) * kx * scale, h - offY - (s.lat - minLat) * scale];
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="gofig" class="fig">`,
    `<title id="gofig">Every GO train and UP Express station, drawn at its real position, with the lines through it</title>`,
    `<rect width="${w}" height="${h}" fill="${PAPER}"/>`];
  const grid = [];
  for (let lng = Math.ceil(minLng * 4) / 4; lng <= maxLng; lng += 0.25) { const [x] = P({ lat: minLat, lng }); grid.push(`<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${h}"/>`); }
  for (let lat = Math.ceil(minLat * 4) / 4; lat <= maxLat; lat += 0.25) { const [, y] = P({ lat, lng: minLng }); grid.push(`<line x1="0" y1="${y.toFixed(1)}" x2="${w}" y2="${y.toFixed(1)}"/>`); }
  out.push(`<g stroke="${GRID}">${grid.join("")}</g>`);
  for (const [line, path] of Object.entries(lines)) {
    const d = path.map((s, i) => `${i ? "L" : "M"}${P(s).map((v) => v.toFixed(1)).join(" ")}`).join("");
    out.push(`<path d="${d}" fill="none" stroke="${LINE_COLOUR[line]}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" opacity=".9"><title>${esc(line)} line</title></path>`);
  }
  for (const s of go) {
    const [x, y] = P(s);
    const big = s === union;
    out.push(`<a href="${esc(placeLink(s.lat, s.lng, `${s.name}${/station/i.test(s.name) ? "" : " GO Station"}, Ontario, Canada`))}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${big ? 8 : 4.2}" fill="${big ? CORAL : "#fff"}" stroke="${INK}" stroke-width="${big ? 2.5 : 1.6}"><title>${esc(s.name)}: ${esc(s.lines.join(", "))}</title></circle></a>`);
  }
  // Label Union and the end of each line.
  const labelled = new Set([union]);
  const [ux, uy] = P(union);
  for (const path of Object.values(lines)) {
    const end = path[path.length - 1], [ex, ey] = P(end);
    if (Math.hypot(ex - ux, ey - uy) > 90) labelled.add(end);   // ends right by Union would crowd its label
  }
  for (const s of labelled) {
    const [x, y] = P(s);
    const right = x < w - 120;
    out.push(`<text x="${(x + (right ? 10 : -10)).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${right ? "start" : "end"}" font-family="${MONO}" font-size="${s === union ? 13 : 11}" font-weight="${s === union ? 700 : 400}" fill="${INK}" paint-order="stroke" stroke="${PAPER}" stroke-width="4">${esc(s.name)}</text>`);
  }
  const tenKm = 10 / 111.32 * scale / kx * kx;   // 10 km in px along a parallel
  out.push(`<g font-family="${MONO}" font-size="11" fill="${INK}"><rect x="16" y="${h - 26}" width="${(10 * scale / 111.32).toFixed(1)}" height="5" fill="${INK}"/><text x="16" y="${h - 34}">10 KM</text></g>`);
  void tenKm;
  out.push(`<rect width="${w}" height="${h}" fill="none" stroke="${INK}" stroke-opacity=".18"/></svg>`);
  return out.join("\n");
}

// ---------- the pages ----------

const TOOLS = [
  { slug: "school-ratings", n: "01", icon: "🏫", card: "School ratings near a house", cardText: "Every school around an address, with its provincial or state test scores." },
  { slug: "school-zone-lookup", n: "02", icon: "🧭", card: "School zone lookup", cardText: "The schools a house is zoned for, with the boundary drawn." },
  { slug: "commute-time", n: "03", icon: "⏱️", card: "Commute time calculator", cardText: "Drive and transit time from a house to the places you go." },
  { slug: "go-train-map", n: "04", icon: "🚆", card: "GO train map", cardText: "All GO stations on their real map, each opening what's around it." },
  { slug: "whats-nearby", n: "05", icon: "🏘️", card: "What's near a house", cardText: "Groceries, schools, transit, temples and parks within 2 km." },
  { slug: "house-hunting-checklist", n: "06", icon: "✅", card: "House hunting checklist", cardText: "23 things to check, with the neighbourhood ones done for you." },
  { slug: "house-age-map", n: "07", icon: "🧱", card: "House age map", cardText: "How old the homes are across Ontario, neighbourhood by neighbourhood." },
];
const tool = Object.fromEntries(TOOLS.map((t) => [t.slug, t]));

function tabs(keys, label) {
  return `<div class="tabs" role="tablist" aria-label="${esc(label)}">${keys.map((k, i) =>
    `<button type="button" role="tab" data-show="${k}" aria-selected="${i === 0}">${esc(SAMPLES[k].short)}</button>`).join("")}</div>`;
}
const panel = (key, i, html, cls = "") => `<div class="${cls}" data-sample="${key}"${i ? " hidden" : ""}>${html}</div>`;

function scoreBar(s) {
  const b = band(s.pct);
  return `<span class="score score-${b}"><b>${s.score != null ? s.score.toFixed(1) : "–"}</b><span class="bar"><i style="width:${s.pct ?? 0}%"></i></span></span>`;
}

// ----- per-page content -----

const BOARD_NAMES = {
  "Toronto DSB": ["Toronto District School Board", "TDSB", "Toronto"],
  "Toronto CDSB": ["Toronto Catholic District School Board", "TCDSB", "Toronto"],
  "Peel DSB": ["Peel District School Board", "PDSB", "Mississauga, Brampton and Caledon"],
  "Dufferin-Peel CDSB": ["Dufferin-Peel Catholic District School Board", "DPCDSB", "Mississauga, Brampton, Caledon and Orangeville"],
  "York Region DSB": ["York Region District School Board", "YRDSB", "Markham, Richmond Hill, Vaughan, Newmarket and Aurora"],
  "York CDSB": ["York Catholic District School Board", "YCDSB", "Markham, Richmond Hill, Vaughan, Newmarket and Aurora"],
  "Halton DSB": ["Halton District School Board", "HDSB", "Oakville, Burlington, Milton and Halton Hills"],
  "Durham DSB": ["Durham District School Board", "DDSB", "Pickering, Ajax, Whitby, Oshawa and Uxbridge"],
  "Ottawa-Carleton DSB": ["Ottawa-Carleton District School Board", "OCDSB", "Ottawa"],
  "Hamilton-Wentworth DSB": ["Hamilton-Wentworth District School Board", "HWDSB", "Hamilton"],
  "Waterloo Region DSB": ["Waterloo Region District School Board", "WRDSB", "Kitchener, Waterloo and Cambridge"],
  "Thames Valley DSB": ["Thames Valley District School Board", "TVDSB", "London"],
};
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const listNames = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function rankedList(rows, cls = "ranked") {
  return `<ol class="${cls}">${rows.map((s) => `<li>
      <span class="r-name"><b>${esc(s.name)}</b><small>${esc(s.level)}${s.grades ? ` · ${esc(s.grades)}` : ""} · ${fmt(s.km)} km away</small></span>
      ${scoreBar(s)}
      <small class="r-pct">better than ${s.pct}% of ${esc(s.where)} ${esc(s.level.toLowerCase())} schools</small>
    </li>`).join("")}</ol>`;
}

function boardSchools(list, level) {
  if (!list.length) return `<p class="muted">No ${level.toLowerCase()} results published.</p>`;
  return `<ol class="board-list">${list.map((s) => `<li>
      <a href="${esc(placeLink(s.lat, s.lng, `${s.name}, Ontario, Canada`))}">${esc(s.name)}</a>
      <span class="score score-${band(s.pct)}"><b>${s.score.toFixed(1)}</b></span>
      <small>${s.grades ? `Grades ${esc(s.grades)}` : level}${s.students ? ` · ${esc(s.students)} students` : ""}${s.pct != null ? ` · better than ${s.pct}%` : ""}</small></li>`).join("")}</ol>`;
}

function schoolRatingsPage(D) {
  const keys = ["willowdale", "kits", "calgary", "plano"];
  const figures = keys.map((k, i) => {
    const list = D.schools[k];
    const scored = list.filter((s) => s.score != null);
    const fig = mapFigure({
      center: SAMPLES[k], radiusKm: 3, rings: [1, 2, 3],
      tags: scored.slice().sort((a, b) => b.score - a.score).slice(0, 3).map((s) => ({ lat: s.lat, lng: s.lng, text: `${s.score.toFixed(1)}  ${s.name.replace(/ (Public|Elementary|Junior|Senior)? ?(School|Elementary|Middle School|High School)$/i, "")}`, sub: `better than ${s.pct}%` })),
      points: list.map((s) => ({ lat: s.lat, lng: s.lng, r: 6.5, color: BAND[band(s.pct)], title: `${s.name}: ${s.score != null ? `${s.score.toFixed(1)}/10, better than ${s.pct}% of ${s.where} ${s.level.toLowerCase()} schools` : "no published score"}` })),
      title: `Map of the ${list.length} schools within 3 km of ${SAMPLES[k].name}, coloured by test results`,
    });
    return panel(k, i, `${fig}<p class="caption"><b>Fig. ${i + 1}</b> ${list.length} schools within 3 km of ${esc(SAMPLES[k].name)}; ${scored.length} publish test results. <a href="${esc(sampleLink(k))}">Open this on the map →</a></p>`);
  });
  const near = keys.map((k) => {
    const top = D.schools[k].filter((s) => s.score != null).sort((a, b) => b.score - a.score).slice(0, 5);
    return `<div class="sample-block"><h3>Top-scoring schools near ${esc(SAMPLES[k].name)}</h3>${rankedList(top)}
      <p class="more"><a href="${esc(sampleLink(k))}">See all ${D.schools[k].length} schools near ${esc(SAMPLES[k].short)} on the map →</a></p></div>`;
  });
  const boards = D.boards.filter((b) => BOARD_NAMES[b.board]);
  const tdsb = D.boards.find((b) => b.board === "Toronto DSB");
  const boardHtml = `<nav class="jump" aria-label="School boards">${boards.map((b) => `<a href="#${slugify(BOARD_NAMES[b.board][1])}">${esc(BOARD_NAMES[b.board][1])}</a>`).join("")}</nav>
    <div class="boards">${boards.map((b) => {
      const [full, short, area] = BOARD_NAMES[b.board];
      return `<article class="board" id="${slugify(short)}">
        <h3>${esc(full)} (${esc(short)}) school rankings</h3>
        <p class="board-meta">${esc(area)} · ${b.schools} schools, ${b.scored} with EQAO results</p>
        <div class="board-cols"><div><h4>Top elementary schools</h4>${boardSchools(b.elementary, "Elementary")}</div>
        <div><h4>Top secondary schools</h4>${boardSchools(b.secondary, "Secondary")}</div></div>
      </article>`;
    }).join("")}</div>`;
  return {
    hero: { kicker: "Ontario school rankings", h1: "Ontario school rankings, <em>mapped around any house.</em>",
      lede: "School ratings for every school near an address: Ontario's EQAO results, plus BC, Alberta and US state tests. Each school is coloured by how it compares with others in its province or state, and listed by drive time from the house." },
    figure: `${tabs(keys, "Sample neighbourhood")}${figures.join("")}
      <ul class="legend"><li><i style="background:${BAND.good}"></i>Top third</li><li><i style="background:${BAND.mid}"></i>Middle third</li><li><i style="background:${BAND.low}"></i>Bottom third</li><li><i style="background:${BAND.none}"></i>No published score</li></ul>`,
    sections: [
      { label: "By school board", h2: "Ontario school rankings by board: the top-scoring schools", intro: `The five highest-scoring elementary and secondary schools in Ontario's 12 biggest school boards, by EQAO results for ${D.onYear}. Click a school to see it on the map with everything around it.`, html: boardHtml },
      { label: "By neighbourhood", h2: "School ratings around four sample neighbourhoods", intro: "What the map shows for a single address: the best-scoring schools within 3 km, with how far each one is.", html: `<div class="sample-grid">${near.join("")}</div>` },
      (() => {
        const all = Object.entries(D.schools).flatMap(([k, list]) => list.map((s) => ({ ...s, k })));
        const ex = all.filter((s) => s.score != null && s.pct != null && s.pct < 33).sort((a, b) => b.score - a.score)[0];
        return { label: "How to read it", h2: `How school ratings work, and why a ${ex.score.toFixed(1)} can be bottom third`, html: `<div class="explain">
        <div class="explain-strip"><span class="seg low">bottom third</span><span class="seg mid">middle third</span><span class="seg good">top third</span><span class="pin" style="left:${ex.pct}%">${ex.score.toFixed(1)}</span></div>
        <p class="explain-case">${esc(ex.name)} in ${esc(SAMPLES[ex.k].short)} scores <b>${ex.score.toFixed(1)}</b>: most of its students meet the ${esc(ex.where)} standard. But ${esc(ex.where)} ${esc(ex.level.toLowerCase())} schools score high in general, so ${ex.score.toFixed(1)} beats only <b>${ex.pct}%</b> of them.</p>
        <div class="explain-cols">
          <p><b>The score</b> is the share of students meeting the provincial or state standard, averaged over the tests the school wrote, out of 10.</p>
          <p><b>The colour</b> says where that puts the school among schools of the same level in the same province or state: top, middle or bottom third.</p>
          <p><b>Never compare across borders.</b> Ontario's EQAO and BC's FSA are different tests with different standards. A 7 in Ontario and a 7 in BC are not the same thing.</p>
        </div></div>` };
      })(),
      { label: "Compared", h2: "House Hunt and the Fraser Institute school rankings", introHtml: true, intro: 'Both start from provincial test results, and they answer different questions. More in our guide, <a href="/guides/fraser-institute-school-rankings-vs-eqao">Fraser Institute school rankings vs EQAO scores</a>.', html: dataTable(["", "Fraser Institute report card", "House Hunt"], [
        ["Question it answers", "How does this school rank province-wide?", "Which schools are near this house, and how do they do?"],
        ["Based on", "Several indicators built from provincial test results", "Each school's own published results, as published"],
        ["Shown as", "A ranked list and a rating out of 10", "A map around an address, with drive time to each school"],
        ["Also shows", "Trends over several years", "School zones (where published), commute, groceries, transit"],
        ["Covers", "Ontario, BC, Alberta, Quebec and more", "Ontario, BC, Alberta and US public schools"],
      ]) },
      { label: "Sources", h2: "Where the school results come from", html: dataTable(["Where", "Tests", "Published by"], [
        ["Ontario", "EQAO: grade 3 and 6 reading, writing and math, grade 9 math, grade 10 literacy (OSSLT)", "Ontario Ministry of Education"],
        ["British Columbia", "Foundation Skills Assessment (grades 4 and 7) and graduation assessments (10 and 12)", "BC Ministry of Education and Child Care"],
        ["Alberta", "Provincial Achievement Tests (grades 6 and 9)", "Alberta Education"],
        ["United States", "State reading and math tests, 2021-22 (EDFacts)", "US Department of Education, via the Education Data Center"],
      ]) },
    ],
    faq: [
      ["What are the best schools in Toronto?", `By ${D.onYear} EQAO results, the highest-scoring Toronto District School Board elementary schools include ${listNames(tdsb.elementary.slice(0, 3).map((s) => s.name))}. Among secondary schools, ${listNames(tdsb.secondary.slice(0, 3).map((s) => s.name))} score highest. The best school for a family also depends on distance, programmes and the school zone.`],
      ["How are Ontario schools rated?", "Ontario students write EQAO tests in grades 3, 6, 9 and 10. House Hunt averages the share of a school's students meeting the provincial standard across those tests into a score out of 10, and compares it with other Ontario schools of the same level."],
      ["Is this the Fraser Institute ranking?", "No. House Hunt shows each school's published test results on a map around a house. It doesn't use the Fraser Institute's method, which combines several indicators into one province-wide ranking."],
      ["Why does a nearby school have no score?", "Private schools, very small schools and some programmes don't publish results, or publish too few to report. They still show on the map, in grey."],
      ["Does a nearby school mean my child can go there?", "Not always. Public schools usually take students from a catchment area. The school zone lookup shows catchments where boards publish them; elsewhere, check with the school board."],
      ["How often are the ratings updated?", "The map rebuilds its data every week from the published sources. Provinces and states publish new results once a year."],
    ],
    related: ["school-zone-lookup", "whats-nearby", "house-hunting-checklist"],
  };
}

function zonePage(D) {
  const keys = ["plano", "newton", "naperville"];
  const figures = keys.map((k, i) => {
    const zs = D.zones[k];
    const fig = mapFigure({
      center: SAMPLES[k], radiusKm: Math.min(6, Math.max(2, ...zs.map((z) => z.km + 0.6))),
      outlines: zs.map((z) => ({ points: z.outline, color: LEVEL_COLOUR[z.level] || INK, title: `${z.level} zone: ${z.name}`, dash: z.level === "Elementary" ? "none" : z.level === "Middle" ? "7 4" : "2 4" })),
      points: zs.map((z) => ({ lat: z.lat, lng: z.lng, color: LEVEL_COLOUR[z.level] || INK, r: 8, title: `${z.name} (${z.level})` })),
      title: `School zone map: the attendance boundaries around ${SAMPLES[k].name}`,
    });
    return panel(k, i, `${fig}<p class="caption"><b>Fig. ${i + 1}</b> The ${zs.length} school zones ${esc(SAMPLES[k].name)} falls inside, and the school each one feeds. <a href="${esc(sampleLink(k))}">Open this on the map →</a></p>`);
  });
  const cards = keys.map((k) => `<div class="sample-block"><h3>Zoned schools for ${esc(SAMPLES[k].name)}</h3><ul class="zone-cards">${D.zones[k].map((z) => `<li style="--c:${LEVEL_COLOUR[z.level] || INK}">
      <small>${esc(z.level)} school zone</small><b>${esc(z.name)}</b>
      ${z.score != null ? scoreBar(z) : `<span class="muted">No published score</span>`}
      <small>${fmt(z.km)} km away · ${esc(z.source)}</small></li>`).join("")}</ul></div>`);
  return {
    hero: { kicker: "School zone lookup", h1: "School zone lookup: <em>which schools is this house zoned for?</em>",
      lede: "Two houses a street apart can feed different schools. Enter an address to see its elementary, middle and high school zones drawn on the map, the school each zone feeds, and that school's test scores." },
    figure: `${tabs(keys, "Sample neighbourhood")}${figures.join("")}
      <ul class="legend"><li><i style="background:${LEVEL_COLOUR.Elementary}"></i>Elementary</li><li><i style="background:${LEVEL_COLOUR.Middle}"></i>Middle</li><li><i style="background:${LEVEL_COLOUR.High}"></i>High / secondary</li></ul>`,
    sections: [
      { label: "Real results", h2: "What a school zone lookup shows", intro: "For three sample addresses: the zoned school at each level, its score and how far it is.", html: cards.join("") },
      { label: "Coverage", h2: "Where school zones are available", html: dataTable(["Where", "Boundaries", "Published by"], [
        ["United States", "School Attendance Boundary Survey, drawn 2015-16", "National Center for Education Statistics"],
        ["Surrey, BC", "School catchments", "City of Surrey open data"],
        ["Rest of Canada", "Coming as boards agree to share them", "Most boards publish only PDF maps or a lookup tool"],
      ]) },
      { label: "In Canada", h2: "How to check a school zone in Ontario and the rest of Canada", intro: "Until more boards share their boundaries, this is the reliable way to confirm which schools a house is zoned for.", html: `<ol class="steps-list">
        <li><b>See what's nearby first.</b> Search the house on House Hunt to see every school around it with its test results, so you know which ones are worth asking about.</li>
        <li><b>Work out which boards cover the house.</b> In Ontario a house usually belongs to a public board and a Catholic board, and to French-language boards too. Each draws its own zones.</li>
        <li><b>Use the board's own school locator.</b> Search the board's name with "school locator", enter the address, and it lists the designated schools for each grade.</li>
        <li><b>Check programmes separately.</b> French immersion, gifted, arts and IB programmes often have their own, larger boundaries.</li>
        <li><b>Call the school before you buy.</b> Ask whether it is full and whether new students are sent to another school, which some growing areas do.</li></ol>` },
    ],
    faq: [
      ["What is a school zone or catchment area?", "It's the area a public school takes its students from. Every address falls inside one zone for each level, elementary, middle and high school, and that zone decides the school a child is entitled to attend."],
      ["How current are the US boundaries?", "They were drawn for 2015-16, the latest national survey. Many districts have redrawn since, so confirm with the district before you buy."],
      ["Why not Toronto, Ottawa or Calgary?", "Most Canadian boards publish zones only as PDF maps or a lookup tool, or forbid reusing the files. We're asking for permission and add boards as they agree."],
      ["Do public and Catholic schools have different zones?", "Yes. In Ontario and Alberta, public and Catholic boards each draw their own boundaries, so a house has a zoned school in each system."],
      ["Does being zoned guarantee a place?", "Not always. Full schools, lotteries and special programmes have their own rules; the district decides."],
    ],
    related: ["school-ratings", "whats-nearby", "house-hunting-checklist"],
  };
}

function commutePage(D) {
  const keys = ["square1", "brampton", "oakville"];
  const figures = keys.map((k, i) => {
    const c = D.commute[k];
    const fig = mapFigure({
      center: SAMPLES[k], radiusKm: 6, rings: [2, 4, 6],
      points: c.stations.map((s) => ({ lat: s.lat, lng: s.lng, color: KIND_COLOUR[s.kind] || INK, r: 7, title: `${s.name} (${s.lines}) · ${fmt(s.km)} km` })),
      arrow: { ...SAMPLES.union, label: `Union Station ${fmt(c.toUnionKm)} km` },
      title: `Map of the rail stations within 6 km of ${SAMPLES[k].name}, and the direction of Union Station`,
    });
    return panel(k, i, `${fig}<p class="caption"><b>Fig. ${i + 1}</b> ${c.stations.length} rail station${c.stations.length === 1 ? "" : "s"} within 6 km of ${esc(SAMPLES[k].name)}; Union Station is ${fmt(c.toUnionKm)} km away in a straight line. <a href="${esc(sampleLink(k))}">Open this on the map →</a></p>`);
  });
  const lists = keys.map((k) => `<div class="sample-block"><h3>Train stations near ${esc(SAMPLES[k].name)}</h3>
    <p class="muted small">${fmt(D.commute[k].toUnionKm)} km from Union Station in a straight line.</p>
    <ol class="ranked stations-near">${D.commute[k].stations.slice(0, 5).map((s) => `<li>
      <span class="r-name"><b>${esc(s.name)}</b><small>${esc(s.lines)}</small></span><span class="dist">${fmt(s.km)} km</span></li>`).join("")}</ol></div>`);
  return {
    hero: { kicker: "Commute time calculator", h1: "Commute time calculator <em>for house hunters.</em>",
      lede: "Save the places you go every week: work, school, family. Every house you search then shows the drive time and the public transit time to each one, side by side, so you can compare commutes before you book a viewing." },
    figure: `${tabs(keys, "Sample suburb")}${figures.join("")}
      <ul class="legend"><li><i style="background:${KIND_COLOUR.train}"></i>Train</li><li><i style="background:${KIND_COLOUR.subway}"></i>Subway</li><li><i style="background:${KIND_COLOUR.light_rail}"></i>Light rail</li></ul>`,
    sections: [
      { label: "Try it", h2: "How many hours a year does a longer commute cost?", intro: "Drag the sliders: minutes each way from two houses you're choosing between.", html: `<div class="calc" id="calc">
        <label><span>House A</span><input type="range" id="calc-a" min="5" max="120" step="5" value="25"><output id="calc-a-out">25 min</output></label>
        <label><span>House B</span><input type="range" id="calc-b" min="5" max="120" step="5" value="55"><output id="calc-b-out">55 min</output></label>
        <p class="calc-result">House B costs you <b id="calc-h">230 hours</b> more a year: <b id="calc-d">about 10 days</b>, awake and on the road.</p>
        <p class="muted small">Both ways, 230 working days a year.</p>
      </div>` },
      { label: "Real stations", h2: "Train stations near three Toronto-area suburbs", intro: "By straight-line distance. On the map, each house also gets the drive to each station and the full transit trip downtown.", html: `<div class="sample-grid three">${lists.join("")}</div>` },
      { label: "Before you buy", h2: "How to test a commute before you make an offer", html: `<ol class="steps-list">
        <li><b>Do the trip at rush hour.</b> The map's drive times assume clear roads. Drive or ride it once on a weekday morning before you commit.</li>
        <li><b>Check the station parking.</b> Parking at busy commuter rail stations can fill early in the morning. If you'll drive to the train, check when the lot fills.</li>
        <li><b>Count the transfers.</b> A 40-minute trip with one transfer often feels longer than a 50-minute trip with none.</li>
        <li><b>Add every commute.</b> Save both partners' workplaces and the kids' school, and compare houses on all of them, not just one.</li>
        <li><b>Price in hybrid work.</b> If you go in three days a week, a longer commute costs less. Set the calculator above to match.</li></ol>` },
      { label: "Fine print", h2: "How the commute times are worked out", html: `<ul class="notes">
        <li><b>Drive time:</b> by road with OpenStreetMap data, assuming no traffic. Good for comparing houses, short of real rush hour.</li>
        <li><b>Transit time:</b> planned by Transitous from each agency's published timetable, arriving 8:30 am on a weekday.</li>
        <li><b>Your places stay yours:</b> saved in your browser, and in your account if you sign in, never shared.</li></ul>` },
    ],
    faq: [
      ["How do I calculate my commute time from a new house?", "Search the house on House Hunt, then add your workplace as a commute place. You'll see the drive time and the public transit time, with the route on the map. Add more places to compare several commutes at once."],
      ["Does the drive time include traffic?", "No. It is the time with clear roads, worked out from OpenStreetMap. Rush hour will be longer, so use it to compare houses and test the real trip before you buy."],
      ["Which cities have transit times?", "Any place in Canada or the US whose transit agency publishes its timetable, which covers nearly every city with buses or trains."],
      ["Can I add more than one commute place?", "Yes. Add as many as you like, such as both partners' offices and the kids' school, and each house shows a time for every one."],
    ],
    related: ["go-train-map", "whats-nearby", "school-ratings"],
  };
}

function goPage(D) {
  const { union, lines } = goLines(D.go);
  const order = Object.keys(lines);
  const kmFromUnion = (s) => Math.round(Math.hypot((s.lat - union.lat) * 110.57, (s.lng - union.lng) * 111.32 * Math.cos(43.7 * Math.PI / 180)));
  const lineInfo = order.map((line) => {
    const path = lines[line], end = path[path.length - 1];
    const far = path.reduce((a, s) => (kmFromUnion(s) > kmFromUnion(a) ? s : a), path[0]);
    return { line, path, end, far, stations: path.length, km: kmFromUnion(far) };
  });
  const longest = lineInfo.filter((l) => l.line !== "Union Pearson Express").sort((a, b) => b.km - a.km)[0];
  const kitchener = lineInfo.find((l) => l.line === "Kitchener");
  const lakeshoreWest = lineInfo.find((l) => l.line === "Lakeshore West");
  const lineName = (l) => (l === "Union Pearson Express" ? "UP Express" : `${l} line`);
  const rails = lineInfo.map((l) => `<div class="rail" style="--c:${LINE_COLOUR[l.line]}">
      <h3 id="${slugify(l.line)}">${esc(lineName(l.line))} stations</h3>
      <p class="rail-meta">${l.stations} stations · Union to ${esc(l.far.name)} · ${l.km} km</p>
      <ol>${l.path.map((s) => `<li><a href="${esc(placeLink(s.lat, s.lng, `${s.name}${/station/i.test(s.name) ? "" : " GO Station"}, Ontario, Canada`))}">${esc(s.name)}</a>${s === union ? "" : `<small>${kmFromUnion(s)} km</small>`}</li>`).join("")}</ol></div>`);
  return {
    hero: { kicker: "GO train map", h1: "GO train map: <em>every station, line by line.</em>",
      lede: `All ${D.go.length} GO train and UP Express stations, drawn where they really are, with every line in order from Union Station. Click a station to open the map around it: schools, groceries and parks within reach of the platform.` },
    figure: `${goFigure(D.go)}<p class="caption"><b>Fig. 1</b> Stations at their real positions; lines join them in order out from Union. Click a station to open the map. Not an official GO Transit map.</p>
      <ul class="legend">${order.map((l) => `<li><i style="background:${LINE_COLOUR[l]}"></i>${esc(l)}</li>`).join("")}</ul>`,
    wideFigure: true,
    sections: [
      { label: "At a glance", h2: "The GO train lines", intro: "Straight-line distance from Union Station to the farthest station on each line.", html: `${dataTable(["Line", "Stations", "Runs from Union to", "Distance"], lineInfo.map((l) => [lineName(l.line), String(l.stations), l.far.name, `${l.km} km`]))}` },
      { label: "Line by line", h2: "Every GO station, in order from Union", intro: "Each station opens the House Hunt map around it, without using a free search. The number beside it is the straight-line distance from Union.", html: `<nav class="jump" aria-label="Lines">${lineInfo.map((l) => `<a href="#${slugify(l.line)}">${esc(lineName(l.line))}</a>`).join("")}</nav><div class="rails">${rails.join("")}</div>` },
    ],
    faq: [
      ["How many GO train stations are there?", `This map has ${D.go.length} GO train and UP Express stations, counting Union Station once, taken from Metrolinx's published timetable.`],
      ["Which GO train line is the longest?", `The ${longest.line} line reaches farthest: ${longest.km} km in a straight line from Union to ${longest.far.name}, with ${longest.stations} stations.`],
      ["Is there a GO train from Kitchener to Toronto?", `Yes. The Kitchener line runs from Union Station through ${listNames(kitchener.path.slice(1, -1).filter((_, i, a) => i % Math.ceil(a.length / 5) === 0).map((s) => s.name))} to ${kitchener.far.name}, ${kitchener.stations} stations in all.`],
      ["Which stations are on the Lakeshore West line?", `${lakeshoreWest.stations} stations from Union to ${lakeshoreWest.far.name}: ${listNames(lakeshoreWest.path.map((s) => s.name))}.`],
      ["Does it show GO bus stops?", "No, only train stations. Bus stops are left out to keep the map readable."],
      ["How do I see the commute from a house to Union?", "Search the house, then add Union Station as a commute place. You'll see the drive and the train trip arriving 8:30 am on a weekday."],
    ],
    related: ["commute-time", "whats-nearby", "school-ratings"],
  };
}

function nearbyPage(D) {
  const keys = ["union", "springdale", "newton", "naperville"];
  const figures = keys.map((k, i) => {
    const pts = D.nearby[k].flatMap((c) => c.points.map(([lat, lng, name]) => ({ lat, lng, color: c.color, r: 4.6, title: `${c.icon} ${name || c.label}` })));
    const fig = mapFigure({ center: SAMPLES[k], radiusKm: 1.5, rings: [0.5, 1, 1.5], points: pts, title: `Neighbourhood map: everything within 1.5 km of ${SAMPLES[k].name}, by category` });
    return panel(k, i, `${fig}<p class="caption"><b>Fig. ${i + 1}</b> ${pts.length} places within 1.5 km of ${esc(SAMPLES[k].name)}, in the map's own category colours. <a href="${esc(sampleLink(k))}">Open this on the map →</a></p>`);
  });
  const labels = [];
  for (const k of keys) for (const c of D.nearby[k]) if (!labels.find((l) => l.label === c.label || (l.id.startsWith("grocery-chains") && c.id.startsWith("grocery-chains")))) labels.push(c);
  const row = (c) => {
    const cells = keys.map((k) => D.nearby[k].find((x) => x.label === c.label || (c.id.startsWith("grocery-chains") && x.id.startsWith("grocery-chains"))));
    const max = Math.max(1, ...cells.map((x) => (x ? x.count : 0)));
    return `<tr><th scope="row"><span aria-hidden="true">${c.icon}</span> ${esc(c.id.startsWith("grocery-chains") ? "Big grocery chains" : c.label)}</th>${cells.map((x) => x == null
      ? `<td class="na">n/a</td>`
      : `<td><span class="cnt">${x.count}</span><span class="hbar"><i style="width:${(x.count / max) * 100}%;background:${c.color}"></i></span></td>`).join("")}</tr>`;
  };
  const count = (k, label) => (D.nearby[k].find((c) => c.label === label) || { count: 0 }).count;
  return {
    hero: { kicker: "Neighbourhood amenities", h1: "What's near this address? <em>See the street before you buy.</em>",
      lede: "Listings tell you about the kitchen. House Hunt tells you about the street: the schools, grocery stores, transit, places of worship, parks and malls around any address in Canada or the US, sorted by drive time." },
    figure: `${tabs(keys, "Sample neighbourhood")}${figures.join("")}
      <ul class="legend">${D.nearby.union.filter((c) => c.points.length).slice(0, 8).map((c) => `<li><i style="background:${c.color}"></i>${esc(c.label.replace(/,.*/, " and others"))}</li>`).join("")}</ul>`,
    sections: [
      { label: "Real counts", h2: "Neighbourhood amenities within 2 km: four very different places", intro: `Counted from the map's open data. Downtown Toronto has ${count("union", "Park")} parks within 2 km of Union Station; Springdale in Brampton has ${count("springdale", "Indian grocery store")} Indian grocery stores and ${count("springdale", "Hindu temple")} Hindu temples. This is the kind of difference a listing photo never shows.`, html: `<div class="table-scroll"><table class="compare">
        <caption class="sr-only">Number of places within 2 km of each sample address, by category</caption>
        <thead><tr><th></th>${keys.map((k) => `<th scope="col">${esc(SAMPLES[k].short)}</th>`).join("")}</tr></thead>
        <tbody>${labels.map(row).join("")}</tbody></table></div>` },
      { label: "Compared", h2: "What is a Walk Score, and how is this different?", html: `<div class="explain-cols">
        <p><b>A Walk Score</b> is a single number from 0 to 100 that rates how walkable an address is, from the distance to nearby shops, schools and services.</p>
        <p><b>House Hunt</b> shows the places themselves: which schools and how they score, which grocery stores, which stations, and how long each takes to reach by car.</p>
        <p><b>Use both.</b> A score tells you a street is walkable; the map tells you whether the things you'll actually walk or drive to are there.</p></div>` },
      { label: "Make it yours", h2: "Look for what matters to you", html: `<ul class="notes">
        <li><b>Add any category:</b> hospitals, gyms, gurdwaras, bakeries, dog parks. Type it and it appears on the map.</li>
        <li><b>Pin what's missing:</b> if the open data doesn't know your favourite grocer, add it yourself.</li>
        <li><b>Share a house:</b> send a link that opens straight to it, with everything around it.</li></ul>` },
    ],
    faq: [
      ["How can I see what's near an address?", "Type the address into House Hunt. The map shows schools, grocery stores, transit, malls, community centres, places of worship and parks around it, each list sorted by drive time, with the route to the closest."],
      ["Where does the place data come from?", "From the Overture Maps Foundation's open places data (about 9 million places in Canada and the US) and OpenStreetMap."],
      ["Does House Hunt have a walk score?", "Not yet. It sorts places by drive time and shows straight-line distance; a walking view is on the list."],
      ["Can I search for something that isn't listed?", "Yes. Add any category by name, such as hospital, gym or daycare, and House Hunt finds those places around every house you search."],
    ],
    related: ["school-ratings", "commute-time", "house-hunting-checklist"],
  };
}

const CHECKLIST = [
  ["The neighbourhood", [
    ["Schools nearby, and which ones the house is zoned for", "school-ratings", "Zoned schools affect resale value even if you have no children."],
    ["Your commute: drive and transit, at rush hour", "commute-time", "Test the real trip on a weekday morning before you commit."],
    ["Grocery stores, pharmacy and everyday shopping within a short drive", "whats-nearby", "You'll make these trips every week; a few minutes adds up."],
    ["Transit stations within walking or a short drive", "go-train-map", "Being near a train station also tends to help resale."],
    ["Parks, community centres and places of worship you'll use", "whats-nearby", "Check the ones you'll actually use, not just the count."],
    ["Visit at night and on a weekend: noise, traffic and parking", null, "A quiet street at 2 pm can be busy at 8 am or on a Saturday night."],
    ["Planned construction or rezoning nearby", null, "Check the city's planning and development site for applications near the house."],
  ]],
  ["The house (home inspection checklist)", [
    ["Roof age and condition, and signs of leaks in the attic", null, "Ask when the roof was last replaced; a new roof is a major expense."],
    ["Furnace, air conditioner and water heater: age, owned or rented", null, "Rented equipment comes with a monthly contract you take over."],
    ["Windows, insulation and the energy bills for the last year", null, "Ask the seller for a year of utility bills."],
    ["Foundation cracks, damp basement or a sump pump", null, "Water damage is one of the costliest problems to fix."],
    ["Electrical panel size and any old wiring", null, "Older wiring, like knob and tube, can affect insurance."],
    ["Water pressure, drains and signs of past flooding", null, "Run taps, flush toilets and look for stains under sinks."],
    ["Book a professional home inspection before the offer is firm", null, "Make the offer conditional on inspection where the market allows."],
  ]],
  ["The paperwork", [
    ["Property taxes, and any special assessments", null, "Taxes vary a lot between neighbouring towns."],
    ["For condos: the status certificate, reserve fund and monthly fees", null, "Have your lawyer review it; a thin reserve fund can mean special assessments."],
    ["Permits for past renovations and additions", null, "Unpermitted work can be a problem when you sell or insure."],
    ["What's included: appliances, light fixtures, window coverings", null, "Get everything included written into the offer."],
    ["Title search and survey", null, "Your lawyer or notary arranges these before closing."],
  ]],
  ["The money", [
    ["Mortgage pre-approval, and how long the rate is held", null, "A pre-approval tells you your budget and holds a rate while you look."],
    ["Down payment and closing costs: land transfer tax, legal fees, moving", null, "Closing costs commonly add a few percent of the price on top of the down payment."],
    ["Home insurance quote for this address", null, "Quotes can differ by street, for example near flood zones."],
    ["First-time buyer programmes you qualify for", null, "Check federal and provincial or state programmes before you sign."],
  ]],
];

function checklistPage() {
  const total = CHECKLIST.reduce((n, [, items]) => n + items.length, 0);
  return {
    hero: { kicker: "House hunting checklist", h1: "House hunting checklist: <em>${total} things to check before you buy.</em>".replace("${total}", total),
      lede: `A free, printable checklist for buying a house in Canada or the US: the neighbourhood, the home inspection, the paperwork and the money. The neighbourhood checks open the map, so you can tick them off before the viewing. Your ticks stay in this browser.` },
    figure: `<div class="progress-card">
        <svg viewBox="0 0 120 120" class="ring" aria-hidden="true"><circle cx="60" cy="60" r="50" fill="none" stroke="${GRID}" stroke-width="12"/><circle id="ring" cx="60" cy="60" r="50" fill="none" stroke="${CORAL}" stroke-width="12" stroke-linecap="round" stroke-dasharray="0 314" transform="rotate(-90 60 60)"/></svg>
        <p class="progress-num"><b id="done">0</b> of ${total}</p>
        <ul class="progress-parts">${CHECKLIST.map(([h], gi) => `<li><span>${esc(h.replace(/ \(.*\)/, ""))}</span><b data-part="${gi}">0/${CHECKLIST[gi][1].length}</b></li>`).join("")}</ul>
        <div class="checklist-tools"><button type="button" id="print">Print</button><button type="button" id="clear">Clear ticks</button></div>
      </div>`,
    noSearch: true,
    sections: [
      { label: "The list", h2: "The house hunting checklist", html: `<div class="checklist">${CHECKLIST.map(([heading, items], gi) => `<fieldset><legend>${esc(heading)}</legend><ul>
${items.map(([text, t, why], i) => `<li><label><input type="checkbox" data-id="${gi}-${i}" data-part="${gi}"><span>${esc(text)}<small class="why">${esc(why)}</small>${t ? `<a class="tip" href="/tools/${t}/">${esc(tool[t].card)} →</a>` : ""}</span></label></li>`).join("\n")}
</ul></fieldset>`).join("")}</div>` },
      { label: "How to use it", h2: "When to check what", html: `<ol class="steps-list">
        <li><b>Before the viewing:</b> do the neighbourhood checks on the map. Ten minutes at home can rule a house out before you spend a Saturday on it.</li>
        <li><b>At the viewing:</b> go through the house list. Take photos of the furnace label, the electrical panel and anything that looks damp.</li>
        <li><b>Before the offer:</b> work through the paperwork and the money with your realtor, lawyer and lender, and book the home inspection.</li></ol>` },
    ],
    faq: [
      ["What should I look for when house hunting?", "Look at three things: the neighbourhood (schools, commute, shops, noise), the house itself (roof, furnace, foundation, water, wiring) and the paperwork (taxes, permits, condo documents). This checklist covers all three."],
      ["Is this checklist saved?", "Your ticks are kept in this browser only. Nothing is sent to House Hunt or anyone else. Use Print for a paper copy."],
      ["Does this replace a home inspection?", "No. It helps you spot problems early, but a professional home inspection checks far more and is worth making a condition of your offer."],
      ["How does House Hunt help with the neighbourhood checks?", "Search the house on the map to see schools with test scores, groceries, transit and your commute in one place, before you visit."],
    ],
    related: ["whats-nearby", "school-ratings", "commute-time"],
    script: `(() => {
    const KEY = "hh.checklist", boxes = [...document.querySelectorAll(".checklist input")];
    let ticked = {};
    try { ticked = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch {}
    const show = () => {
      const done = boxes.filter((b) => b.checked).length;
      document.getElementById("done").textContent = done;
      document.getElementById("ring").setAttribute("stroke-dasharray", (314 * done / boxes.length).toFixed(1) + " 314");
      for (const el of document.querySelectorAll(".progress-parts b")) {
        const mine = boxes.filter((b) => b.dataset.part === el.dataset.part);
        el.textContent = mine.filter((b) => b.checked).length + "/" + mine.length;
      }
    };
    for (const b of boxes) {
      b.checked = Boolean(ticked[b.dataset.id]);
      b.addEventListener("change", () => { ticked[b.dataset.id] = b.checked; try { localStorage.setItem(KEY, JSON.stringify(ticked)); } catch {} show(); });
    }
    document.getElementById("print").addEventListener("click", () => print());
    document.getElementById("clear").addEventListener("click", () => { ticked = {}; for (const b of boxes) b.checked = false; try { localStorage.removeItem(KEY); } catch {} show(); });
    show();
  })();`,
  };
}


// ----- house age map -----

// The Toronto area in hexagons, coloured by median build year (also the card thumbnail).
function ageFigure(A, w = 600, h = 480) {
  const { box, size, cells } = A.fig;
  const [x0, y0] = HouseAge.toMercator(box.south, box.west), [x1, y1] = HouseAge.toMercator(box.north, box.east);
  const k = Math.min(w / (x1 - x0), h / (y1 - y0));
  const ox = (w - (x1 - x0) * k) / 2, oy = (h - (y1 - y0) * k) / 2;
  const P = ([x, y]) => [ox + (x - x0) * k, h - oy - (y - y0) * k];
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="agefig" class="fig">`,
    `<title id="agefig">Hexagon map of the Toronto area, each hexagon coloured by the median year its homes were built</title>`,
    `<rect width="${w}" height="${h}" fill="${PAPER}"/>`];
  for (const [q, r, year] of cells) {
    const c = HouseAge.classOf(year);
    const d = HouseAge.hexCorners(q, r, size).map((p, i) => `${i ? "L" : "M"}${P(p).map((v) => v.toFixed(1)).join(" ")}`).join("") + "Z";
    out.push(`<path d="${d}" fill="${c.color}" fill-opacity=".85" stroke="${PAPER}" stroke-width="1.5"><title>Median home built ${HouseAge.yearText(year)}</title></path>`);
  }
  const place = (lat, lng) => P(HouseAge.toMercator(lat, lng));
  for (const [name, lat, lng] of [["Toronto", 43.6532, -79.3832], ["Mississauga", 43.589, -79.644], ["Brampton", 43.7315, -79.7624], ["Markham", 43.8561, -79.337], ["Oakville", 43.4675, -79.6877], ["Vaughan", 43.8372, -79.5083]]) {
    const [x, y] = place(lat, lng);
    out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${INK}" stroke="${PAPER}" stroke-width="1.5"/><text x="${(x + 7).toFixed(1)}" y="${(y + 4).toFixed(1)}" font-family="${MONO}" font-size="12" font-weight="700" fill="${INK}" paint-order="stroke" stroke="${PAPER}" stroke-width="4">${esc(name)}</text>`);
  }
  out.push(`<rect width="${w}" height="${h}" fill="none" stroke="${INK}" stroke-opacity=".18"/></svg>`);
  return out.join("\n");
}

function houseAgePage(D) {
  const A = D.houseAge, H = HouseAge;
  const on = A.ontario, onTotal = on.homes;
  const pct = (n, total) => Math.round(n / total * 100);
  const onOld = pct(on.counts[0], onTotal), onPre81 = pct(on.counts[0] + on.counts[1], onTotal), onNew = pct(on.counts.slice(4).reduce((a, b) => a + b, 0), onTotal);
  const cities = A.cities.map((c) => {
    const t = H.sum(c.counts);
    return { ...c, homes: t, year: H.medianYear(c.counts), old: pct(c.counts[0], t), pre81: pct(c.counts[0] + c.counts[1], t), recent: pct(c.counts.slice(4).reduce((a, b) => a + b, 0), t) };
  });
  const byYear = cities.slice().sort((a, b) => a.year - b.year);
  const oldest = byYear[0], newest = byYear[byYear.length - 1];
  const city = (n) => cities.find((c) => c.name === n);
  const legend = `<ol class="age-ramp">${H.CLASSES.map((c) => `<li><i style="background:${c.color}"></i><span>${esc(c.label).replace("Before ", "&lt;").replace(/^(\d{4})–(\d{4})$/, (m, a, b) => `${a}–${b.slice(2)}`)}</span></li>`).join("")}</ol>`;
  return {
    hero: { kicker: "House age map", h1: "How old are the houses? <em>Ontario, hexagon by hexagon.</em>",
      lede: `Every Ontario neighbourhood coloured by when its homes were built, from the 2021 census. Pan and zoom the map above: each hexagon shows the median year built and how many homes it covers. Point at or tap one to see its homes by decade. Across Ontario, ${onPre81}% of homes were built before 1981.` },
    head: `<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">\n  <link rel="stylesheet" href="/tools/house-age.css?v=10">`,
    scripts: ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "/tools/house-age.js?v=10"],
    fullMap: true,
    figure: `<div class="age-stage">
        <div id="age-map" class="age-map">${ageFigure(A)}</div>
        <div class="age-card age-head">
          <h1>How old are the houses? <em>Ontario, hexagon by hexagon.</em></h1>
          <div class="age-tools"><div id="age-cities" class="age-cities" aria-label="Jump to a city"></div><button type="button" id="age-locate" class="age-locate" hidden>Near me</button></div>
        </div>
        <aside id="age-panel" class="age-card age-panel" aria-live="polite">
          <div class="ap-legend"><p class="ap-what">Median year built</p>${legend}</div>
          <div id="age-panel-body"><p class="ap-what">All of Ontario</p><p class="ap-year"><b>${H.yearText(on.median)}</b><span>median year built</span></p><p class="ap-homes">${onTotal.toLocaleString("en-CA")} homes counted</p></div>
        </aside>
        <a class="age-more" href="#about">About this map <span aria-hidden="true">↓</span></a>
      </div>`,
    caption: `<b>The map</b> shows the median year built of occupied homes, from the 2021 census. The number in a hexagon is that year; the small number is the homes counted. Zoom in for smaller hexagons, down to ${A.levels[A.levels.length - 1] * 2} km across.`,
    sections: [
      { label: "By city", h2: "How old are the homes in Ontario's cities?", intro: `Homes within 5 km of each downtown, from the census. Downtowns are often older than their suburbs, except where condo towers have gone up since 2000. The oldest housing here is in ${oldest.name} (median ${H.yearText(oldest.year)}); the newest in ${newest.name} (median ${newest.year}).`,
        html: dataTable(["Within 5 km of downtown", "Median year built", "Built before 1961", "Built before 1981", "Built since 2001", "Homes counted"],
          byYear.map((c) => [c.name, H.yearText(c.year), `${c.old}%`, `${c.pre81}%`, `${c.recent}%`, c.homes.toLocaleString("en-CA")])) },
      { label: "How to read it", h2: "What the median year built means", html: `<div class="explain-cols">
        <p><b>The year in a hexagon</b> is the median: half the homes in it were built before that year, half after. Older and newer homes are usually mixed together, so look at the breakdown by decade too.</p>
        <p><b>It's an estimate within a period.</b> The census records the period a home was built in, such as 1961 to 1980, not the exact year. The map assumes homes are spread evenly within each period. That's why "before 1961" is as precise as it gets for older streets.</p>
        <p><b>Homes, not buildings.</b> The census counts occupied homes, so a condo tower with 400 units counts 400 times and a detached house once. Hexagons with fewer than 20 homes are left out.</p>
      </div>` },
      { label: "Why it matters", h2: "What a house's age tells you before a viewing", intro: "The decade a house was built hints at what to ask about and what the home inspector should look for. Every house is different, and many older homes have been updated, so treat these as questions, not answers.", html: dataTable(["Built", "Ask about", "Across Ontario"], [
        ["Before 1961", "Knob-and-tube wiring, galvanized or lead water pipes, old plaster and lath, foundation cracks and wet basements, asbestos in old insulation and tiles", `${onOld}% of homes`],
        ["1961–1980", "Aluminum wiring (common from the mid-1960s to the late 1970s), urea formaldehyde foam insulation (banned in Canada in 1980), asbestos, original windows", `${pct(on.counts[1], onTotal)}% of homes`],
        ["1981–2000", "Poly-B plastic water pipes (used into the late 1990s), roof, furnace and windows reaching the end of their life", `${pct(on.counts[2] + on.counts[3], onTotal)}% of homes`],
        ["2001–2021", "Builder-grade finishes, what's left of the new home warranty (in Ontario, Tarion covers major structural defects for 7 years), settling and grading", `${onNew}% of homes`],
      ]) },
      { label: "Sources", h2: "Where the house age data comes from", html: dataTable(["What", "Source", "Licence"], [
        ["Homes by period of construction", "Statistics Canada, 2021 Census of Population, Census Profile (25% sample), by dissemination area", "Open Government Licence - Canada"],
        ["Where each area is", "Statistics Canada, 2021 Census cartographic boundary files", "Open Government Licence - Canada"],
        ["Base map", "OpenStreetMap contributors", "ODbL"],
      ]) + `<p class="muted small">Each of Ontario's ${on.areas.toLocaleString("en-CA")} dissemination areas (about 400 to 700 people) is placed at the centre of its outline, and its homes are added to the hexagon that centre falls in. Statistics Canada rounds counts and leaves out very small areas to protect privacy, so totals are close to, not exactly, the census total.</p>` },
    ],
    faq: [
      ["How do I find out how old a house is?", "The listing usually gives an approximate age, and the seller or their agent can often say more. Building permits from the city, the property's MPAC assessment record and a home inspection can confirm it. This map shows the typical age of homes around a house, which tells you what to expect on the street."],
      ["How old are most houses in Ontario?", `The median Ontario home was built around ${on.median}: ${onPre81}% of occupied homes were built before 1981 and ${onNew}% since 2001, according to the 2021 census.`],
      ["Which Ontario cities have the oldest homes?", `Among the cities listed above, the oldest housing near downtown is in ${listNames(byYear.slice(0, 3).map((c) => c.name))}, where most homes were built before 1981. The newest is in ${listNames(byYear.slice(-3).reverse().map((c) => c.name))}.`],
      ["How old are the homes in Toronto?", `Within 5 km of downtown Toronto the median home was built around ${city("Toronto").year}, pulled newer by condo towers: ${city("Toronto").old}% of homes there were built before 1961 and ${city("Toronto").recent}% since 2001. Zoom the map into a neighbourhood to see its own mix.`],
      ["Is an older house a bad buy?", "Not necessarily. Many older homes are well built and have been updated, and older neighbourhoods often have big trees, walkable streets and established schools. Budget for a thorough inspection and for updates to wiring, plumbing and insulation if they haven't been done."],
      ["How current is the data?", "It's from the 2021 census, the latest that reports when homes were built. Areas that have grown since 2021 will have more new homes than the map shows. Results from the 2026 census start coming out in 2027."],
      ["Does it cover all of Canada?", "Ontario for now. The census has the same data for every province, and other provinces may follow."],
    ],
    related: ["whats-nearby", "house-hunting-checklist", "school-ratings"],
  };
}

// Search titles (under 60 characters with " | House Hunt") and descriptions (under 155).
const META = {
  "school-ratings": ["Ontario school rankings and ratings by address", "Ontario school rankings by board and school ratings near any address: EQAO results on a map, plus BC, Alberta and US schools. Free, no sign-up."],
  "school-zone-lookup": ["School zone lookup: zoned schools by address", "Free school zone lookup by address: see the elementary, middle and high schools a house is zoned for, with the boundary on a map and school scores."],
  "commute-time": ["Commute time calculator: drive and transit", "Free commute time calculator for house hunters: drive and public transit time from any house to work or school, compared side by side. Canada and US."],
  "go-train-map": ["GO train map: all GO stations, line by line", "GO train map with every GO and UP Express station at its real location, line by line from Union. Click a station to see schools and shops near it."],
  "whats-nearby": ["What's near this address? Neighbourhood map", "See what's near any address in Canada or the US: schools, grocery stores, transit, parks, malls and places of worship, sorted by drive time. Free."],
  "house-age-map": ["House age map: how old are Ontario's homes?", "Map of Ontario home ages from the 2021 census: the median year built in every neighbourhood, in hexagons you can pan and zoom. Free, no sign-up."],
  "house-hunting-checklist": ["House hunting checklist: 23 things to check", "Free printable house hunting checklist for Canada and the US: neighbourhood, home inspection, paperwork and money, with neighbourhood checks done for you."],
};

const BUILDERS = { "school-ratings": schoolRatingsPage, "school-zone-lookup": zonePage, "commute-time": commutePage, "go-train-map": goPage, "whats-nearby": nearbyPage, "house-hunting-checklist": checklistPage, "house-age-map": houseAgePage };

// ---------- page shell ----------

function dataTable(head, rows) {
  return `<div class="table-scroll"><table class="data-table"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function head({ title, description, path, jsonld, image = `${SITE}/share.png`, extra = "" }) {
  const url = `${SITE}${path}`;
  return `<!doctype html>
<html lang="en-CA">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} | House Hunt</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#f3ede1">
  <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="manifest" href="/site.webmanifest">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="House Hunt">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${image}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/tools/tools.css?v=${CSS_V}">
${extra ? `  ${extra}\n` : ""}${jsonld.map((j) => `  <script type="application/ld+json">${JSON.stringify(j)}</script>`).join("\n")}
</head>
<body>
  <header class="bar"><div class="wrap">
    <a class="brand" href="/"><span class="brand-mark" aria-hidden="true">⌂</span> House Hunt</a>
    <nav>
      <a href="/tools/">Tools</a>
      <a class="hide-sm" href="${GITHUB}" target="_blank" rel="noopener">Open source</a>
      <a class="open-map" href="/">Open the map</a>
    </nav>
  </div></header>
`;
}

function searchForm(slug, label = "Search") {
  return `<form class="search" action="/" method="get" role="search">
        <span class="search-pin" aria-hidden="true"></span>
        <input type="search" name="q" placeholder="Enter a house address" aria-label="House address" required
               autocomplete="street-address" enterkeyhint="search">
        <input type="hidden" name="from" value="${esc(slug)}">
        <button type="submit">${esc(label)}</button>
      </form>`;
}

function footer(slug, D, script = "", scripts = []) {
  return `  <footer><div class="wrap">
    <p class="foot-brand"><b>⌂ House Hunt</b> is free, open source and built on open data. No ads.</p>
    <p class="foot-links"><a href="/">The map</a><a href="/tools/">All tools</a><a href="${GITHUB}" target="_blank" rel="noopener">GitHub</a><a href="/data/ATTRIBUTION.txt">Data credits</a></p>
    <p class="foot-note">Figures on these pages use the map data built ${esc(D.dataBuilt || "")}. Places © Overture Maps Foundation and OpenStreetMap contributors; school results from the provincial ministries and the US Department of Education.</p>
  </div></footer>
  <script>
  for (const tab of document.querySelectorAll(".tabs [data-show]")) tab.addEventListener("click", () => {
    const key = tab.dataset.show;
    for (const t of tab.parentElement.children) t.setAttribute("aria-selected", t === tab);
    for (const el of document.querySelectorAll("[data-sample]")) el.hidden = el.dataset.sample !== key;
  });
  const calc = document.getElementById("calc");
  if (calc) {
    const a = document.getElementById("calc-a"), b = document.getElementById("calc-b");
    const run = () => {
      document.getElementById("calc-a-out").textContent = a.value + " min";
      document.getElementById("calc-b-out").textContent = b.value + " min";
      const diff = Math.abs(b.value - a.value) * 2 * 230 / 60, longer = Number(b.value) >= Number(a.value) ? "B" : "A";
      calc.querySelector(".calc-result").innerHTML = diff === 0 ? "Same commute from both. Pick on something else."
        : "House " + longer + " costs you <b>" + Math.round(diff) + " hours</b> more a year: <b>about " + Math.round(diff / 24) + " days</b>, awake and on the road.";
    };
    a.addEventListener("input", run); b.addEventListener("input", run); run();
  }
  ${script}
  </script>
${scripts.map((src) => `  <script src="${esc(src)}"></script>\n`).join("")}  <script src="/track.js?v=80"></script>
  <script>Track.send("page_view", { tool: ${JSON.stringify(slug)} });</script>
</body>
</html>
`;
}

const card = (t) => `<li><a href="/tools/${t.slug}/"><span class="card-fig"><img src="/tools/fig/${t.slug}.svg" alt="" loading="lazy" width="600" height="480"></span><span class="card-text"><small>Tool ${t.n}</small><b>${esc(t.card)}</b><span class="d">${esc(t.cardText)}</span></span></a></li>`;

function toolPage(t, D) {
  const p = BUILDERS[t.slug](D);
  const [title, description] = META[t.slug];
  const path = `/tools/${t.slug}/`;
  const jsonld = [
    { "@context": "https://schema.org", "@type": "WebApplication", name: t.card, url: `${SITE}${path}`, description,
      applicationCategory: "LifestyleApplication", operatingSystem: "Any", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      isPartOf: { "@type": "WebSite", name: "House Hunt", url: `${SITE}/` } },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "House Hunt", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: "Tools", item: `${SITE}/tools/` },
      { "@type": "ListItem", position: 3, name: t.card, item: `${SITE}${path}` }] },
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: p.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
  const sections = p.sections.map((s, i) => `  <section class="block"><div class="wrap">
      <p class="label"><span>§${i + 1}</span> ${esc(s.label)}</p>
      <h2>${esc(s.h2)}</h2>
      ${s.intro ? `<p class="intro">${s.introHtml ? s.intro : esc(s.intro)}</p>` : ""}
      ${s.html}
  </div></section>
`).join("");
  jsonld.push({ "@context": "https://schema.org", "@type": "WebPage", name: title, url: `${SITE}${path}`, description, dateModified: LASTMOD,
    inLanguage: "en-CA", isPartOf: { "@type": "WebSite", name: "House Hunt", url: `${SITE}/` } });
  return head({ title, description, path, jsonld, image: `${SITE}/tools/og/${t.slug}.png`, extra: p.head }) + `  <main>
${p.fullMap ? `  <section class="fullmap" aria-label="${esc(t.card)}">${p.figure}</section>\n` : ""}  <section class="hero${p.wideFigure ? " hero-wide" : ""}${p.fullMap ? " hero-solo" : ""}"${p.fullMap ? ' id="about"' : ""}><div class="wrap">
    <div class="hero-text">
      <p class="crumbs"><a href="/">House Hunt</a> / <a href="/tools/">Tools</a> / <span>${esc(t.card)}</span></p>
      <p class="kicker">${esc(p.hero.kicker)}</p>
      ${p.fullMap ? "" : `<h1>${p.hero.h1}</h1>`}
      <p class="lede">${esc(p.hero.lede)}</p>${p.caption ? `\n      <p class="caption">${p.caption}</p>` : ""}
      ${p.noSearch ? "" : `${searchForm(t.slug)}
      <p class="fine">Free for any address in Canada or the US. No ads, no sign-up for your first searches.</p>`}
      <p class="updated">Updated <time datetime="${LASTMOD}">${longDate(LASTMOD)}</time> with data from ${longDate(D.dataBuilt)}</p>
    </div>
    ${p.fullMap ? "" : `<figure class="hero-fig">${p.figure}</figure>`}
  </div></section>
${sections}  <section class="block faq"><div class="wrap">
      <p class="label"><span>§${p.sections.length + 1}</span> Questions</p>
      <h2>${esc(p.faqTitle || `${t.card}: questions and answers`)}</h2>
${p.faq.map(([q, a]) => `      <details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n")}
  </div></section>
  <section class="block related"><div class="wrap">
      <p class="label"><span>→</span> Keep going</p>
      <h2>More free tools</h2>
      <ul class="cards">${p.related.map((s) => card(tool[s])).join("")}</ul>
  </div></section>
${p.noSearch ? "" : `  <section class="cta"><div class="wrap">
      <h2>Try it on the house you're looking at.</h2>
      ${searchForm(t.slug, "Open the map")}
  </div></section>
`}  </main>
` + footer(t.slug, D, p.script || "", p.scripts);
}

function indexPage(D) {
  const path = "/tools/";
  const title = "Free house hunting tools for Canada and the US";
  const description = "Free tools for house hunters: school ratings and zones, commute times, GO trains, what's nearby, house ages and a house hunting checklist.";
  const jsonld = [{ "@context": "https://schema.org", "@type": "ItemList", name: title,
    itemListElement: TOOLS.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.card, url: `${SITE}/tools/${t.slug}/` })) }];
  const nearby = nearbyPage(D);
  return head({ title, description, path, jsonld, image: `${SITE}/tools/og/index.png` }) + `  <main>
  <section class="hero"><div class="wrap">
    <div class="hero-text">
      <p class="crumbs"><a href="/">House Hunt</a> / <span>Tools</span></p>
      <p class="kicker">Free tools</p>
      <h1>Know the street <em>before you see the house.</em></h1>
      <p class="lede">Listings show the kitchen. These tools show the schools and their scores, the commute, the trains and the shops around any address in Canada or the US, on one map.</p>
      ${searchForm("tools", "Open the map")}
    </div>
    <figure class="hero-fig">${nearby.figure}</figure>
  </div></section>
  <section class="block"><div class="wrap">
      <p class="label"><span>§1</span> The tools</p>
      <h2>Seven ways to check a neighbourhood</h2>
      <ul class="cards cards-all">${TOOLS.map(card).join("")}</ul>
  </div></section>
  <section class="block"><div class="wrap">
      <p class="label"><span>§2</span> Popular</p>
      <h2>School rankings by board and GO train lines</h2>
      <div class="popular">
        <div><h3>Ontario school rankings</h3><ul>${D.boards.filter((b) => BOARD_NAMES[b.board]).map((b) => `<li><a href="/tools/school-ratings/#${slugify(BOARD_NAMES[b.board][1])}">${esc(BOARD_NAMES[b.board][1])} school rankings</a> <small>${esc(BOARD_NAMES[b.board][2])}</small></li>`).join("")}</ul></div>
        <div><h3>GO train lines</h3><ul>${GO_LINES.map((l) => `<li><a href="/tools/go-train-map/#${slugify(l)}">${esc(l === "Union Pearson Express" ? "UP Express" : `${l} GO train`)} stations</a></li>`).join("")}</ul></div>
      </div>
  </div></section>
  <section class="block"><div class="wrap">
      <p class="label"><span>§3</span> Under the hood</p>
      <h2>One map, all open data</h2>
      <div class="stats">
        <p><b>9M</b><span>places from Overture Maps and OpenStreetMap</span></p>
        <p><b>4</b><span>sets of school results: Ontario, BC, Alberta and the US</span></p>
        <p><b>~75</b><span>rail transit agencies' timetables</span></p>
        <p><b>0</b><span>ads, and the code is <a href="${GITHUB}" target="_blank" rel="noopener">on GitHub</a></span></p>
      </div>
  </div></section>
  </main>
` + footer("tools", D);
}

// ---------- output ----------

export function buildAll(D = JSON.parse(readFileSync(SNAPSHOT, "utf8"))) {
  figId = 0;
  const files = { "public/tools/index.html": indexPage(D) };
  for (const t of TOOLS) {
    files[`public/tools/${t.slug}/index.html`] = toolPage(t, D);
  }
  // Thumbnails for the tool cards: each page's first figure, as an image file.
  for (const t of TOOLS) {
    const fig = t.slug === "house-hunting-checklist" ? checklistThumb() : BUILDERS[t.slug](D).figure.match(/<svg[\s\S]*?<\/svg>/)[0];
    files[`public/tools/fig/${t.slug}.svg`] = fig.replace(/ class="pulse"/g, "") + "\n";
  }
  // Their own sitemap, listed in robots.txt, so it never clashes with the site's main one.
  const urls = ["/tools/", ...TOOLS.map((t) => `/tools/${t.slug}/`)];
  files["public/sitemap-tools.xml"] = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url>
    <loc>${SITE}${u}</loc>
    <lastmod>${LASTMOD}</lastmod>
  </url>`).join("\n")}
</urlset>
`;
  return files;
}

function checklistThumb() {
  const rows = [0, 1, 2, 3, 4, 5].map((i) => `<rect x="150" y="${92 + i * 52}" width="26" height="26" rx="5" fill="${i < 3 ? CORAL : "#fff"}" stroke="${INK}" stroke-width="2"/>${i < 3 ? `<path d="M156 ${105 + i * 52} l6 6 l10 -12" fill="none" stroke="#fff" stroke-width="3"/>` : ""}<rect x="196" y="${99 + i * 52}" width="${[230, 190, 250, 170, 220, 200][i]}" height="12" rx="6" fill="${i < 3 ? GRID : "#d8cfbd"}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 480" role="img" aria-label="A checklist with three of six items ticked"><rect width="600" height="480" fill="${PAPER}"/>${rows}<rect width="600" height="480" fill="none" stroke="${INK}" stroke-opacity=".18"/></svg>`;
}

const OG_TITLE = { "school-ratings": "Ontario school rankings", "school-zone-lookup": "School zone lookup", "commute-time": "Commute time calculator",
  "go-train-map": "GO train map", "whats-nearby": "What's near this address?", "house-hunting-checklist": "House hunting checklist", "house-age-map": "House age map" };
// Social cards (1200x630): the page's title on the left, its own figure on the right.
function wrap(text, max) {
  const lines = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last && (last + " " + word).length <= max) lines[lines.length - 1] = last + " " + word; else lines.push(word);
  }
  return lines;
}
export function ogCards(D) {
  const cards = {};
  const items = [{ slug: "index", title: "Free house hunting tools", kicker: "Canada and the US", fig: "whats-nearby" },
    ...TOOLS.map((t) => ({ slug: t.slug, title: OG_TITLE[t.slug], kicker: t.cardText.replace(/\.$/, ""), fig: t.slug }))];
  for (const it of items) {
    const figFile = it.fig === "house-hunting-checklist" ? checklistThumb() : BUILDERS[it.fig](D).figure.match(/<svg[\s\S]*?<\/svg>/)[0];
    const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(figFile);
    const fw = 560, fh = Math.round(fw * vb[2] / vb[1]);
    const nested = figFile.replace(/<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/, `<svg x="600" y="${Math.round((630 - fh) / 2)}" width="${fw}" height="${fh}"`).replace(/ class="pulse"/g, "");
    const lines = wrap(it.title, 15);
    const kick = wrap(it.kicker, 34).slice(0, 3);
    cards[it.slug] = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#f3ede1"/>
<g stroke="${GRID}" stroke-width="1">${Array.from({ length: 26 }, (_, i) => `<line x1="${i * 48}" y1="0" x2="${i * 48}" y2="630"/>`).join("")}${Array.from({ length: 14 }, (_, i) => `<line x1="0" y1="${i * 48}" x2="1200" y2="${i * 48}"/>`).join("")}</g>
<circle cx="78" cy="86" r="22" fill="${CORAL}"/><path d="M68 89 L78 79 L88 89 M71 87 V96 H85 V87" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
<text x="112" y="96" font-family="Georgia, serif" font-size="30" font-weight="700" fill="${INK}">House Hunt</text>
${lines.map((l, i) => `<text x="56" y="${210 + i * 72}" font-family="Georgia, serif" font-size="64" font-weight="700" fill="${INK}">${esc(l)}</text>`).join("\n")}
${kick.map((l, i) => `<text x="56" y="${230 + lines.length * 72 + i * 38}" font-family="Helvetica, Arial, sans-serif" font-size="28" fill="#33403a">${esc(l)}</text>`).join("\n")}
<text x="56" y="584" font-family="Menlo, monospace" font-size="22" fill="${CORAL}" font-weight="700">househunt.pro/tools</text>
<rect x="584" y="${Math.round((630 - fh) / 2) - 16}" width="${fw + 32}" height="${fh + 32}" rx="18" fill="#fffdf8" stroke="#ddd3c1"/>
${nested}
</svg>`;
  }
  return cards;
}

export const TOOL_PAGES = TOOLS;
export { ROOT };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--refresh")) {
    const data = await extract(ROOT);
    writeFileSync(SNAPSHOT, JSON.stringify(data) + "\n");
    console.log("wrote tools/tool-pages-data.json");
  }
  if (process.argv.includes("--og")) {
    // Renders with headless Chrome (CHROME=/path/to/chrome to override). The PNGs are committed.
    const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    const dir = mkdtempSync(join(tmpdir(), "og-"));
    mkdirSync(join(ROOT, "public/tools/og"), { recursive: true });
    for (const [slug, svg] of Object.entries(ogCards(JSON.parse(readFileSync(SNAPSHOT, "utf8"))))) {
      const src = join(dir, `${slug}.html`), out = join(ROOT, `public/tools/og/${slug}.png`);
      writeFileSync(src, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}</style>${svg}`);
      execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
        "--window-size=1200,630", `--screenshot=${out}`, `file://${src}`], { stdio: "ignore" });
      console.log("wrote", `public/tools/og/${slug}.png`);
    }
  }
  for (const [rel, text] of Object.entries(buildAll())) {
    const file = join(ROOT, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log("wrote", rel);
  }
}
