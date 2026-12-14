# Solar System Explorer

An educational 3D solar-system explorer with heliocentric positions computed at
runtime from JPL's published approximate-elements algorithm. Accuracy first:
every number in the app traces to a cited primary source, and simplifications
are disclosed in the in-app About dialog.

## Stack

Three.js (WebGL2) + Vite + TypeScript, vanilla DOM UI. 1 scene unit = 1 AU.

## Data sources

| Data | Source | File |
| --- | --- | --- |
| Orbital elements (1800–2050) | JPL SSD, "Approximate Positions of the Planets", Table 1 | `src/data/elements.json` |
| Planet facts | NASA NSSDCA Planetary Fact Sheets | `src/data/facts.json` |
| Textures | Solar System Scope (CC BY 4.0) | `public/textures/` |

Positions use JPL's exact published algorithm (`src/kepler.ts`): elements linear
in T (Julian centuries past J2000), Kepler's equation solved per JPL's
iteration, rotation into the J2000 mean ecliptic. No perturbations, no
relativity — the table's inherent accuracy applies (see About dialog; measured
cross-check against JPL Horizons in `elements.json._source.crossCheck`).

## Commands

```sh
npm install
npm run dev              # local dev server
npm run build            # type-check + production build to dist/
npm run check-data       # data validator (citations, completeness, ranges)
npm run check-positions  # cross-check solver vs JPL Horizons (network)
```

Deploy: pushing to `main` builds and publishes via GitHub Pages
(`.github/workflows/pages.yml`); site URL is the repo's Pages URL.

## Accuracy notes

- Solver verified against JPL Horizons vector ephemeris (heliocentric,
  J2000 ecliptic): max deviation over 1805–2045 samples is within a small
  multiple of JPL's published nominal errors (1 000 km Mercury … 1.5 M km
  Saturn). Rerun `npm run check-positions` to reproduce.
- Sky events (conjunctions, oppositions, transits) verified against known
  historical dates: Mercury transits 2003-05-07 / 2006-11-08 / 2016-05-09 /
  2019-11-11, Venus transits 2004-06-08 / 2012-06-06, Mars opposition
  2025-01-16, Jupiter oppositions 2024-12-07 / 2026-01-10.
- Dates are read as UTC; the algorithm expects TDB (sub-minute difference,
  disclosed in About).
- Default view exaggerates body sizes (power scale + minimum pixel size);
  "True scale" shows exact size-to-distance ratios.
