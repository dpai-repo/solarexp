#!/usr/bin/env node
/**
 * Data validator (build gate). Fails on:
 *  - missing _source.url / retrieved in any data file
 *  - facts missing for any body present in elements.json
 *  - element values outside plausible ranges (typo guard)
 *  - facts.json fields without per-field provenance (pageDate + waybackUrl)
 *  - glossary terms without NASA sourceUrl / empty definitions
 *  - dwarf planets without gate measurements or with verdict "drop"
 *  - quiz-bank items without a valid NASA glossary citation
 */
import { readFileSync } from "node:fs";

const el = JSON.parse(readFileSync(new URL("../src/data/elements.json", import.meta.url)));
const facts = JSON.parse(readFileSync(new URL("../src/data/facts.json", import.meta.url)));
const glossary = JSON.parse(readFileSync(new URL("../src/data/glossary.json", import.meta.url)));
const dwarfs = JSON.parse(readFileSync(new URL("../src/data/dwarf-planets.json", import.meta.url)));

let errors = 0;
const fail = (msg) => { console.error("ERROR:", msg); errors++; };

for (const [name, data] of [["elements.json", el], ["facts.json", facts],
  ["glossary.json", glossary], ["dwarf-planets.json", dwarfs]]) {
  if (!data._source?.url) fail(`${name}: missing _source.url`);
  if (!data._source?.retrieved) fail(`${name}: missing _source.retrieved`);
}

// facts.json must be Zenodo-derived with a pinned version + checksum.
if (!facts._source?.conceptDoi) fail("facts.json: missing _source.conceptDoi");
if (!facts._source?.version) fail("facts.json: missing _source.version");
if (!facts._source?.md5) fail("facts.json: missing _source.md5");

const elIds = new Set(el.bodies.map((b) => b.id));
const factIds = new Set(facts.bodies.map((b) => b.id));
for (const id of elIds) if (!factIds.has(id)) fail(`facts.json missing body ${id}`);

const REQUIRED = ["a", "e", "i", "L", "longPeri", "longNode"];
for (const b of el.bodies) {
  for (const k of REQUIRED) {
    if (typeof b[k] !== "number") fail(`elements.json ${b.id}: missing ${k}`);
  }
  if (b.e < 0 || b.e >= 1) fail(`elements.json ${b.id}: eccentricity out of range`);
  if (b.a <= 0) fail(`elements.json ${b.id}: semi-major axis out of range`);
}

const FACT_FIELDS = ["massKg", "meanRadiusKm", "densityKgM3", "surfaceGravityMs2", "escapeVelocityKms",
  "blackbodyTempK", "rotationPeriodHrs", "dayLengthHrs", "obliquityDeg", "moons",
  "semimajorAxisKm", "orbitalPeriodDays", "meanOrbitalVelocityKms", "orbitEccentricity", "orbitInclinationDeg"];
for (const b of facts.bodies) {
  // Planets (bodies with a description) must carry every mapped field.
  if (b.description) {
    for (const k of FACT_FIELDS) if (!b.fields?.[k]) fail(`facts.json ${b.id}: missing ${k}`);
  }
  // Every emitted field, partial sheets included, needs value + provenance.
  for (const [k, f] of Object.entries(b.fields ?? {})) {
    if (typeof f.value !== "number") fail(`facts.json ${b.id}.${k}: value not a number`);
    if (!f.pageDate) fail(`facts.json ${b.id}.${k}: missing pageDate`);
    if (!f.waybackUrl) fail(`facts.json ${b.id}.${k}: missing waybackUrl`);
  }
}

// --- glossary.json ------------------------------------------------------------
if (!glossary._source?.license) fail("glossary.json: missing _source.license");
if (!glossary._source?.note) fail("glossary.json: missing _source.note");
const seenSlugs = new Set();
for (const t of glossary.terms ?? []) {
  if (!t.slug || seenSlugs.has(t.slug)) fail(`glossary.json: duplicate/empty slug ${t.slug}`);
  seenSlugs.add(t.slug);
  if (!t.term) fail(`glossary.json ${t.slug}: missing term`);
  if (!t.definition || t.definition.length < 20) fail(`glossary.json ${t.slug}: definition too short`);
  if (!t.sourceUrl?.startsWith("https://science.nasa.gov/")) fail(`glossary.json ${t.slug}: sourceUrl not NASA`);
  if (!t.retrieved) fail(`glossary.json ${t.slug}: missing retrieved`);
}
if ((glossary.terms ?? []).length < 40) fail("glossary.json: fewer than 40 terms");

// --- dwarf-planets.json ----------------------------------------------------------
if (!dwarfs._source?.note) fail("dwarf-planets.json: missing _source.note");
const DWARF_IDS = ["pluto", "ceres", "haumea", "makemake", "eris"];
const dwarfIds = new Set((dwarfs.bodies ?? []).map((b) => b.id));
for (const id of DWARF_IDS) if (!dwarfIds.has(id)) fail(`dwarf-planets.json: missing body ${id}`);
for (const b of dwarfs.bodies ?? []) {
  if (!["gated", "indicative"].includes(b.verdict)) fail(`dwarf-planets.json ${b.id}: bad verdict ${b.verdict} (drop must not ship)`);
  const k = b.keplerElements;
  if (!k) { fail(`dwarf-planets.json ${b.id}: missing keplerElements`); continue; }
  for (const f of ["a", "e", "i", "L", "LRate", "longPeri", "longNode"]) {
    if (typeof k[f] !== "number") fail(`dwarf-planets.json ${b.id}: keplerElements.${f} not a number`);
  }
  if (!(k.a > 0) || !(k.e >= 0 && k.e < 1)) fail(`dwarf-planets.json ${b.id}: elements out of range`);
  if (!(k.LRate > 0)) fail(`dwarf-planets.json ${b.id}: LRate must be positive`);
  const g = b.gate;
  if (!g || typeof g.fullWindowMaxDevKm !== "number" || typeof g.epochQualityMaxDevKm !== "number") {
    fail(`dwarf-planets.json ${b.id}: gate measurements missing`);
  }
  if (!b.fitArc?.firstObs || !b.fitArc?.lastObs) fail(`dwarf-planets.json ${b.id}: fitArc missing`);
}

// --- quiz-bank.json (curated conceptual bank; NASA citations required) ----------
const bank = JSON.parse(readFileSync(new URL("../src/data/quiz-bank.json", import.meta.url)));
if (!bank._source?.glossarySource) fail("quiz-bank.json: missing _source.glossarySource");
if (!bank._source?.retrieved) fail("quiz-bank.json: missing _source.retrieved");
const bankIds = new Set();
for (const it of bank.items ?? []) {
  if (!it.id || bankIds.has(it.id)) fail(`quiz-bank.json: duplicate/empty id ${it.id}`);
  bankIds.add(it.id);
  if (!it.question || it.question.length < 10) fail(`quiz-bank ${it.id}: question too short`);
  if (!Array.isArray(it.choices) || it.choices.length !== 4) fail(`quiz-bank ${it.id}: need exactly 4 choices`);
  if (!(it.answer >= 0 && it.answer <= 3)) fail(`quiz-bank ${it.id}: answer index out of range`);
  if (!it.explain) fail(`quiz-bank ${it.id}: missing explanation`);
  const m = /^https:\/\/science\.nasa\.gov\/universe\/glossary\/#([a-z-]+)$/.exec(it.sourceUrl ?? "");
  if (!m) fail(`quiz-bank ${it.id}: sourceUrl not a NASA glossary anchor (${it.sourceUrl})`);
  else if (!seenSlugs.has(m[1])) fail(`quiz-bank ${it.id}: cited glossary slug "${m[1]}" does not exist`);
}
if ((bank.items ?? []).length < 8) fail("quiz-bank.json: fewer than 8 curated items");

if (errors) { console.error(`${errors} problem(s) found`); process.exit(1); }
console.log("check-data: OK");