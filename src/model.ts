/**
 * Data layer: loads cited static data and exposes simulation queries.
 * All positions come from kepler.ts + elements.json (JPL Table 1).
 */
import { positionAU, inValidRange, type Elements, type Vec3 } from "./kepler";
import elementsData from "./data/elements.json";
import factsData from "./data/facts.json";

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

const AU_KM = 1.495978707e8;

export const validRange = elementsData._source.validRange as {
  jdStart: number;
  jdEnd: number;
};

export const bodies: BodyDef[] = (elementsData.bodies as (Elements & { id: string; name: string })[]).map(
  (b) => ({ id: b.id, name: b.name, el: b })
);

export const facts: Facts[] = factsData.bodies as Facts[];

export function bodyById(id: string): BodyDef {
  const b = bodies.find((x) => x.id === id);
  if (!b) throw new Error(`unknown body ${id}`);
  return b;
}

/** Heliocentric ecliptic position (AU) at Julian date. */
export function position(id: string, jd: number): Vec3 {
  return positionAU(bodyById(id).el, jd);
}

/** Orbital period in days derived from the element's mean-longitude rate. */
export function periodDays(id: string): number {
  const rate = bodyById(id).el.LRate; // deg / century
  return 360 / (rate * 100 / 36525);
}

/** Orbit path points (AU) sampled over one period. Ecliptic coords. */
export function orbitPath(id: string, jd: number, segments = 360): Vec3[] {
  const T = periodDays(id);
  const pts: Vec3[] = [];
  for (let k = 0; k <= segments; k++) {
    pts.push(position(id, jd + (T * k) / segments));
  }
  return pts;
}

export function inRange(jd: number): boolean {
  return inValidRange(jd, validRange);
}

export const auToKm = AU_KM;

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