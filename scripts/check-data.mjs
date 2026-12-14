#!/usr/bin/env node
/**
 * Data validator (build gate). Fails on:
 *  - missing _source.url / retrieved in any data file
 *  - facts missing for any body present in elements.json
 *  - element values outside plausible ranges (typo guard)
 */
import { readFileSync } from "node:fs";

const el = JSON.parse(readFileSync(new URL("../src/data/elements.json", import.meta.url)));
const facts = JSON.parse(readFileSync(new URL("../src/data/facts.json", import.meta.url)));

let errors = 0;
const fail = (msg) => { console.error("ERROR:", msg); errors++; };

for (const [name, data] of [["elements.json", el], ["facts.json", facts]]) {
  if (!data._source?.url) fail(`${name}: missing _source.url`);
  if (!data._source?.retrieved) fail(`${name}: missing _source.retrieved`);
}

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
for (const f of facts.bodies) {
  for (const k of FACT_FIELDS) {
    if (typeof f[k] !== "number") fail(`facts.json ${f.id}: missing ${k}`);
  }
}

if (errors) { console.error(`${errors} problem(s) found`); process.exit(1); }
console.log("check-data: OK");