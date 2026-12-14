import * as THREE from "three";
import { createScene, eclToThree, DWARF_DECOR_KM, type SceneHandles } from "./scene";
import { SimClock } from "./time";
import { bodies, facts, dwarfs, dwarfById, dwarfPosition, position, auToKm, rawFactsById, factsSource, glossaryBySlug } from "./model";
import { dateToJD, jdToDate } from "./kepler";
import { findEvents, type SkyEvent } from "./events";
import { openGlossary, initGlossary } from "./glossary";
import { initScaleTools } from "./scaletools";
import { initQuiz } from "./quiz";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const $input = (id: string) => $(id) as HTMLInputElement;
const $select = (id: string) => $(id) as HTMLSelectElement;
const $dialog = (id: string) => $(id) as HTMLDialogElement;

const clock = new SimClock();
let scene: SceneHandles;
let earthView = false;
let followId: string | null = null;
let selectedId: string | null = null;
let trueScale = false;
let dwarfsOn = false;
// Opt-in diagnostic hook: mirrors camera state into document.title so the
// Earth-View framing can be verified headlessly (--dump-dom). Gated off by default.
const DEBUG = new URLSearchParams(location.search).get("debug") === "1";

// ---- labels ----
const labelLayer = $("labels");
const labelEls = new Map<string, HTMLButtonElement>();
function initLabels() {
  for (const id of ["sun", ...bodies.map((b) => b.id), "moon"]) {
    const el = document.createElement("button");
    el.className = "body-label";
    // The label layer is aria-hidden (the scene is decorative for AT; the data
    // table is the accessible fallback), so keep the buttons out of the tab
    // order too — mouse clicks still work.
    el.tabIndex = -1;
    el.textContent = id === "sun" ? "Sun" : id === "moon" ? "Moon" : bodies.find((b) => b.id === id)!.name;
    el.addEventListener("click", () => selectBody(id));
    labelLayer.appendChild(el);
    labelEls.set(id, el);
  }
  for (const d of dwarfs) {
    const el = document.createElement("button");
    el.className = "body-label body-label-dwarf";
    el.tabIndex = -1;
    el.textContent = d.shortName;
    el.addEventListener("click", () => selectBody(d.id));
    labelLayer.appendChild(el);
    labelEls.set(d.id, el);
  }
}
function updateLabels() {
  const w = labelLayer.clientWidth, h = labelLayer.clientHeight;
  const screen = new Map<string, { x: number; y: number }>();
  for (const [id, el] of labelEls) {
    const p = scene.labelPos(id);
    if (!p) { el.hidden = true; continue; }
    const proj = p.clone().project(scene.camera);
    if (proj.z > 1 || proj.z < -1) { el.hidden = true; continue; }
    el.hidden = false;
    screen.set(id, { x: (proj.x * 0.5 + 0.5) * w, y: (-proj.y * 0.5 + 0.5) * h });
  }
  for (const [id, el] of labelEls) {
    const s = screen.get(id);
    if (!s) continue;
    let y = s.y;
    // Keep the Moon label readable when the Earth–Moon pair is closer than a
    // label: applies both at the decorative 0.06 AU separation (zoomed out)
    // and at true scale (0.00257 AU, sub-pixel — both labels stack).
    if (id === "moon") {
      const e = screen.get("earth");
      if (e && Math.hypot(s.x - e.x, s.y - e.y) < 56) y += 22;
    }
    el.style.left = `${s.x}px`;
    el.style.top = `${y}px`;
  }
}

// ---- panel ----
function fmt(n: number, digits = 3): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/** Fact-row label → glossary slug (only where NASA's glossary has the term). */
const ROW_GLOSSARY: Record<string, string> = {
  "Mass": "mass",
  "Density": "density",
  "Surface gravity": "gravity",
  "Black-body temp": "temperature",
  "Moons": "moon",
  "Semi-major axis": "semimajor-axis",
  "Orbital period": "revolution",
  "Orbital eccentricity": "eccentricity",
  "Orbital inclination": "inclination",
};

function addFactRow(dl: HTMLDListElement, label: string, value: string) {
  const dt = document.createElement("dt");
  const slug = ROW_GLOSSARY[label];
  if (slug && glossaryBySlug.has(slug)) {
    const a = document.createElement("button");
    a.className = "gloss-link";
    a.textContent = label;
    a.title = `Glossary: ${glossaryBySlug.get(slug)!.term}`;
    a.addEventListener("click", () => openGlossary(slug));
    dt.appendChild(a);
  } else {
    dt.textContent = label;
  }
  const dd = document.createElement("dd");
  dd.textContent = value;
  dl.append(dt, dd);
}

function planetFactRows(f: (typeof facts)[number]): [string, string][] {
  return [
    ["Mass", `${fmt(f.massKg / 1e24, 4)} × 10²⁴ kg`],
    ["Mean radius", `${fmt(f.meanRadiusKm, 1)} km`],
    ["Density", `${fmt(f.densityKgM3, 0)} kg/m³`],
    ["Surface gravity", `${fmt(f.surfaceGravityMs2, 2)} m/s²`],
    ["Escape velocity", `${fmt(f.escapeVelocityKms, 2)} km/s`],
    ["Black-body temp", `${fmt(f.blackbodyTempK, 1)} K`],
    ["Day length", `${fmt(f.dayLengthHrs, 2)} hrs`],
    ["Obliquity", `${fmt(f.obliquityDeg, 2)}°`],
    ["Moons", `${f.moons}`],
    ["Semi-major axis", `${fmt(f.semimajorAxisKm / 1e6, 3)} × 10⁶ km (${fmt(f.semimajorAxisKm / auToKm, 3)} AU)`],
    ["Orbital period", `${fmt(f.orbitalPeriodDays, 1)} days`],
    ["Mean orbital velocity", `${fmt(f.meanOrbitalVelocityKms, 2)} km/s`],
    ["Orbital eccentricity", `${fmt(f.orbitEccentricity, 4)}`],
    ["Orbital inclination", `${fmt(f.orbitInclinationDeg, 3)}°`],
  ];
}

function selectBody(id: string | null) {
  selectedId = id;
  const panel = $("panel");
  if (!id || id === "sun" || id === "moon") {
    panel.hidden = true;
    return;
  }
  $("panel-facts").innerHTML = "";
  if (dwarfById.has(id)) {
    selectDwarf(id);
  } else {
    const b = bodies.find((x) => x.id === id)!;
    const f = facts.find((x) => x.id === id)!;
    $("panel-name").textContent = b.name;
    $("panel-desc").textContent = f.description;
    for (const [k, val] of planetFactRows(f)) addFactRow($("panel-facts"), k, val);
    $("panel-source").textContent =
      `Facts: ${factsSource.citation}. Positions: JPL approximate elements (ssd.jpl.nasa.gov/planets/approx_pos.html).`;
  }
  panel.hidden = false;
  followId = id;
}

function selectDwarf(id: string) {
  const d = dwarfById.get(id)!;
  $("panel-name").textContent = d.shortName;
  $("panel-desc").textContent =
    `Dwarf planet · ${d.orbitClass ?? "orbit class n/a"} · SBDB solution ${d.solnDate} ` +
    `(orbit ${d.orbitId}, fit arc ${d.fitArc.firstObs} – ${d.fitArc.lastObs}, ${d.fitArc.nObsUsed} observations).`;

  // Physical facts when the NSSDC sheet covers the body (Pluto); orbital
  // elements from SBDB for all five.
  const rf = rawFactsById.get(id);
  if (rf) {
    const g = (k: string) => rf.fields[k]?.value;
    const rows: [string, string][] = [];
    if (g("massKg") != null) rows.push(["Mass", `${fmt(g("massKg") / 1e24, 4)} × 10²⁴ kg`]);
    if (g("meanRadiusKm") != null) rows.push(["Mean radius", `${fmt(g("meanRadiusKm"), 1)} km`]);
    if (g("densityKgM3") != null) rows.push(["Density", `${fmt(g("densityKgM3"), 0)} kg/m³`]);
    if (g("surfaceGravityMs2") != null) rows.push(["Surface gravity", `${fmt(g("surfaceGravityMs2"), 2)} m/s²`]);
    if (g("escapeVelocityKms") != null) rows.push(["Escape velocity", `${fmt(g("escapeVelocityKms"), 2)} km/s`]);
    if (g("blackbodyTempK") != null) rows.push(["Black-body temp", `${fmt(g("blackbodyTempK"), 1)} K`]);
    if (g("dayLengthHrs") != null) rows.push(["Day length", `${fmt(g("dayLengthHrs"), 2)} hrs`]);
    if (g("obliquityDeg") != null) rows.push(["Obliquity", `${fmt(g("obliquityDeg"), 2)}°`]);
    if (g("moons") != null) rows.push(["Moons", `${g("moons")}`]);
    for (const [k, val] of rows) addFactRow($("panel-facts"), k, val);
  }
  const e = d.elements;
  addFactRow($("panel-facts"), "Semi-major axis", `${fmt(e.a.value, 3)} AU (${fmt(e.a.value * auToKm / 1e6, 1)} × 10⁶ km)`);
  addFactRow($("panel-facts"), "Orbital eccentricity", fmt(e.e.value, 4));
  addFactRow($("panel-facts"), "Orbital inclination", `${fmt(e.i.value, 3)}°`);
  addFactRow($("panel-facts"), "Orbital period", `${fmt(e.per.value, 0)} days (${fmt(e.per.value / 365.25, 1)} y)`);

  // Measured-accuracy disclosure (HANDOFF §4.3): numbers come from the gate.
  const g = d.gate;
  const mkm = (km: number) => `${(km / 1e6).toFixed(1)} million km`;
  const acc = document.createElement("p");
  acc.className = "panel-accuracy";
  acc.textContent = d.verdict === "gated"
    ? `Position accuracy: verified against JPL Horizons over ${g.fullWindow} — max deviation ${mkm(g.fullWindowMaxDevKm)}.`
    : `Position accuracy: verified near the solution epoch (${g.nearEpochWindow}: max ${mkm(g.nearEpochMaxDevKm)}); ` +
      `over ${g.fullWindow} the osculating elements drift up to ${mkm(g.fullWindowMaxDevKm)} from the ephemeris ` +
      `(fit arc ${d.fitArc.firstObs}–${d.fitArc.lastObs}) — position is indicative, not ephemeris-grade.`;
  $("panel-facts").appendChild(acc);

  $("panel-source").textContent =
    `Orbit: JPL Small-Body Database (ssd-api.jpl.nasa.gov/sbdb.api), ${d.name}, solution ${d.solnDate}. ` +
    "Rendered at a uniform decorative size — no sourced radii for the dwarf planets in the project data." +
    (rf ? ` Physical facts: ${factsSource.citation}.` : "");
}
function updateLiveReadout() {
  if (!selectedId || selectedId === "sun" || selectedId === "moon") return;
  const p = dwarfById.has(selectedId) ? dwarfPosition(selectedId, clock.jd) : position(selectedId, clock.jd);
  const r = Math.hypot(p.x, p.y, p.z);
  $("panel-live").textContent = `Distance from Sun now: ${r.toFixed(3)} AU`;
}

// ---- events ----
let eventsCache: { key: string; items: SkyEvent[] } | null = null;
function updateEvents() {
  const key = `${Math.floor(clock.jd / 30)}`;
  if (eventsCache && eventsCache.key === key) { renderEvents(eventsCache.items); return; }
  const from = clock.jd;
  const to = Math.min(from + 365.25 * 8, dateToJD(new Date(2050, 0, 1)) - 1);
  const items: SkyEvent[] = [];
  for (const id of ["mercury", "venus", "mars", "jupiter", "saturn"]) {
    items.push(...findEvents(id, from, to));
  }
  items.sort((a, b) => a.jd - b.jd);
  eventsCache = { key, items };
  renderEvents(items.slice(0, 6));
}
function renderEvents(items: SkyEvent[]) {
  const el = $("events");
  if (!items.length) { el.innerHTML = ""; return; }
  const rows = items
    .filter((e) => e.jd - clock.jd > 0.2)
    .slice(0, 4)
    .map((e) => `<li>${jdToDate(e.jd).toISOString().slice(0, 10)} — ${e.kind}: ${e.detail}</li>`)
    .join("");
  // NASA's glossary has no conjunction/opposition entries (documented in
  // glossary.json _source.note) — define them inline here.
  el.innerHTML = rows ? `<strong>Upcoming sky events</strong><ul>${rows}</ul>
    <details class="events-help"><summary>What do these mean?</summary>
    <p><strong>Conjunction</strong> — two bodies share (nearly) the same direction in the sky, as seen from Earth.
    <strong>Opposition</strong> — an outer planet sits opposite the Sun: its closest, brightest approach.
    <strong>Transit</strong> — a body crosses the face of the Sun as seen from Earth.</p>
    <p class="events-note">Conjunction and opposition have no NASA glossary entry; these definitions are this app's own.</p>
    </details>` : "";
}

// ---- transport ----
function syncDateInput() {
  $input("date").value = clock.now().toISOString().slice(0, 10);
}
function initTransport() {
  $input("date").min = "1800-01-01";
  $input("date").max = "2050-12-31";
  syncDateInput();
  $input("date").addEventListener("change", () => {
    const d = new Date($input("date").value + "T00:00:00Z");
    if (isNaN(d.getTime())) return;
    if (!clock.setJD(dateToJD(d))) {
      $("range-warning").hidden = false;
      syncDateInput();
    } else {
      $("range-warning").hidden = true;
    }
    updateSceneDesc();
  });
  $("btn-play").addEventListener("click", () => {
    clock.playing = !clock.playing;
    $("btn-play").textContent = clock.playing ? "⏸" : "▶";
  });
  $select("speed").addEventListener("change", () => { clock.speed = Number($select("speed").value); });
  $("btn-back").addEventListener("click", () => step(-1));
  $("btn-fwd").addEventListener("click", () => step(1));
  $("btn-now").addEventListener("click", () => {
    clock.setJD(dateToJD(new Date()));
    $("range-warning").hidden = true;
    syncDateInput();
    updateSceneDesc();
  });
  $("btn-table").addEventListener("click", () => {
    const sec = $("data-table");
    sec.hidden = !sec.hidden;
    $("btn-table").setAttribute("aria-expanded", String(!sec.hidden));
    tableDay = -1;
    updateDataTable();
  });
}
function step(days: number) {
  clock.setJD(clock.jd + days);
  syncDateInput();
  updateSceneDesc();
}

// ---- toggles ----
function initToggles() {
  $("btn-earthview").addEventListener("click", () => {
    earthView = !earthView;
    if (earthView) {
      earthRig = {
        t0: performance.now(),
        fromPos: scene.camera.position.clone(),
        fromTgt: scene.controls.target.clone(),
        settled: false,
        prevToSun: new THREE.Vector3(),
        prevLateral: new THREE.Vector3(),
      };
      followId = "earth";
    } else {
      earthRig = null;
    }
    $("btn-earthview").setAttribute("aria-pressed", String(earthView));
  });
  $("btn-truescale").addEventListener("click", () => {
    trueScale = !trueScale;
    scene.setTrueScale(trueScale);
    $("btn-truescale").setAttribute("aria-pressed", String(trueScale));
    // (True scale hides the dwarfs — no sourced radii; the dwarfs toggle keeps
    // the user's intent and restores visibility when true scale is turned off.)
  });
  $("btn-dwarfs").addEventListener("click", () => {
    dwarfsOn = !dwarfsOn;
    scene.setDwarfsVisible(dwarfsOn);
    $("btn-dwarfs").setAttribute("aria-pressed", String(dwarfsOn));
    updateSceneDesc();
  });
  $("btn-about").addEventListener("click", () => $dialog("about").showModal());
  $("panel-close").addEventListener("click", () => {
    $("panel").hidden = true;
    followId = null;
    selectedId = null;
  });
}

// ---- accessibility (Round 1c) ----

/** Screen-reader scene description; refreshed on date changes, not per frame. */
function updateSceneDesc() {
  const d = clock.now().toISOString().slice(0, 10);
  const next = eventsCache?.items.find((e) => e.jd - clock.jd > 0.2);
  $("scene-desc").textContent =
    `3D scene: the Sun, 8 planets, the Moon` + (dwarfsOn ? " and 5 dwarf planets" : "") +
    `. Simulation date ${d}.` +
    (next ? ` Next sky event: ${jdToDate(next.jd).toISOString().slice(0, 10)}, ${next.kind}: ${next.detail}.` : "");
}

/** Accessible data-table fallback for the 3D scene (positions). */
let tableDay = -1;
function updateDataTable() {
  const sec = $("data-table");
  if (sec.hidden) return;
  const day = Math.floor(clock.jd);
  if (day === tableDay) return;
  tableDay = day;
  const tbody = $("data-table-body");
  tbody.innerHTML = "";
  const rows: [string, number, string][] = [];
  for (const b of bodies) {
    const p = position(b.id, clock.jd);
    rows.push([b.name, Math.hypot(p.x, p.y, p.z),
      `${fmt(facts.find((f) => f.id === b.id)!.orbitalPeriodDays, 0)} days`]);
  }
  if (dwarfsOn) {
    for (const d of dwarfs) {
      const p = dwarfPosition(d.id, clock.jd);
      rows.push([`${d.shortName} (dwarf planet)`, Math.hypot(p.x, p.y, p.z),
        `${fmt(d.elements.per.value, 0)} days`]);
    }
  }
  for (const [name, au, per] of rows) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = name;
    const td1 = document.createElement("td");
    td1.textContent = au.toFixed(3);
    const td2 = document.createElement("td");
    td2.textContent = per;
    tr.append(th, td1, td2);
    tbody.appendChild(tr);
  }
}

/** Arrow-key time stepping + Space for play/pause (outside form controls). */
function initKeyboard() {
  window.addEventListener("keydown", (ev) => {
    const t = ev.target as HTMLElement | null;
    const tag = t?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON" || t?.isContentEditable) return;
    if (document.querySelector("dialog[open]")) return;
    if (ev.key === "ArrowLeft") { step(-1); ev.preventDefault(); }
    else if (ev.key === "ArrowRight") { step(1); ev.preventDefault(); }
    else if (ev.key === " ") { $("btn-play").click(); ev.preventDefault(); }
  });
}

// ---- about ----
function initAbout() {
  $("about-body").innerHTML = `
    <h3>Positions</h3>
    <p>Planet positions are computed at runtime from the Keplerian elements and rates in
    <a href="https://ssd.jpl.nasa.gov/planets/approx_pos.html">JPL's "Approximate Positions of the Planets"</a>
    (Table 1, valid 1800–2050, J2000 mean ecliptic), using JPL's published algorithm exactly.</p>
    <p>Accuracy, measured against the JPL Horizons ephemeris (max deviation over sampled dates,
    1805–2045): Mercury 4,600 km · Venus 5,800 km · Earth 12,100 km · Mars 100,000 km ·
    Jupiter 1.4 million km · Saturn 4.0 million km · Uranus 2.3 million km · Neptune 1.3 million km.
    JPL's published nominal errors for this table run from 1,000 km (Mercury) to 1.5 million km
    (Saturn), so these are the algorithm's inherent limits, not implementation sloppiness.</p>
    <p>This model does <em>not</em> include planetary perturbations, relativistic effects, or frame
    precession. Dates are read as UTC while the algorithm expects TDB; the sub-minute difference
    shifts positions by at most ~3,000 km, the same order as the nominal errors above.
    Simulations outside 1800–2050 are refused.</p>
    <h3>Facts</h3>
    <p>Planet facts come from the NASA NSSDCA Planetary Fact Sheets, re-sourced from the
    Zenodo NSSDC time-series archive (<a href="https://zenodo.org/records/${factsSource.conceptDoi.replace("10.5281/zenodo.", "")}">DOI ${factsSource.conceptDoi}</a>,
    v${factsSource.version}, retrieved ${factsSource.retrieved}), with per-field provenance
    (NSSDC page date + Wayback URL) in the data files.</p>
    <h3>Dwarf planets</h3>
    <p>Orbits are single-epoch osculating elements from the
    <a href="https://ssd-api.jpl.nasa.gov/sbdb.api">JPL Small-Body Database</a>, propagated with the
    same Kepler solver as the planets — <em>not</em> the linear-rate Table 1 form. Each body was
    cross-checked against JPL Horizons (gate in <code>scripts/fetch-dwarfs.mjs</code>):</p>
    <ul>${dwarfs.map((d) => {
      const mkm = (km: number) => `${(km / 1e6).toFixed(1)} million km`;
      return d.verdict === "gated"
        ? `<li><strong>${d.shortName}</strong> — verified over ${d.gate.fullWindow}: max deviation ${mkm(d.gate.fullWindowMaxDevKm)}.</li>`
        : `<li><strong>${d.shortName}</strong> — verified near the solution epoch (±10 y: ${mkm(d.gate.nearEpochMaxDevKm)}); ` +
          `over ${d.gate.fullWindow} the elements drift up to ${mkm(d.gate.fullWindowMaxDevKm)} ` +
          `(fit arc ${d.fitArc.firstObs}–${d.fitArc.lastObs}) — position indicative, not ephemeris-grade.</li>`;
    }).join("")}</ul>
    <p>The sigma-multiple test over 1800–2050 is unachievable for any osculating solution (fit arcs
    span 26–95 y), so four of five bodies ship as “indicative” with the measured deviations above.
    Dwarf planets render at a uniform decorative size (no sourced radii in the project data) and are
    hidden in true-scale mode.</p>
    <h3>Simplifications</h3>
    <ul>
      <li>Body sizes in the default view are <strong>exaggerated and non-linear</strong> so planets are
      visible (each body is also kept at least a few pixels wide, whatever its distance); use
      "True scale" for exact size-to-distance ratios (planets then nearly vanish — that is
      reality).</li>
      <li>The Moon orbits Earth on a circular mean-motion approximation (27.32 d); its position is
      indicative, not ephemeris-grade.</li>
      <li>Orbit paths are drawn from the same Kepler model; Saturn's ring tilt uses the fact-sheet
      obliquity.</li>
      <li>Starfield is decorative, not a star catalog.</li>
    </ul>
    <h3>Imagery</h3>
    <p>Planet textures: <a href="https://www.solarsystemscope.com/textures/">Solar System Scope</a>,
    used under CC BY 4.0.</p>`;
}

// ---- camera modes ----
const MOON_PERIOD_DAYS = 27.321661;
const MOON_DIST_AU = 384400 / 1.495978707e8;
const MIN_PLANET_PX = 4;

/**
 * Earth View pose. The camera sits off Earth's night side, displaced
 * laterally and slightly above the ecliptic, looking at a point near the Sun:
 * the frame holds Earth's lit crescent limb, the Sun, and the near-sun
 * planets (transits, conjunctions, retrograde) — the educational point.
 *
 * Geometry note: a literal "sun-side" placement is impossible — from between
 * Earth and the Sun the two bodies sit ~180° apart in sky, so no FOV holds
 * both. Anti-sunward + lateral offset is the only pose with Earth lit-limb
 * and Sun in one frame; offsets were tuned by projection sweep (lit fraction
 * caps at ~8% with the Sun's disk inside the frame) and verified by headless
 * screenshot. At these distances the decorative Earth disk (~0.011 AU radius)
 * is large, so the lateral/vertical offsets are also what keep Earth from
 * eclipsing the Sun.
 */
const EARTHVIEW_BACK_AU = 0.05;    // anti-sunward of Earth
const EARTHVIEW_LAT_AU = 0.03;     // sideways, in the ecliptic
const EARTHVIEW_UP_AU = 0.012;     // above the ecliptic
const EARTHVIEW_LOOK_FRACTION = 0.9; // look point: this fraction of Earth→Sun
const EARTH_ANIM_SEC = 1.2;

interface EarthRig {
  t0: number; // animation start (performance.now())
  fromPos: THREE.Vector3;
  fromTgt: THREE.Vector3;
  settled: boolean; // true once the fly-in has converged onto the pose
  // Previous-frame pose basis. Carrying the camera offset in this basis makes
  // the rig follow Earth around its orbit (the Earth→Sun direction rotates)
  // and absorbs user OrbitControls motion as-is.
  prevToSun: THREE.Vector3;
  prevLateral: THREE.Vector3;
}
let earthRig: EarthRig | null = null;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function earthViewPose(): {
  camPos: THREE.Vector3;
  tgt: THREE.Vector3;
  toSun: THREE.Vector3;
  lateral: THREE.Vector3;
} {
  const ep = eclToThree(position("earth", clock.jd));
  const toSun = ep.clone().negate().normalize();
  const lateral = new THREE.Vector3().crossVectors(toSun, new THREE.Vector3(0, 1, 0)).normalize();
  const camPos = ep
    .clone()
    .addScaledVector(toSun, -EARTHVIEW_BACK_AU)
    .addScaledVector(lateral, EARTHVIEW_LAT_AU);
  camPos.y += EARTHVIEW_UP_AU;
  const tgt = ep.clone().addScaledVector(toSun, EARTHVIEW_LOOK_FRACTION);
  return { camPos, tgt, toSun, lateral };
}

interface MeshLike {
  position: { x: number; y: number; z: number };
  scale: { setScalar(s: number): void };
}

function updateBodies() {
  const jd = clock.jd;
  // Decorative mode keeps every body at least MIN_PLANET_PX wide on screen so
  // planets stay visible at system-wide zoom (non-physical; disclosed in About.
  // True-scale mode is untouched: exact ratios, no clamp).
  const camH = scene.renderer.domElement.clientHeight || 1;
  const pxPerAu = camH / (2 * Math.tan((scene.camera.fov * Math.PI) / 360));
  const clamp = (mesh: MeshLike, radiusKm: number, dist: number) => {
    if (trueScale) { mesh.scale.setScalar(1); return; }
    const base = Math.pow(radiusKm / auToKm, 0.45);
    const need = (MIN_PLANET_PX / pxPerAu) * dist;
    mesh.scale.setScalar(Math.max(1, need / base));
  };
  for (const b of bodies) {
    const p = position(b.id, jd);
    const mesh = scene.planetMeshes.get(b.id)!;
    mesh.position.copy(eclToThree(p));
    clamp(mesh, facts.find((x) => x.id === b.id)!.meanRadiusKm, scene.camera.position.distanceTo(mesh.position));
  }
  // Dwarf planets: same Kepler path (fixed-element form), same min-pixel clamp
  // in decorative mode; hidden in true-scale mode (no sourced radii).
  for (const d of dwarfs) {
    const mesh = scene.dwarfMeshes.get(d.id)!;
    if (!mesh.visible) continue;
    mesh.position.copy(eclToThree(dwarfPosition(d.id, jd)));
    clamp(mesh, DWARF_DECOR_KM, scene.camera.position.distanceTo(mesh.position));
  }
  // Moon (approximate circular orbit; phase reference arbitrary — disclosed in About)
  const e = position("earth", jd);
  const moonAngle = ((jd - 2451545.0) / MOON_PERIOD_DAYS) * Math.PI * 2;
  const dist = trueScale ? MOON_DIST_AU : 0.06; // decorative separation in default view
  scene.moonMesh.position.set(
    e.x + dist * Math.cos(moonAngle),
    e.z,
    -(e.y + dist * Math.sin(moonAngle))
  );
  clamp(scene.moonMesh, 1737.4, scene.camera.position.distanceTo(scene.moonMesh.position));
}

function updateCamera() {
  if (earthView) {
    if (!earthRig) return;
    const pose = earthViewPose();
    const anim = (performance.now() - earthRig.t0) / 1000 / EARTH_ANIM_SEC;
    if (anim < 1) {
      // Cinematic fly-in to the Earth-View pose.
      const k = easeInOutCubic(Math.max(0, anim));
      scene.camera.position.lerpVectors(earthRig.fromPos, pose.camPos, k);
      scene.controls.target.lerpVectors(earthRig.fromTgt, pose.tgt, k);
    } else if (!earthRig.settled) {
      // First frame at/past the end of the fly-in — a single long frame can
      // skip the whole animation. Snap onto the pose so the free-orbit rig
      // starts from the correct camera↔target offset.
      earthRig.settled = true;
      scene.camera.position.copy(pose.camPos);
      scene.controls.target.copy(pose.tgt);
      earthRig.prevToSun.copy(pose.toSun);
      earthRig.prevLateral.copy(pose.lateral);
    } else {
      // Free orbit: carry the current camera offset in the previous pose
      // basis and re-express it in the current basis. The rig then follows
      // Earth around its orbit while OrbitControls stays live for the user.
      const prevUp = new THREE.Vector3().crossVectors(earthRig.prevLateral, earthRig.prevToSun);
      const off = scene.camera.position.clone().sub(scene.controls.target);
      const a = off.dot(earthRig.prevToSun);
      const b = off.dot(earthRig.prevLateral);
      const c = off.dot(prevUp);
      const up = new THREE.Vector3().crossVectors(pose.lateral, pose.toSun);
      scene.camera.position
        .copy(pose.tgt)
        .addScaledVector(pose.toSun, a)
        .addScaledVector(pose.lateral, b)
        .addScaledVector(up, c);
      scene.controls.target.copy(pose.tgt);
      earthRig.prevToSun.copy(pose.toSun);
      earthRig.prevLateral.copy(pose.lateral);
    }
    scene.controls.update();
    if (DEBUG) {
      const n = eclToThree(position("earth", clock.jd)).project(scene.camera);
      document.title =
        `cam ${scene.camera.position.x.toFixed(3)},${scene.camera.position.y.toFixed(3)},${scene.camera.position.z.toFixed(3)}` +
        ` tgt ${scene.controls.target.x.toFixed(3)},${scene.controls.target.y.toFixed(3)},${scene.controls.target.z.toFixed(3)}` +
        ` anim ${anim.toFixed(2)} earthNDC ${n.x.toFixed(2)},${n.y.toFixed(2)}`;
    }
    return;
  }
  if (followId) {
    const mesh = scene.planetMeshes.get(followId) ?? scene.dwarfMeshes.get(followId);
    if (mesh) {
      const delta = mesh.position.clone().sub(scene.controls.target);
      scene.camera.position.add(delta);
      scene.controls.target.copy(mesh.position);
    }
  }
}

// ---- boot ----
async function boot() {
  const canvas = $("scene") as HTMLCanvasElement;
  scene = await createScene(canvas);
  initLabels();
  initTransport();
  initToggles();
  initAbout();
  initGlossary();
  initScaleTools();
  initQuiz();
  initKeyboard();
  updateEvents();
  updateSceneDesc();

  // Shareable deep links: ?view=earth opens Earth view, &scale=true enables
  // true scale, &dwarfs=true shows dwarf planets (also used for headless
  // screenshot verification).
  const qs = new URLSearchParams(location.search);
  if (qs.get("view") === "earth") $("btn-earthview").click();
  if (qs.get("scale") === "true") $("btn-truescale").click();
  if (qs.get("dwarfs") === "true") $("btn-dwarfs").click();
  if (qs.get("table") === "true") $("btn-table").click();
  // ?dialog=<glossary|scale|quiz> opens the matching dialog (headless checks).
  const dlg = qs.get("dialog");
  if (dlg && /^(glossary|scale|quiz)$/.test(dlg)) $(`btn-${dlg}`)?.click();

  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    const id = scene.pick(ev.clientX, ev.clientY);
    if (id) selectBody(id);
  });

  let last = performance.now();
  let eventTimer = 0;
  function frame(now: number) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    const moved = clock.advance(dt);
    if (moved) syncDateInput();
    updateBodies();
    updateCamera();
    scene.controls.update();
    updateLabels();
    updateLiveReadout();
    updateDataTable();
    eventTimer += dt;
    if (eventTimer > 2) { eventTimer = 0; updateEvents(); }
    scene.render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

boot();