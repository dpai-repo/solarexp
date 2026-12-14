# Handoff: Solar System Explorer — v2 implementation

Date: 2026-12-14 · Repo: https://github.com/dpai-repo/solarexp (public, `main`) · Live: https://dpai-repo.github.io/solarexp/

Read this whole file before touching code. It records the verified state of v1,
the two known bugs, every locked v2 decision, the data sources with exact URLs,
and the implementation order agreed with the user.

---

## 1. What v1 is (verified, deployed)

Educational 3D solar-system explorer. Three.js (WebGL2) + Vite + TypeScript,
vanilla DOM UI, no framework. 1 scene unit = 1 AU. Static site, no backend.

Key files:

| File | Role |
| --- | --- |
| `src/kepler.ts` | JPL "Approximate Positions of the Planets" Table 1 solver. Verified line-by-line against the source page. Do not "improve" it. |
| `src/data/elements.json` | Table 1 elements verbatim + `_source.nominalErrors1800to2050` + `_source.crossCheck` (measured deviations). |
| `src/data/facts.json` | Planet facts. **Currently from web.archive.org 2024 snapshots — superseded by Round 1a (Zenodo re-sourcing).** |
| `src/model.ts` | Data layer: `position()`, `periodDays()`, `orbitPath()`, `displayRadius()`, `auToKm`, `bodies`, `facts`. |
| `src/events.ts` | Sky-event finder (conjunctions/oppositions/transits). Verified against known dates. |
| `src/scene.ts` | Three.js scene, textures, lighting, `setTrueScale()`/`applyScale()`, picking. |
| `src/main.ts` | App wiring: labels, panel, transport, toggles, About dialog, `updateBodies()`, `updateCamera()`. |
| `scripts/check-data.mjs` | Data validator (citations, completeness, ranges). Runs in CI. |
| `scripts/horizons-check.mjs` | Dev-time cross-check vs JPL Horizons. |
| `.github/workflows/pages.yml` | CI: check-data → build → GitHub Pages deploy on push to `main`. |

### Verified accuracy (do not regress these)

- Solver vs Horizons (CENTER=@sun, J2000 ecliptic, TIME_TYPE=UT), max deviation
  over 1805–2045 samples: Mercury 4.6k km · Venus 5.8k · Earth 12.1k · Mars 100k ·
  Jupiter 1.4M · Saturn 4.0M · Uranus 2.3M · Neptune 1.3M km — within small multiples
  of JPL's published nominal errors (1k–1.5M km). Reproduce: `npm run check-positions`.
- Event engine vs known dates — all exact: Mercury transits 2003-05-07, 2006-11-08,
  2016-05-09, 2019-11-11; Venus transits 2004-06-08, 2012-06-06; Mars opposition
  2025-01-16; Jupiter oppositions 2024-12-07, 2026-01-10.
- Events geometry convention: θ = geocentric planet longitude − Earth heliocentric
  longitude; θ=0 → opposition (outer planets), θ=180 → conjunction; transits require
  the planet in front of the Sun (geocentric distance < Earth–Sun distance).
  Elongation vector is `p − e` (geocentric planet vector), Sun direction `−e`.
  Two earlier bugs (swapped labels, sign-flipped elongation) were fixed — don't reintroduce.

### Environment notes

- No SSH deploy path (turbo.trans.am:22 refused); deployment is GitHub Pages via CI.
  `gh` CLI is authenticated as `dpai-repo` (PAT: push works; `pages`/`actions:write`
  scopes absent — Pages source was enabled manually by the user; workflow_dispatch via
  API returns 403, so re-trigger deploys with an empty commit push).
- Dev server: `npm run dev -- --port 5199 --strictPort` (was running via nohup; log
  /tmp/opencode/vite.log). Headless screenshots:
  `chromium --headless=new --no-sandbox --enable-unsafe-swiftshader --hide-scrollbars
  --window-size=W,H --virtual-time-budget=4000 --screenshot=$HOME/shots/X.png
  http://localhost:5199/` (write under $HOME — /tmp is snap-confined).
- Validation gate before every push: `node scripts/check-data.mjs && npx tsc --noEmit && npm run build`.
- eclToThree mapping: (x, y, z) → (x, z, −y). Orbit lines drawn at J2000 (jd 2451545.0).
- Moon: circular mean-motion approximation, 27.321661 d period, decorative separation
  0.06 AU unless true-scale (0.00257 AU). Disclosed in About.

---

## 2. Known bugs (Round 0 — fix first)

### 0a. Earth View shows mostly black screen

Root cause (`main.ts updateCamera`): camera is placed at Earth + 0.02 AU along the
*anti-sunward* direction and looks back toward the Sun — it stares at Earth's night side.

Fix (decided): **cinematic start + free orbit.** Camera starts sun-side of Earth,
offset laterally and slightly above the ecliptic (a few thousandths of an AU), looking
toward the Sun, so the frame contains Earth's lit limb + Sun + near-sun planets
(the educational point: transits/conjunctions/retrograde). OrbitControls remain live
from that pose (target = look point near the Sun). Verify with a headless screenshot
that Earth is lit and the Sun is in frame.

### 0b. Moon engulfs Earth at True Scale

Root cause (`scene.ts applyScale()`): swaps Sun/planet geometries to true radii but
never rebuilds the **moon** geometry — it keeps its decorative radius (~0.0013 AU)
while `main.ts` snaps the separation to the true 0.00257 AU, so the oversized Moon
swallows Earth.

Fix: rebuild moon geometry to true radius (1737.4 km / auToKm AU) inside `applyScale()`;
ensure mesh scale resets to 1 in true-scale both directions (the min-pixel clamp in
`main.ts updateBodies()` already returns early on `trueScale` — verify); retune the
Earth/Moon label-collision nudge in `updateLabels()` (tuned for the 0.06 AU separation).

### 0c. Housekeeping

Bump GitHub Actions to Node 22 (checkout/setup-node currently emit Node 20
deprecation warnings).

---

## 3. Locked v2 decisions (from user, 2026-12-13/14)

1. **Facts canonical source = Zenodo NSSDC archive**, always the latest version
   (see §4.1). Regenerate `facts.json` from it; cite the DOI per record.
2. **Dwarf planets: all five** (Pluto, Ceres, Haumea, Makemake, Eris) — each ships
   only if it passes the Horizons accuracy gate (§4.3).
3. Earth View: cinematic start + free orbit (0a).
4. Quiz: **hybrid** — data-generated recall questions from facts.json + small curated
   conceptual bank, each curated item carrying a NASA-source citation.
5. Glossary: **NASA primary** (science.nasa.gov glossary); ESA/JAXA only for terms
   NASA lacks. Per-term source URL + retrieval date.
6. Order: **by efficiency** — bug fixes → data foundation (unblocks everything) →
   features with a11y built in → a11y sweep last.

---

## 4. Data sources (exact references)

### 4.1 Zenodo NSSDC fact-sheet archive — STANDING SOURCE FOR FACTS

- Concept DOI (always resolves to latest): **10.5281/zenodo.20122987**
- Latest verified version: **v1.1.0, published 2026-05-28**, version DOI
  10.5281/zenodo.20426712 ("fixes in parsing increased the number of generated fields").
- Latest-file download URLs (concept DOI form):
  - `https://zenodo.org/records/20122987/files/parsed_archive.json.gz?download=1`
    (md5 at v1.1.0: a8a68c66b3d9dd7788d1cb1025013b18, 43.9 kB)
  - `https://zenodo.org/records/20122987/files/parsed_archive.csv.gz?download=1`
- Contents: 913 distinct captures of 13 fact sheets (Sun, 8 planets, Moon, **Pluto**,
  asteroid + comet summaries), Dec 1996 → May 2025. Per body: every capture with
  Wayback timestamp, NSSDC `page_date`, source `wayback_url`, and `fields` dict where
  each value carries `raw`, parsed `value`, `unit`.
- License: MIT (curation); underlying NSSDC data is US-government public domain.
  Cite as: Aye, K. M. (2025/2026), Zenodo, DOI 10.5281/zenodo.20122987.
- Context blog: https://michaelaye.github.io/posts/2026-05-14_nssdc-factsheets-archive/
- Refresh rule: re-pull from the concept-DOI URL whenever facts are refreshed; record
  the version + md5 in `facts.json._source`.

### 4.2 NASA Science glossary

- `https://science.nasa.gov/universe/glossary/` — one A–Z page, terms anchored
  (e.g. `#a`, `#e`…), public domain. Extract solar-system-relevant terms
  (perihelion/aphelion, AU, ecliptic, eccentricity, obliquity/axial tilt, tidal
  locking, transit, conjunction, opposition, retrograde motion, dwarf planet, …)
  into `glossary.json` with source URL + retrieval date per term. ESA/JAXA glossaries
  only as supplements for terms NASA lacks (verify they exist at extraction time).

### 4.3 Dwarf-planet positions — SBDB API + Horizons gate

- Elements: `https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=<name>` (verified live for
  Eris: osculating elements, equinox J2000, DE441-based, epoch ~2026, sigmas included).
  Fetch Pluto, Ceres, Haumea, Makemake, Eris into `src/data/dwarf-planets.json` with
  retrieval date, orbit_id, sigma values embedded (same treatment as elements.json).
- **Caveat (disclose in About):** single-epoch osculating elements, *not* Table-1
  linear rates. Eris (561 y period) barely moves in 1800–2050 — safe. Pluto (248 y)
  traverses ~⅘ of an orbit inside the window — accuracy must be measured, not assumed.
- Gate: extend `scripts/horizons-check.mjs` pattern — cross-check each dwarf planet
  vs Horizons (CENTER=@sun) over 1800–2050 samples; a body ships only if max deviation
  is within a defensible multiple of its element sigmas; record measured deviations in
  `dwarf-planets.json._source` and disclose per body in the About dialog. If Pluto
  fails, label its position "indicative" or drop it — bad data is worse than no data.
- Facts for Pluto/Ceres: NSSDC archive includes Pluto and asteroid-summary sheets.
- Scene integration: toggle, rendered through the same Kepler path, min-pixel clamp
  applies in decorative mode like the planets.

### 4.4 Existing sources (unchanged)

- Orbital elements: JPL SSD "Approximate Positions of the Planets" Table 1,
  https://ssd.jpl.nasa.gov/planets/approx_pos.html (values in elements.json verbatim).
- Textures: Solar System Scope, CC BY 4.0, `public/textures/` (attribution in About).

---

## 5. Implementation plan (efficiency order)

### Round 0 — bug fixes (ship first)
0a Earth View cinematic camera · 0b Moon true-scale geometry · 0c Node 22 in CI.
Gate: `check-data && tsc --noEmit && build` + desktop/mobile screenshots.

### Round 1a — data foundation
1. **Facts re-sourcing**: dev-time script (e.g. `scripts/fetch-facts.mjs`) downloads
   `parsed_archive.json.gz` from the Zenodo concept-DOI URL, takes the latest capture
   per field per body, regenerates `facts.json` with per-field provenance
   (`page_date`, `wayback_url`, Zenodo DOI + version + md5 in `_source`). Extend
   `check-data` for the new shape. This retires the "archived snapshot" caveat.
2. **Glossary data**: extract NASA glossary terms → `glossary.json`; `check-data`
   validates citations.
3. **Dwarf-planet data + gate**: SBDB fetch script → `dwarf-planets.json`; Horizons
   cross-check; apply gate rule (§4.3).

### Round 1b — features (a11y built in from the start)
4. **Scale tools**: 2D size comparison + distance ladder (log/linear toggle), numbers
   from facts.json / dwarf-planets.json. 2D overlay, not 3D (true-scale planets are
   sub-pixel in 3D).
5. **Quiz**: hybrid per §3.4; scoring persisted in localStorage; per-planet + overall.
6. **Glossary UI**: renders 1a.2 data; cross-link from planet panels where a term
   appears.
7. **Dwarf planets in scene**: toggle + measured-accuracy disclosure.

### Round 1c — accessibility sweep (last)
8. Keyboard nav (focus traps, arrow-key time stepping), ARIA on all controls,
   screen-reader scene description ("8 planets, current date, next event…"),
   accessible data-table fallback for positions/events.

### Deferred
Asteroid-belt sampling (no sourced catalog), Saturn ring detail (low value), other
moons (partial sets invite "why is X missing").

---

## 6. Working agreement

- Accuracy first: every displayed number traceable to a cited source; simplifications
  disclosed in the About dialog (`initAbout` in `main.ts`).
- No hand-copied facts — data files are script-generated from primary sources with
  retrieval metadata; `check-data` fails the build on missing citations.
- Keep changes consistent with existing code style (vanilla TS, no new deps unless
  justified).
- Push to `main` deploys automatically; verify the live URL after deploy.