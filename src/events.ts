/**
 * Sky-event finder: conjunctions, oppositions and inner-planet transits of the Sun
 * as seen from Earth. All geometry from the same Kepler model (no separate source).
 */
import { position } from "./model";
import type { Vec3 } from "./kepler";

const DEG = Math.PI / 180;
const SUN_ANGULAR_RADIUS_DEG = 0.266; // Sun's mean angular radius as seen from Earth (~0.266°)

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}
function angleDeg(a: Vec3, b: Vec3): number {
  const dot = (a.x * b.x + a.y * b.y + a.z * b.z) / (len(a) * len(b));
  return Math.acos(Math.min(1, Math.max(-1, dot))) / DEG;
}

/** Geocentric elongation of `id` from the Sun, in degrees. */
function elongation(id: string, jd: number): number {
  const p = position(id, jd);
  const e = position("earth", jd);
  // Geocentric planet vector is p - e; Sun direction is -e.
  return angleDeg(sub(p, e), { x: -e.x, y: -e.y, z: -e.z });
}

/** Geocentric planet-minus-Sun ecliptic longitude difference, in [0, 360). */
function lonDiff(id: string, jd: number): number {
  const p = position(id, jd);
  const e = position("earth", jd);
  const planetLon = Math.atan2(p.y - e.y, p.x - e.x) / DEG;
  const sunLon = Math.atan2(-e.y, -e.x) / DEG + 180;
  return ((planetLon - sunLon) % 360 + 360) % 360;
}

/** Wrap degrees into [-180, 180). */
function wrap180(d: number): number {
  return ((d + 180) % 360 + 360) % 360 - 180;
}

export type EventKind = "conjunction" | "opposition" | "transit";

export interface SkyEvent {
  jd: number;
  kind: EventKind;
  detail: string;
}

function bisect(f: (t: number) => number, a: number, b: number): number {
  let fa = f(a);
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (fm === 0) return m;
    if (fa * fm < 0) b = m;
    else { a = m; fa = fm; }
  }
  return (a + b) / 2;
}

/** Refine an elongation minimum near t0 by ternary search. */
function refineMinimum(id: string, t0: number, span: number): { jd: number; el: number } {
  let lo = t0 - span, hi = t0 + span;
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (elongation(id, m1) < elongation(id, m2)) hi = m2;
    else lo = m1;
  }
  const jd = (lo + hi) / 2;
  return { jd, el: elongation(id, jd) };
}

/**
 * Scan [from, to] (JD) for sky events involving `id`.
 *
 * Geometry: θ = lonDiff is the geocentric planet longitude minus Earth's
 * heliocentric longitude. θ = 0° means the planet lies opposite the Sun as
 * seen from Earth (opposition — reachable only outside Earth's orbit);
 * θ = 180° means planet–Sun alignment (conjunction). At a conjunction the
 * planet is in front of the Sun (inferior) when its geocentric distance is
 * below the Earth–Sun distance, behind it (superior) otherwise.
 */
export function findEvents(id: string, from: number, to: number, stepDays = 2): SkyEvent[] {
  const out: SkyEvent[] = [];

  let prev = lonDiff(id, from);
  for (let t = from + stepDays; t <= to; t += stepDays) {
    const cur = lonDiff(id, t);

    // Opposition: θ wraps through 0° (planet opposite the Sun; outer planets only).
    // θ increases for interior planets, decreases for outer ones — catch both wraps.
    if ((prev > 270 && cur < 90) || (prev < 90 && cur > 270)) {
      const jd = bisect((x) => wrap180(lonDiff(id, x)), t - stepDays, t);
      out.push({ jd, kind: "opposition", detail: `${id} opposite the Sun in Earth's sky` });
    }
    // Conjunction: θ crosses 180 (planet aligned with the Sun).
    if ((prev < 180 && cur >= 180) || (prev > 180 && cur <= 180)) {
      const jd = bisect((x) => lonDiff(id, x) - 180, t - stepDays, t);
      if (Math.abs(wrap180(lonDiff(id, jd) - 180)) < 1) {
        const p = position(id, jd);
        const e = position("earth", jd);
        const inFront = len(sub(p, e)) < len(e); // planet between Earth and Sun?
        out.push({
          jd,
          kind: "conjunction",
          detail: `${id} ${inFront ? "inferior" : "superior"} conjunction with the Sun`,
        });
      }
    }
    prev = cur;
  }

  // Transits: elongation minimum below the solar radius, planet in front.
  if (id === "mercury" || id === "venus") {
    let prevV = elongation(id, from);
    let prevPrevV = Infinity;
    for (let t = from + stepDays; t <= to; t += stepDays) {
      const v = elongation(id, t);
      if (prevV < prevPrevV && prevV <= v && prevV < 5) {
        const { jd, el } = refineMinimum(id, t - stepDays, 2 * stepDays);
        const p = position(id, jd);
        const e = position("earth", jd);
        const inFront = len(sub(p, e)) < len(e); // behind the Sun -> not a transit
        if (el < SUN_ANGULAR_RADIUS_DEG && inFront) {
          out.push({
            jd,
            kind: "transit",
            detail: `${id} crossed the solar disk (min elongation ${el.toFixed(2)}°)`,
          });
        }
      }
      prevPrevV = prevV;
      prevV = v;
    }
  }

  return out.sort((a, b) => a.jd - b.jd);
}