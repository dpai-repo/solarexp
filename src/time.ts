/** Simulation clock: Julian date + speed, advanced by wall-clock delta. */
import { dateToJD, jdToDate } from "./kepler";
import { inRange } from "./model";

export class SimClock {
  jd: number;
  /** simulated seconds per real second */
  speed = 86400;
  playing = true;
  onChange: (() => void) | null = null;

  constructor(startJD?: number) {
    this.jd = startJD ?? dateToJD(new Date());
  }

  /** Advance by real-time delta (seconds). Clamps to valid range. */
  advance(realDtSec: number): boolean {
    if (!this.playing || this.speed === 0) return false;
    const next = this.jd + (this.speed * realDtSec) / 86400;
    if (!inRange(next)) {
      this.playing = false;
      return false;
    }
    this.jd = next;
    return true;
  }

  setJD(jd: number): boolean {
    if (!inRange(jd)) return false;
    this.jd = jd;
    return true;
  }

  now(): Date {
    return jdToDate(this.jd);
  }
}