#!/usr/bin/env node
/**
 * Dev-time accuracy cross-check: compare our Kepler solver against JPL Horizons
 * vector ephemeris for a spread of dates. Prints per-body max deviation (km).
 * Usage: node scripts/horizons-check.mjs [YYYY-MM-DD ...]
 * Requires network access to ssd.jpl.nasa.gov.
 */
import { positionAU } from "../src/kepler.ts";
import { readFileSync } from "node:fs";

const data = JSON.parse(readFileSync(new URL("../src/data/elements.json", import.meta.url)));
const bodies = Object.fromEntries(data.bodies.map((b) => [b.id, b]));
const ID_MAP = { mercury: "199", venus: "299", earth: "399", mars: "499", jupiter: "599", saturn: "699", uranus: "799", neptune: "899" };
const AU_KM = 1.495978707e8;

const dates = process.argv.slice(2);
if (!dates.length) {
  for (let y = 1805; y <= 2045; y += 40) dates.push(`${y}-06-15`);
}

function jdFromISO(iso) {
  return Date.parse(iso + "T00:00:00Z") / 86400000 + 2440587.5;
}

/** "2000-06-15" -> Horizons calendar form "2000-Jun-15 00:00:00" */
function hzDate(iso, dayOffset = 0) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + dayOffset);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCFullYear()}-${MONTHS[d.getUTCMonth()]}-${String(d.getUTCDate()).padStart(2, "0")} 00:00:00`;
}

const worst = {};
for (const iso of dates) {
  const jd = jdFromISO(iso);
  for (const [id, hzId] of Object.entries(ID_MAP)) {
    const params = new URLSearchParams({
      format: "json",
      COMMAND: `'${hzId}'`,
      EPHEM_TYPE: "VECTORS",
      CENTER: "@sun", // table is heliocentric (Sun-centered, NOT barycentric)
      VEC_TABLE: "1",
      CSV_FORMAT: "YES",
      OUT_UNITS: "KM-S",
      // UT so both sides interpret the wall-clock date identically (the app
      // feeds UTC-based JDs); isolates the Table-1 approximation error.
      TIME_TYPE: "UT",
      REF_PLANE: "ECLIPTIC",
      START_TIME: hzDate(iso),
      STOP_TIME: hzDate(iso, 1),
      STEP_SIZE: "1 d",
      OBJ_DATA: "NO",
    });
    const res = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${params}`);
    if (!res.ok) { console.error(`Horizons request failed for ${id} ${iso}: ${res.status}`); continue; }
    const { result: text = "" } = await res.json();
    const lines = text.split("\n");
    const soe = lines.findIndex((l) => l.startsWith("$$SOE"));
    const eoi = lines.findIndex((l) => l.startsWith("$$EOE"));
    if (soe < 0 || eoi < 0) { console.error(`No data for ${id} ${iso}: ${text.slice(0, 200)}`); continue; }
    const row = lines.slice(soe + 1, eoi).find((l) => l.trim());
    // CSV columns: JD, calendar date, X, Y, Z (km)
    const cols = row.split(",");
    const x = Number(cols[2]), y = Number(cols[3]), z = Number(cols[4]);
    const ours = positionAU(bodies[id], jd);
    const d = Math.hypot(
      ours.x * AU_KM - x,
      ours.y * AU_KM - y,
      ours.z * AU_KM - z
    );
    worst[id] = Math.max(worst[id] ?? 0, d);
    console.log(`${iso} ${id.padEnd(8)} deviation ${d.toFixed(0)} km`);
  }
}

console.log("\nMax deviation per body (km):");
for (const [id, d] of Object.entries(worst)) console.log(`  ${id.padEnd(8)} ${d.toFixed(0)}`);