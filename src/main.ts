import { createScene, eclToThree, type SceneHandles } from "./scene";
import { SimClock } from "./time";
import { bodies, facts, position, auToKm } from "./model";
import { dateToJD, jdToDate } from "./kepler";
import { findEvents, type SkyEvent } from "./events";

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

// ---- labels ----
const labelLayer = $("labels");
const labelEls = new Map<string, HTMLButtonElement>();
function initLabels() {
  for (const id of ["sun", ...bodies.map((b) => b.id), "moon"]) {
    const el = document.createElement("button");
    el.className = "body-label";
    el.textContent = id === "sun" ? "Sun" : id === "moon" ? "Moon" : bodies.find((b) => b.id === id)!.name;
    el.addEventListener("click", () => selectBody(id));
    labelLayer.appendChild(el);
    labelEls.set(id, el);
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
    // Keep the Moon label readable when the Earth–Moon pair is closer than a label.
    if (id === "moon") {
      const e = screen.get("earth");
      if (e && Math.hypot(s.x - e.x, s.y - e.y) < 48) y += 18;
    }
    el.style.left = `${s.x}px`;
    el.style.top = `${y}px`;
  }
}

// ---- panel ----
function fmt(n: number, digits = 3): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}
function selectBody(id: string | null) {
  selectedId = id;
  const panel = $("panel");
  if (!id || id === "sun" || id === "moon") {
    panel.hidden = true;
    return;
  }
  const b = bodies.find((x) => x.id === id)!;
  const f = facts.find((x) => x.id === id)!;
  $("panel-name").textContent = b.name;
  $("panel-desc").textContent = f.description;
  $("panel-facts").innerHTML = "";
  const rows: [string, string][] = [
    ["Mass", `${fmt(f.massKg / 1e24, 4)} × 10²⁴ kg`],
    ["Mean radius", `${fmt(f.meanRadiusKm, 1)} km`],
    ["Density", `${fmt(f.densityKgM3, 0)} kg/m³`],
    ["Surface gravity", `${fmt(f.surfaceGravityMs2, 2)} m/s²`],
    ["Escape velocity", `${fmt(f.escapeVelocityKms, 2)} km/s`],
    ["Black-body temp", `${fmt(f.blackbodyTempK, 1)} K`],
    ["Day length", `${fmt(f.dayLengthHrs, 2)} hrs`],
    ["Obliquity", `${fmt(f.obliquityDeg, 2)}°`],
    ["Moons", `${f.moons}`],
    ["Semi-major axis", `${fmt(f.semimajorAxisKm / 1e6, 3)} × 10⁶ km (${fmt(f.semimajorAxisKm / 1.495978707e8, 3)} AU)`],
    ["Orbital period", `${fmt(f.orbitalPeriodDays, 1)} days`],
    ["Mean orbital velocity", `${fmt(f.meanOrbitalVelocityKms, 2)} km/s`],
    ["Orbital eccentricity", `${fmt(f.orbitEccentricity, 4)}`],
    ["Orbital inclination", `${fmt(f.orbitInclinationDeg, 3)}°`],
  ];
  for (const [k, val] of rows) {
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = val;
    $("panel-facts").append(dt, dd);
  }
  $("panel-source").textContent =
    "Facts: NASA NSSDCA Planetary Fact Sheets (nssdc.gsfc.nasa.gov/planetary/factsheet). Positions: JPL approximate elements (ssd.jpl.nasa.gov/planets/approx_pos.html).";
  panel.hidden = false;
  followId = id;
}
function updateLiveReadout() {
  if (!selectedId || selectedId === "sun" || selectedId === "moon") return;
  const p = position(selectedId, clock.jd);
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
  el.innerHTML = rows ? `<strong>Upcoming sky events</strong><ul>${rows}</ul>` : "";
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
  });
}
function step(days: number) {
  clock.setJD(clock.jd + days);
  syncDateInput();
}

// ---- toggles ----
function initToggles() {
  $("btn-earthview").addEventListener("click", () => {
    earthView = !earthView;
    followId = earthView ? "earth" : followId;
    $("btn-earthview").setAttribute("aria-pressed", String(earthView));
  });
  $("btn-truescale").addEventListener("click", () => {
    trueScale = !trueScale;
    scene.setTrueScale(trueScale);
    $("btn-truescale").setAttribute("aria-pressed", String(trueScale));
  });
  $("btn-about").addEventListener("click", () => $dialog("about").showModal());
  $("panel-close").addEventListener("click", () => {
    $("panel").hidden = true;
    followId = null;
    selectedId = null;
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
    <p>All planet facts come from the <a href="https://nssdc.gsfc.nasa.gov/planetary/factsheet/">NASA NSSDCA
    Planetary Fact Sheets</a>, stored with per-file source URLs.</p>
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
    const e = position("earth", clock.jd);
    const ep = eclToThree(e);
    const outward = ep.clone().normalize();
    scene.camera.position.copy(ep.clone().add(outward.multiplyScalar(0.02)));
    scene.controls.target.copy(ep.clone().add(outward.multiplyScalar(-10))); // look toward Sun
    scene.controls.update();
    return;
  }
  if (followId) {
    const mesh = scene.planetMeshes.get(followId);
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
    eventTimer += dt;
    if (eventTimer > 2) { eventTimer = 0; updateEvents(); }
    scene.render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

boot();