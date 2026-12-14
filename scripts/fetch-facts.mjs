#!/usr/bin/env node
/**
 * Regenerates src/data/facts.json from the Zenodo NSSDC fact-sheet archive.
 *
 * Source-of-truth chain:
 *   concept DOI 10.5281/zenodo.20122986  (always resolves to the latest version)
 *   → resolve latest version record via the Zenodo versions API
 *   → download parsed_archive.json.gz, verify size + md5 against the API metadata
 *   → per body, take the most recent capture that has parsed fields (by page_date)
 *   → map NSSDC fields to app units, emitting per-field provenance
 *     (NSSDC page date, Wayback timestamp/URL) for every value.
 *
 * NOTE: HANDOFF §4.1 lists 10.5281/zenodo.20122987 as the concept DOI; that
 * record id is actually v1.0.0. Verified via the versions API: the concept is
 * recid 20122986 / DOI 10.5281/zenodo.20122986. Citation uses the concept DOI.
 *
 * Usage: node scripts/fetch-facts.mjs   (needs network)
 */
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

// Zenodo's WAF rejects undici's default user agent (403); send an explicit one.
const UA = "solarexp-build/1.0 (https://github.com/dpai-repo/solarexp)";
const get = (url) => fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });

const CONCEPT_RECID = 20122986;
const CONCEPT_DOI = "10.5281/zenodo.20122986";
// The versions API 404s on the concept record; query via a version record of
// the same concept (v1.0.0, immutable) and pick the newest hit from there.
const VERSIONS_RECID = 20122987;
const FILE = "parsed_archive.json.gz";
const RAW_FILE = "raw_html.tar.gz"; // fallback: NSSDC rows the JSON parser drops
const OUT = new URL("../src/data/facts.json", import.meta.url);

/** Zenodo field → app field. `scale` converts the raw unit to the app unit. */
const FIELD_MAP = {
  massKg:                 { zenodo: "mass",                    scale: 1e24, unit: "kg" },
  meanRadiusKm:           { zenodo: "volumetric_mean_radius",  scale: 1,    unit: "km" },
  densityKgM3:            { zenodo: "mean_density",             scale: 1,    unit: "kg/m^3" },
  surfaceGravityMs2:      { zenodo: "surface_gravity",          scale: 1,    unit: "m/s^2" },
  escapeVelocityKms:      { zenodo: "escape_velocity",          scale: 1,    unit: "km/s" },
  blackbodyTempK:         { zenodo: "black_body_temperature",   scale: 1,    unit: "K" },
  rotationPeriodHrs:      { zenodo: "sidereal_rotation_period", scale: 1,    unit: "hrs" },
  dayLengthHrs:           { zenodo: "length_of_day",            scale: 1,    unit: "hrs" },
  obliquityDeg:           { zenodo: "obliquity_to_orbit",       scale: 1,    unit: "deg" },
  moons:                  { zenodo: "number_of_satellites",     scale: 1,    unit: null },
  semimajorAxisKm:        { zenodo: "semimajor_axis",           scale: 1e6,  unit: "km" },
  orbitalPeriodDays:      { zenodo: "sidereal_orbit_period",    scale: 1,    unit: "days" },
  meanOrbitalVelocityKms: { zenodo: "mean_orbital_velocity",    scale: 1,    unit: "km/s" },
  orbitEccentricity:      { zenodo: "orbit_eccentricity",       scale: 1,    unit: null },
  orbitInclinationDeg:    { zenodo: "orbit_inclination",         scale: 1,    unit: "deg" },
};

/** Bodies we emit. The 8 planets must have every mapped field; sun/moon/pluto
 *  carry whatever their NSSDC sheet provides (used by Round 1b features). */
const NAMES = {
  mercury: "Mercury", venus: "Venus", earth: "Earth", mars: "Mars",
  jupiter: "Jupiter", saturn: "Saturn", uranus: "Uranus", neptune: "Neptune",
  sun: "Sun", moon: "Moon", pluto: "Pluto",
};
const PLANETS = ["mercury", "venus", "earth", "mars", "jupiter", "saturn", "uranus", "neptune"];
const EMIT = [...PLANETS, "sun", "moon", "pluto"];

// --- 1. Resolve latest version ---------------------------------------------
const versionsUrl = `https://zenodo.org/api/records/${VERSIONS_RECID}/versions`;
const versions = await (await get(versionsUrl)).json();
const entries = (versions.hits?.hits ?? []).slice()
  .sort((a, b) => (a.created < b.created ? -1 : 1));
if (!entries.length) throw new Error(`no versions found at ${versionsUrl}`);
for (const e of entries) {
  if (String(e.conceptrecid) !== String(CONCEPT_RECID)) {
    throw new Error(`version ${e.id} belongs to concept ${e.conceptrecid}, expected ${CONCEPT_RECID}`);
  }
}
const latest = entries[entries.length - 1];
const fileMeta = (latest.files ?? []).find((f) => f.key === FILE);
if (!fileMeta) throw new Error(`latest version ${latest.id} has no ${FILE}`);
console.log(`latest version: ${latest.metadata.version} (recid ${latest.id}, published ${latest.metadata.publication_date})`);

// --- 2. Download + verify ---------------------------------------------------
const dlUrl = `https://zenodo.org/api/records/${latest.id}/files/${FILE}/content`;
const buf = Buffer.from(await (await get(dlUrl)).arrayBuffer());
const md5 = createHash("md5").update(buf).digest("hex");
const wantMd5 = String(fileMeta.checksum).replace(/^md5:/, "");
if (buf.length !== fileMeta.size || md5 !== wantMd5) {
  throw new Error(`integrity failure for ${FILE}: got ${buf.length} bytes md5 ${md5}, API says ${fileMeta.size} bytes ${wantMd5}`);
}
console.log(`${FILE}: ${buf.length} bytes, md5 ${md5} — verified against Zenodo API`);
const archive = JSON.parse(gunzipSync(buf).toString("utf8"));

// --- 3. Latest capture per sheet --------------------------------------------
function latestCapture(sheet) {
  const withFields = (sheet.captures ?? []).filter((c) => Object.keys(c.fields ?? {}).length > 0);
  if (!withFields.length) return null;
  // page_date is the NSSDC page's own date; wayback_timestamp breaks ties.
  return withFields.slice().sort((a, b) =>
    a.page_date === b.page_date
      ? (a.wayback_timestamp < b.wayback_timestamp ? -1 : 1)
      : (a.page_date < b.page_date ? -1 : 1)
  )[withFields.length - 1];
}

/** "https://web.archive.org/web/<ts>id_/<url>" → "<url>" */
function sourceUrl(waybackUrl) {
  const m = /^https?:\/\/web\.archive\.org\/web\/\d+id_\/(.*)$/.exec(waybackUrl);
  return m ? m[1] : waybackUrl;
}

// --- 4. Build bodies ----------------------------------------------------------
// The v1.1.0 JSON parser drops the "Gravity (mean, 1 bar)" row on the gas
// giants (their parsed fields have no surface_gravity). Recover it from the
// raw HTML in the same verified archive; both inputs stay traceable to Zenodo.
let rawTarBuf = null;
async function rawHtml(id, cap, sheetUrl) {
  if (rawTarBuf === null) {
    const meta = (latest.files ?? []).find((f) => f.key === RAW_FILE);
    if (!meta) throw new Error(`latest version has no ${RAW_FILE}`);
    rawTarBuf = Buffer.from(await (await get(`https://zenodo.org/api/records/${latest.id}/files/${RAW_FILE}/content`)).arrayBuffer());
    const md5 = createHash("md5").update(rawTarBuf).digest("hex");
    if (rawTarBuf.length !== meta.size || md5 !== String(meta.checksum).replace(/^md5:/, "")) {
      throw new Error(`${RAW_FILE} integrity failure`);
    }
    console.log(`${RAW_FILE}: ${rawTarBuf.length} bytes, md5 ${md5} — verified`);
  }
  const page = sheetUrl.split("/").pop().replace(/\.html$/, "");
  const member = `${id}/${page}_${cap.wayback_timestamp}.html.gz`;
  const tgz = execFileSync("tar", ["-xzOf", "-", member], { input: rawTarBuf, maxBuffer: 64e6 });
  return gunzipSync(tgz).toString("utf8");
}

// Editorial descriptions are not NSSDC data; carry the v1 ones forward verbatim.
let oldDescriptions = {};
try {
  const old = JSON.parse(readFileSync(OUT, "utf8"));
  for (const b of old.bodies ?? []) if (b.description) oldDescriptions[b.id] = b.description;
} catch { /* first run / missing file */ }

const bodies = [];
for (const id of EMIT) {
  const sheet = archive.fact_sheet?.[id];
  if (!sheet) throw new Error(`archive has no sheet "${id}"`);
  const cap = latestCapture(sheet);
  if (!cap) throw new Error(`sheet "${id}" has no captures with fields`);
  const fields = {};
  for (const [appField, { zenodo, scale, unit }] of Object.entries(FIELD_MAP)) {
    const f = cap.fields?.[zenodo];
    if (!f || f.value === null || f.value === undefined) continue; // sheet may lack the field
    fields[appField] = {
      value: f.value * scale,
      zenodoField: zenodo,
      raw: String(f.raw),
      rawUnit: f.unit ?? null,
      unit,
      pageDate: cap.page_date,
      waybackTimestamp: cap.wayback_timestamp,
      waybackUrl: cap.wayback_url,
    };
  }
  const sheetUrl = sourceUrl(cap.wayback_url);
  if (!fields.surfaceGravityMs2) {
    const html = await rawHtml(id, cap, sheetUrl);
    const m = /Gravity \(mean, 1 bar\)[\s\S]{0,400}?(?:<\/td>|<\/th>)\s*<td[^>]*>\s*([-\d.]+)/.exec(html);
    if (!m) throw new Error(`${id}: raw-HTML gravity fallback found no value`);
    fields.surfaceGravityMs2 = {
      value: Number(m[1]),
      zenodoField: "surface_gravity",
      extraction: "raw-html (v1.1.0 JSON parser omits this row)",
      raw: m[1], rawUnit: "m/s^2", unit: "m/s^2",
      pageDate: cap.page_date,
      waybackTimestamp: cap.wayback_timestamp,
      waybackUrl: cap.wayback_url,
    };
  }
  const body = { id, name: NAMES[id], sheet: sheetUrl, fields };
  if (id !== "sun" && id !== "moon" && oldDescriptions[id]) body.description = oldDescriptions[id];
  bodies.push(body);
}

// Required-field guard: every planet must carry all 15 mapped fields.
for (const b of bodies.filter((x) => PLANETS.includes(x.id))) {
  const missing = Object.keys(FIELD_MAP).filter((k) => !(k in b.fields));
  if (missing.length) throw new Error(`${b.id}: missing fields ${missing.join(", ")}`);
}

// --- 5. Write -----------------------------------------------------------------
const out = {
  _source: {
    name: "NASA NSSDCA Planetary Fact Sheets — Zenodo time-series archive",
    citation: `Aye, K. M. (2026), NSSDC Planetary Fact Sheet Time Series (1996–2025), Zenodo, DOI ${CONCEPT_DOI}`,
    conceptDoi: CONCEPT_DOI,
    version: latest.metadata.version,
    versionDoi: latest.doi,
    file: FILE,
    md5,
    bytes: buf.length,
    retrieved: new Date().toISOString().slice(0, 10),
    license: "MIT (curation); underlying NSSDC data: U.S. Government public domain",
    note: "Latest capture per field per body, selected by NSSDC page_date; per-field provenance (page date, Wayback URL) in each field. Gas-giant surface gravity (1-bar level) is recovered from raw_html.tar.gz in the same verified archive because the v1.1.0 JSON parser omits that row (field marked extraction:'raw-html'). `description` fields are editorial summaries, not NSSDC data. HANDOFF §4.1's concept DOI (10.5281/zenodo.20122987) is actually the v1.0.0 record; the concept is 10.5281/zenodo.20122986.",
    url: `https://zenodo.org/records/${latest.id}`,
  },
  bodies,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${OUT.pathname} (${bodies.length} bodies)`);