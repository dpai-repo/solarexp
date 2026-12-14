/**
 * Data layer: loads cited static data and exposes simulation queries.
 * All positions come from kepler.ts + elements.json (JPL Table 1).
 */
import { positionAU, inValidRange, type Elements, type Vec3 } from "./kepler";
import elementsData from "./data/elements.json";
import factsData from "./data/facts.json";
import dwarfData from "./data/dwarf-planets.json";
import glossaryData from "./data/glossary.json";

export interface BodyDef {
  id: string;
  name: string;
  el: Elements;
}

export interface Facts {
  id: string;
  massKg: number;
  meanRadiusKm: number;
  densityKgM3: number;
  surfaceGravityMs2: number;
  escapeVelocityKms: number;
  blackbodyTempK: number;
  rotationPeriodHrs: number;
  dayLengthHrs: number;
  obliquityDeg: number;
  moons: number;
  semimajorAxisKm: number;
  orbitalPeriodDays: number;
  meanOrbitalVelocityKms: number;
  orbitEccentricity: number;
  orbitInclinationDeg: number;
  description: string;
}

/** One script-extracted fact value with per-field provenance (facts.json). */
export interface FactField {
  value: number;
  zenodoField: string;
  raw: string;
  rawUnit: string | null;
  unit: string | null;
  pageDate: string;
  waybackTimestamp: string;
  waybackUrl: string;
  extraction?: string; // set when recovered from raw HTML (parser gap)
}

export interface RawFactsBody {
  id: string;
  name: string;
  sheet: string;
  fields: Record<string, FactField>;
  description?: string;
}

/** All bodies in facts.json, including sun/moon/pluto (partial field sets). */
export const rawFacts: RawFactsBody[] = factsData.bodies as RawFactsBody[];
export const rawFactsById = new Map(rawFacts.map((b) => [b.id, b]));

/** Provenance block of facts.json (citation, version, md5) for About/panels. */
export const factsSource = factsData._source as {
  citation: string; conceptDoi: string; version: string; retrieved: string;
};

/** Raw fact value for any body (null when the sheet lacks the field). */
export function factValue(id: string, field: string): number | null {
  return rawFactsById.get(id)?.fields[field]?.value ?? null;
}

const AU_KM = 1.495978707e8;

export const validRange = elementsData._source.validRange as {
  jdStart: number;
  jdEnd: number;
};

export const bodies: BodyDef[] = (elementsData.bodies as (Elements & { id: string; name: string })[]).map(
  (b) => ({ id: b.id, name: b.name, el: b })
);

/** Flat fact fields for the 8 planets (panel + scale tools consume these). */
const FLAT_FACT_FIELDS = [
  "massKg", "meanRadiusKm", "densityKgM3", "surfaceGravityMs2", "escapeVelocityKms",
  "blackbodyTempK", "rotationPeriodHrs", "dayLengthHrs", "obliquityDeg", "moons",
  "semimajorAxisKm", "orbitalPeriodDays", "meanOrbitalVelocityKms", "orbitEccentricity",
  "orbitInclinationDeg",
] as const;

/**
 * Flat planet facts, flattened from the nested facts.json (Zenodo-derived).
 * Only bodies carrying every field are included — sun/moon/pluto have partial
 * sheets and are read via rawFacts/factValue instead.
 */
export const facts: Facts[] = rawFacts
  .filter((b) => FLAT_FACT_FIELDS.every((k) => typeof b.fields[k]?.value === "number"))
  .map((b) => {
    const out = { id: b.id, description: b.description ?? "" } as Facts;
    for (const k of FLAT_FACT_FIELDS) {
      (out as unknown as Record<string, number>)[k] = b.fields[k].value;
    }
    return out;
  });

export function bodyById(id: string): BodyDef {
  const b = bodies.find((x) => x.id === id);
  if (!b) throw new Error(`unknown body ${id}`);
  return b;
}

/** Heliocentric ecliptic position (AU) at Julian date. */
export function position(id: string, jd: number): Vec3 {
  return positionAU(bodyById(id).el, jd);
}

/** Orbital period in days derived from an element's mean-longitude rate. */
export function periodDaysFor(el: Elements): number {
  return 360 / (el.LRate * 100 / 36525);
}

/** Orbital period in days derived from the element's mean-longitude rate. */
export function periodDays(id: string): number {
  return periodDaysFor(bodyById(id).el);
}

/** Orbit path points (AU) sampled over one period. Ecliptic coords. */
export function orbitPathFor(el: Elements, jd: number, segments = 360): Vec3[] {
  const T = periodDaysFor(el);
  const pts: Vec3[] = [];
  for (let k = 0; k <= segments; k++) {
    pts.push(positionAU(el, jd + (T * k) / segments));
  }
  return pts;
}

/** Orbit path for a planet by id. */
export function orbitPath(id: string, jd: number, segments = 360): Vec3[] {
  return orbitPathFor(bodyById(id).el, jd, segments);
}

export function inRange(jd: number): boolean {
  return inValidRange(jd, validRange);
}

export const auToKm = AU_KM;

// ---- dwarf planets (SBDB osculating elements + Horizons gate) ----------------

export interface DwarfGate {
  epochQualityWindow: string;
  epochQualityMaxDevKm: number;
  nearEpochWindow: string;
  nearEpochMaxDevKm: number;
  fullWindow: string;
  fullWindowMaxDevKm: number;
  propagatedSigmaKm: number;
  method: string;
}

export interface DwarfBody {
  id: string;
  /** Official SBDB designation, number included (e.g. "1 Ceres"). */
  name: string;
  /** Designation without the number, for UI labels. */
  shortName: string;
  orbitClass: string | null;
  solnDate: string;
  orbitId: string;
  epochJD: number;
  fitArc: { firstObs: string; lastObs: string; nObsUsed: number };
  elements: Record<string, { value: number; sigma: number | null; units: string | null }>;
  /** Fixed-elements form (rates = 0) consumable by positionAU(). */
  el: Elements;
  phys: Record<string, { value: string; units: string | null; desc: string; ref: string }>;
  verdict: "gated" | "indicative";
  gate: DwarfGate;
}

export const dwarfs: DwarfBody[] = (dwarfData.bodies as (Omit<DwarfBody, "el" | "shortName"> & { keplerElements: Elements })[])
  .map(({ keplerElements, ...rest }) => ({
    ...rest,
    el: keplerElements,
    shortName: rest.name.replace(/^\d+\s+/, ""),
  }));

export const dwarfById = new Map(dwarfs.map((d) => [d.id, d]));

/** Heliocentric position (AU) of a dwarf planet at Julian date. */
export function dwarfPosition(id: string, jd: number): Vec3 {
  const d = dwarfById.get(id);
  if (!d) throw new Error(`unknown dwarf planet ${id}`);
  return positionAU(d.el, jd);
}

// ---- glossary (NASA Science) ---------------------------------------------------

export interface GlossaryTerm {
  slug: string;
  term: string;
  letter: string;
  definition: string;
  sourceUrl: string;
  retrieved: string;
}

export const glossary: GlossaryTerm[] = glossaryData.terms as GlossaryTerm[];
export const glossaryBySlug = new Map(glossary.map((t) => [t.slug, t]));

/** Mean radius in scene units where 1 unit = 1 AU, for a given exaggeration factor. */
export function displayRadius(id: string, exaggeration: number): number {
  const f = facts.find((x) => x.id === id);
  if (!f) return 0;
  return ((f.meanRadiusKm / AU_KM) * exaggeration);
}

export const SUN_RADIUS_KM = 695700; // NASA solar parameters
export function sunRadius(exaggeration: number): number {
  return (SUN_RADIUS_KM / AU_KM) * exaggeration;
}