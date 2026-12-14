#!/usr/bin/env node
/**
 * Extracts the solar-system-relevant subset of the NASA Science glossary into
 * src/data/glossary.json. Definitions are extracted verbatim from the page
 * (no hand-copying); the term selection below is an editorial curation.
 *
 * NASA coverage gaps (verified 2026-12-14): no entries for conjunction,
 * opposition, obliquity/axial tilt, precession, libration, syzygy,
 * elongation. Supplements were scoped per HANDOFF §4.2 but not shipped:
 * the ESA glossary page (esa.int/Science_Exploration/Space_Science/Glossary)
 * is a JS shell with no server-rendered term content, and no JAXA glossary
 * URL could be verified. The app explains conjunction/opposition inline in
 * its events panel instead.
 *
 * Usage: node scripts/fetch-glossary.mjs   (needs network)
 */
import { writeFileSync } from "node:fs";

const URL_ = "https://science.nasa.gov/universe/glossary/";
const UA = "solarexp-build/1.0 (https://github.com/dpai-repo/solarexp)";
const OUT = new URL("../src/data/glossary.json", import.meta.url);

/** Editorial selection: solar-system-relevant terms (slugs on the page). */
const SELECTED = [
  // orbits & geometry
  "astronomical-unit", "orbit", "ellipse", "eccentricity", "inclination",
  "semimajor-axis", "periapsis", "apoapsis", "ecliptic", "revolution",
  "rotation", "retrograde", "resonance", "angular-momentum",
  "degree", "arcminute", "arcsecond", "season", "year",
  // bodies
  "star", "planet", "dwarf-planet", "satellite", "moon",
  "asteroid", "comet", "planetesimal", "trojan-asteroid", "solar-system",
  // physical properties
  "mass", "density", "gravity", "magnitude", "phase", "terminator",
  "tidally-locked", "synchronous-rotation", "tidal-heating", "atmosphere",
  "planetary-ring", "snow-line", "roche-limit",
  // observations & events
  "transit", "transit-technique", "transiting-planet", "eclipse",
  "solar-eclipse", "occultation", "secondary-eclipse", "light-year",
  // the Sun
  "sunspots", "solar-flare", "solar-wind", "corona", "blackbody", "temperature",
];

const res = await fetch(URL_, { headers: { "User-Agent": UA } });
if (!res.ok) throw new Error(`glossary fetch failed: ${res.status}`);
const html = await res.text();

// --- parse: walk headings, tracking the current letter section -------------
const headingRe = /<h([23]) id="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/g;
const marks = [];
let m;
while ((m = headingRe.exec(html)) !== null) {
  marks.push({ level: m[1], id: m[2], title: m[3], start: m.index, end: headingRe.lastIndex });
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&[a-z]+;/gi, ""); // drop any remaining named entities
}

/** Definition HTML → plain text: paragraphs separated by blank lines. */
function toText(fragment) {
  return fragment
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|li|ul|ol|h[1-6]|div|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .split("\n")
    .map((l) => decodeEntities(l).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}

const bySlug = new Map();
let letter = "";
for (let i = 0; i < marks.length; i++) {
  const mark = marks[i];
  if (mark.level === "2" && /^[a-z]$/.test(mark.id)) { letter = mark.id; continue; }
  if (mark.level !== "3") continue;
  const stop = marks[i + 1]?.start ?? html.length;
  bySlug.set(mark.id, {
    slug: mark.id,
    letter,
    term: decodeEntities(mark.title).replace(/\s+/g, " ").trim(),
    definition: toText(html.slice(mark.end, stop)),
  });
}

// --- select -------------------------------------------------------------------
const terms = [];
for (const slug of SELECTED) {
  const t = bySlug.get(slug);
  if (!t) throw new Error(`glossary page no longer has term "${slug}"`);
  if (!t.definition) throw new Error(`term "${slug}" has empty definition`);
  terms.push({
    slug,
    term: t.term,
    letter: t.letter,
    definition: t.definition,
    sourceUrl: `${URL_}#${slug}`,
    retrieved: new Date().toISOString().slice(0, 10),
  });
}

const out = {
  _source: {
    name: "NASA Science glossary",
    url: URL_,
    retrieved: terms[0].retrieved,
    license: "U.S. Government work, public domain (science.nasa.gov)",
    note: "Solar-system-relevant subset selected editorially; definitions extracted verbatim. NASA lacks conjunction/opposition/obliquity entries; ESA page is a JS shell and no JAXA glossary could be verified (2026-12-14), so no supplements shipped — the app defines conjunction/opposition inline in its events panel.",
  },
  terms,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${OUT.pathname} (${terms.length} terms)`);