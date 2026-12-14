/**
 * Scale tools: 2D size comparison + distance ladder (log/linear toggle).
 * All numbers come from facts.json / dwarf-planets.json at runtime — nothing
 * hand-copied. 2D overlay by design: true-scale planets are sub-pixel in 3D.
 */
import { facts, rawFactsById, dwarfs, auToKm } from "./model";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const NS = "http://www.w3.org/2000/svg";

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag) as SVGElementTagNameMap[K];
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

// ---- size comparison ----------------------------------------------------------

const SIZE_ORDER = ["sun", "mercury", "venus", "earth", "moon", "mars", "jupiter", "saturn", "uranus", "neptune", "pluto"];
const SIZE_COLORS: Record<string, string> = {
  sun: "#ffd75e", mercury: "#9c8e82", venus: "#e0c9a0", earth: "#3a6ea5", moon: "#b8b8b8",
  mars: "#c15930", jupiter: "#d8ca9d", saturn: "#ead6b8", uranus: "#9fe3e3", neptune: "#4b70dd",
  pluto: "#c9b7a2",
};

function buildSizes(root: HTMLElement) {
  const sec = document.createElement("section");
  sec.className = "scale-section";
  const h = document.createElement("h3");
  h.textContent = "Size comparison (true ratios)";
  sec.appendChild(h);

  const radii = new Map<string, number>();
  for (const id of SIZE_ORDER) {
    const r = rawFactsById.get(id)?.fields.meanRadiusKm?.value;
    if (r != null) radii.set(id, r);
  }
  const jup = radii.get("jupiter")!;
  const k = 170 / (2 * jup); // px per km: Jupiter's disk ≈ 170 px
  const cy = 110;
  const gap = 26;
  let x = 0;
  const sunR = radii.get("sun")! * k;
  const svg = el("svg", { viewBox: `0 0 1240 250`, role: "img",
    "aria-label": "Planets and Pluto drawn at true size ratios, Sun shown clipped at left" }) as SVGSVGElement;
  svg.style.width = "100%";
  svg.style.height = "auto";

  // Sun: clipped disk at the left edge (its true disk would be ~1700 px wide).
  const sunG = el("g", {});
  sunG.appendChild(el("circle", { cx: x - sunR * 0.62, cy, r: sunR, fill: SIZE_COLORS.sun, opacity: 0.9 }));
  svg.appendChild(sunG);
  x += sunR * 0.38 + 30;

  // Labels: big disks get labels right below; small disks (a few px wide,
  // crowded together) get leader lines down to staggered rows so text never
  // overlaps.
  let smallRow = 0;
  for (const id of SIZE_ORDER.slice(1)) {
    const r = radii.get(id)! * k;
    const g = el("g", {});
    const cx = x + r;
    g.appendChild(el("circle", { cx, cy, r: Math.max(r, 1.4), fill: SIZE_COLORS[id] }));
    const big = r >= 20;
    const yName = big ? cy + r + 24 : cy + 62 + (smallRow++ % 3) * 26;
    if (!big) {
      g.appendChild(el("line", { x1: cx, y1: cy + Math.max(r, 1.4) + 3, x2: cx, y2: yName - 14,
        stroke: "#3d5a80", "stroke-width": 0.8 }));
    }
    const name = el("text", { x: cx, y: yName, "text-anchor": "middle", class: "scale-label" });
    name.textContent = id === "moon" ? "Moon" : id === "pluto" ? "Pluto" : id[0].toUpperCase() + id.slice(1);
    const val = el("text", { x: cx, y: yName + 15, "text-anchor": "middle", class: "scale-value" });
    val.textContent = `${Math.round(radii.get(id)!).toLocaleString()} km`;
    g.append(name, val);
    svg.appendChild(g);
    x += 2 * r + gap;
  }
  sec.appendChild(svg);

  const note = document.createElement("p");
  note.className = "scale-note";
  note.textContent =
    "Disks at exact size ratios (Jupiter ≈ 170 px; the Sun's true disk would be ~1,700 px, shown clipped). " +
    "Radii: NASA NSSDCA fact sheets via the Zenodo archive. Pluto is the only dwarf planet shown — " +
    "Ceres, Haumea, Makemake and Eris have no sourced radii in the project data.";
  sec.appendChild(note);
  root.appendChild(sec);
}

// ---- distance ladder -----------------------------------------------------------

interface LadderRow { id: string; name: string; aAu: number; dwarf: boolean }

function ladderRows(): LadderRow[] {
  const rows: LadderRow[] = facts.map((f) => ({
    id: f.id, name: f.id[0].toUpperCase() + f.id.slice(1),
    aAu: f.semimajorAxisKm / auToKm, dwarf: false,
  }));
  for (const d of dwarfs) {
    rows.push({ id: d.id, name: d.shortName, aAu: d.elements.a.value, dwarf: true });
  }
  return rows.sort((p, q) => p.aAu - q.aAu);
}

function buildDistance(root: HTMLElement) {
  const sec = document.createElement("section");
  sec.className = "scale-section";
  const h = document.createElement("h3");
  h.textContent = "Distance ladder (semi-major axes)";
  sec.appendChild(h);

  const bar = document.createElement("div");
  bar.className = "scale-bar";
  const btn = document.createElement("button");
  btn.className = "toggle";
  btn.setAttribute("aria-pressed", "true");
  let log = true;
  const setLabel = () => { btn.textContent = log ? "Scale: logarithmic" : "Scale: linear"; };
  setLabel();
  btn.addEventListener("click", () => {
    log = !log;
    btn.setAttribute("aria-pressed", String(log));
    setLabel();
    draw();
  });
  bar.appendChild(btn);
  sec.appendChild(bar);

  const holder = document.createElement("div");
  sec.appendChild(holder);
  root.appendChild(sec);

  const rows = ladderRows();
  const aMin = Math.min(...rows.map((r) => r.aAu));
  const aMax = Math.max(...rows.map((r) => r.aAu));

  function xPos(a: number, W: number): number {
    if (log) {
      const lo = Math.log10(aMin * 0.7), hi = Math.log10(aMax * 1.15);
      return ((Math.log10(a) - lo) / (hi - lo)) * W;
    }
    return (a / (aMax * 1.06)) * W;
  }

  function draw() {
    holder.innerHTML = "";
    const W = 1160, cy = 120;
    const svg = el("svg", { viewBox: `0 0 ${W} 240`, role: "img",
      "aria-label": `Distance ladder, ${log ? "logarithmic" : "linear"} scale, ${rows.length} bodies` }) as SVGSVGElement;
    svg.style.width = "100%";
    svg.style.height = "auto";

    // Sun marker at the origin.
    svg.appendChild(el("circle", { cx: log ? 14 : 6, cy, r: 7, fill: "#ffd75e" }));
    const sunLbl = el("text", { x: log ? 14 : 6, y: cy - 16, "text-anchor": log ? "middle" : "start", class: "scale-label" });
    sunLbl.textContent = "Sun";
    svg.appendChild(sunLbl);

    // Baseline.
    svg.appendChild(el("line", { x1: 0, y1: cy, x2: W, y2: cy, stroke: "#3d5a80", "stroke-width": 1.5 }));

    // Alternate sides; push a label a tier further out when the previous one
    // on the same side is close (the outer system crowds on a log ruler).
    const lastX: Record<"up" | "down", number> = { up: -1e9, down: -1e9 };
    const tier: Record<"up" | "down", number> = { up: 0, down: 0 };
    rows.forEach((r, i) => {
      const side: "up" | "down" = i % 2 === 0 ? "up" : "down";
      const dir = side === "up" ? -1 : 1;
      const x = xPos(r.aAu, W);
      if (x - lastX[side] < 95) tier[side] = (tier[side] + 1) % 3;
      else tier[side] = 0;
      lastX[side] = x;
      const lineEnd = cy + dir * (30 + tier[side] * 26);
      svg.appendChild(el("line", { x1: x, y1: cy + dir * 6, x2: x, y2: lineEnd,
        stroke: r.dwarf ? "#8a7aa0" : "#7aa0c9", "stroke-width": r.dwarf ? 1.2 : 1.8 }));
      svg.appendChild(el("circle", { cx: x, cy, r: r.dwarf ? 3.4 : 4.6, fill: r.dwarf ? "#8a7aa0" : "#7aa0c9" }));
      const lbl = el("text", { x, y: side === "up" ? lineEnd - 30 : lineEnd + 18, "text-anchor": "middle", class: "scale-label" });
      lbl.textContent = r.name;
      const val = el("text", { x, y: side === "up" ? lineEnd - 16 : lineEnd + 31, "text-anchor": "middle", class: "scale-value" });
      val.textContent = `${r.aAu.toFixed(2)} AU`;
      svg.append(lbl, val);
    });
    holder.appendChild(svg);
  }
  draw();

  const note = document.createElement("p");
  note.className = "scale-note";
  note.textContent =
    "Semi-major axes: facts.json (planets, NSSDC via Zenodo) and dwarf-planets.json (SBDB). " +
    "In the linear view the eight planets crowd into the first ~45% of the ruler — that is the " +
    "Solar System's actual layout. Purple marks dwarf planets.";
  sec.appendChild(note);
}

let built = false;
export function initScaleTools() {
  if (built) return;
  built = true;
  const root = $("scale-body");
  buildSizes(root);
  buildDistance(root);
  $("btn-scale").addEventListener("click", () => ($("scale") as HTMLDialogElement).showModal());
}