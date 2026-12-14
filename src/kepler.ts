/**
 * Heliocentric position solver implementing the algorithm published by JPL SSD
 * ("Approximate Positions of the Planets", https://ssd.jpl.nasa.gov/planets/approx_pos.html).
 *
 * Input: Julian ephemeris date (TDB). Output: heliocentric coords in AU in the
 * J2000 mean ecliptic frame (x toward equinox, z toward north ecliptic pole).
 *
 * NOTE: three.js uses y-up; the scene layer maps ecliptic (x, y, z) -> three (x, z, -y).
 */

export interface Elements {
  a: number; aRate: number;
  e: number; eRate: number;
  i: number; iRate: number;
  L: number; LRate: number;
  longPeri: number; longPeriRate: number;
  longNode: number; longNodeRate: number;
}

export interface Vec3 { x: number; y: number; z: number }

const DEG2RAD = Math.PI / 180;

function norm180(deg: number): number {
  // Normalize to [-180, +180)
  let d = deg % 360;
  if (d >= 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** Solve Kepler's equation M = E - e* sin(E), all in degrees (JPL convention). */
function solveKepler(Mdeg: number, edeg: number): number {
  let E = Mdeg + edeg * Math.sin(Mdeg * DEG2RAD); // JPL starting guess
  for (let n = 0; n < 30; n++) {
    const dM = Mdeg - (E - edeg * Math.sin(E * DEG2RAD));
    const dE = dM / (1 - (edeg / 57.29578) * Math.cos(E * DEG2RAD));
    E += dE;
    if (Math.abs(dE) <= 1e-6) break; // JPL tolerance: 1e-6 degrees
  }
  return E;
}

/**
 * Heliocentric ecliptic position (J2000) of a body at Julian date `jd`.
 * Returns AU.
 */
export function positionAU(el: Elements, jd: number): Vec3 {
  const T = (jd - 2451545.0) / 36525.0; // Julian centuries past J2000.0

  const a = el.a + el.aRate * T;
  const e = el.e + el.eRate * T;
  const I = el.i + el.iRate * T;
  const L = el.L + el.LRate * T;
  const w = el.longPeri + el.longPeriRate * T;   // longitude of perihelion
  const O = el.longNode + el.longNodeRate * T;   // longitude of ascending node

  const omega = w - O;                            // argument of perihelion
  const Mdeg = norm180(L - w);                    // mean anomaly (Table 1: b=c=s=0)
  const edeg = 57.29578 * e;                      // eccentricity in degrees (JPL factor)
  const Edeg = solveKepler(Mdeg, edeg);

  const xr = a * (Math.cos(Edeg * DEG2RAD) - e);
  const yr = a * Math.sqrt(1 - e * e) * Math.sin(Edeg * DEG2RAD);

  // Rotation R_z(-O) R_x(-I) R_z(-omega) per JPL formulae (radians).
  const co = Math.cos(omega * DEG2RAD), so = Math.sin(omega * DEG2RAD);
  const ci = Math.cos(I * DEG2RAD), si = Math.sin(I * DEG2RAD);
  const cO = Math.cos(O * DEG2RAD), sO = Math.sin(O * DEG2RAD);

  return {
    x:
      (co * cO - so * sO * ci) * xr +
      (-so * cO - co * sO * ci) * yr,
    y:
      (co * sO + so * cO * ci) * xr +
      (-so * sO + co * cO * ci) * yr,
    z:
      (so * si) * xr +
      (co * si) * yr,
  };
}

/**
 * Julian date from JS Date (UTC-based). The algorithm formally expects TDB;
 * the difference (Delta T: ~12 s in 1800, ~70 s in 2026) produces a small
 * along-track shift. Accepted simplification, disclosed in the About page.
 */
export function dateToJD(d: Date): number {
  return d.getTime() / 86400000 + 2440587.5;
}

export function jdToDate(jd: number): Date {
  return new Date((jd - 2440587.5) * 86400000);
}

/**
 * Validate a JD against the source table's validity window.
 * Bounds derived from elements.json _source.validRange (1800-01-01 .. 2050-01-01).
 */
export function inValidRange(jd: number, valid: { jdStart: number; jdEnd: number }): boolean {
  return jd >= valid.jdStart && jd <= valid.jdEnd;
}