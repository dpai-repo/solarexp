/**
 * 3D scene. 1 scene unit = 1 AU, ecliptic plane = XZ (ecliptic y -> three -z).
 * Default body sizes use a compressed power scale (decorative, labeled);
 * "true scale" mode uses exact R/AU ratios.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { bodies, facts, dwarfs, orbitPath, orbitPathFor, SUN_RADIUS_KM, auToKm } from "./model";
import type { Vec3 } from "./kepler";

const AU_KM = auToKm;
const MOON_RADIUS_KM = 1737.4; // NASA planetary fact sheet
// Dwarf planets carry no sourced radii in the project data (SBDB phys_par has
// only H and rotation period), so they render at one uniform decorative size —
// disclosed in the About dialog and per-body panels; hidden in true-scale mode.
export const DWARF_DECOR_KM = 1000;
const TEX: Record<string, string> = {
  mercury: "textures/2k_mercury.jpg",
  venus: "textures/2k_venus_atmosphere.jpg",
  earth: "textures/2k_earth_daymap.jpg",
  mars: "textures/2k_mars.jpg",
  jupiter: "textures/2k_jupiter.jpg",
  saturn: "textures/2k_saturn.jpg",
  uranus: "textures/2k_uranus.jpg",
  neptune: "textures/2k_neptune.jpg",
  moon: "textures/2k_moon.jpg",
};
const BASE_COLOR: Record<string, number> = {
  mercury: 0x9c8e82, venus: 0xe0c9a0, earth: 0x3a6ea5, mars: 0xc15930,
  jupiter: 0xd8ca9d, saturn: 0xead6b8, uranus: 0x9fe3e3, neptune: 0x4b70dd,
};
const DWARF_COLOR: Record<string, number> = {
  pluto: 0xc9b7a2, ceres: 0x8e8a84, haumea: 0xd4c5b0, makemake: 0xd8cbb8, eris: 0xbfc4cc,
};

/** Decorative size: compressed power scale in AU (never claim accuracy in this mode). */
function decorativeRadius(radiusKm: number): number {
  return Math.pow(radiusKm / AU_KM, 0.45);
}

export function eclToThree(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.z, -v.y);
}

export interface SceneHandles {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  planetMeshes: Map<string, THREE.Mesh>;
  sunMesh: THREE.Mesh;
  moonMesh: THREE.Mesh;
  dwarfMeshes: Map<string, THREE.Mesh>;
  orbitLines: Map<string, THREE.Line>;
  dwarfOrbitLines: Map<string, THREE.Line>;
  setTrueScale(on: boolean): void;
  setDwarfsVisible(on: boolean): void;
  resize(): void;
  render(): void;
  pick(clientX: number, clientY: number): string | null;
  labelPos(id: string): THREE.Vector3 | null;
}

export async function createScene(canvas: HTMLCanvasElement): Promise<SceneHandles> {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02030a);

  const camera = new THREE.PerspectiveCamera(50, 1, 1e-4, 20000);
  camera.position.set(0, 2.2, 3.4);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.005;
  controls.maxDistance = 400;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  // Lighting: sun as point light + weak ambient so night sides aren't pure black.
  // decay 0 = no distance falloff: the default view is decorative (exaggerated
  // sizes), so every planet gets uniform exposure instead of inner planets
  // blowing out; the terminator (day/night side) still comes from the light position.
  const sunLight = new THREE.PointLight(0xffffff, 5, 0, 0);
  scene.add(sunLight);
  scene.add(new THREE.AmbientLight(0x223044, 0.35));

  // Starfield (decorative, not a catalog).
  {
    const N = 5000;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * 2 - 1;
      const t = Math.random() * Math.PI * 2;
      const r = 8000;
      const s = Math.sqrt(1 - u * u);
      pos[i * 3] = r * s * Math.cos(t);
      pos[i * 3 + 1] = r * u;
      pos[i * 3 + 2] = r * s * Math.sin(t);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbfd0ff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.8 })));
  }

  // Sun
  const sunMesh = new THREE.Mesh(
    new THREE.SphereGeometry(decorativeRadius(SUN_RADIUS_KM), 48, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd75e })
  );
  sunMesh.name = "sun";
  scene.add(sunMesh);

  // Planets + orbits + labels anchors
  const loader = new THREE.TextureLoader();
  const planetMeshes = new Map<string, THREE.Mesh>();
  const orbitLines = new Map<string, THREE.Line>();
  const jd0 = 2451545.0; // orbit shapes drawn at J2000 (slowly precessing; fine for v1)

  for (const b of bodies) {
    const f = facts.find((x) => x.id === b.id)!;
    const tex = await loader.loadAsync(TEX[b.id]).catch(() => null);
    const mat = new THREE.MeshStandardMaterial({
      map: tex ?? undefined,
      color: tex ? 0xffffff : BASE_COLOR[b.id] ?? 0xaaaaaa,
      roughness: 0.9,
      metalness: 0,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(decorativeRadius(f.meanRadiusKm), 40, 28), mat);
    mesh.name = b.id;
    scene.add(mesh);
    planetMeshes.set(b.id, mesh);

    if (b.id === "saturn") {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(decorativeRadius(f.meanRadiusKm) * 1.3, decorativeRadius(f.meanRadiusKm) * 2.3, 64),
        new THREE.MeshBasicMaterial({ color: 0xc9b896, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
      );
      ring.rotation.x = Math.PI / 2 - THREE.MathUtils.degToRad(f.obliquityDeg);
      mesh.add(ring);
    }

    // Orbit path from the same Kepler model
    const pts = orbitPath(b.id, jd0).map(eclToThree);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x3d5a80, transparent: true, opacity: 0.55 })
    );
    scene.add(line);
    orbitLines.set(b.id, line);
  }

  // Moon: circular mean-motion orbit around Earth (approximate; disclosed in About)
  const moonMesh = new THREE.Mesh(
    new THREE.SphereGeometry(decorativeRadius(MOON_RADIUS_KM), 24, 16),
    new THREE.MeshStandardMaterial({ map: await loader.loadAsync(TEX.moon).catch(() => null), roughness: 1 })
  );
  moonMesh.name = "moon";
  scene.add(moonMesh);

  // Dwarf planets: same Kepler path as the planets (fixed-element form from
  // SBDB), uniform decorative size (no sourced radii), own orbit lines. Hidden
  // until toggled on, and hidden entirely in true-scale mode.
  const dwarfMeshes = new Map<string, THREE.Mesh>();
  const dwarfOrbitLines = new Map<string, THREE.Line>();
  for (const d of dwarfs) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(decorativeRadius(DWARF_DECOR_KM), 24, 16),
      new THREE.MeshStandardMaterial({ color: DWARF_COLOR[d.id] ?? 0xaaaaaa, roughness: 1 })
    );
    mesh.name = d.id;
    mesh.visible = false;
    scene.add(mesh);
    dwarfMeshes.set(d.id, mesh);

    const pts = orbitPathFor(d.el, jd0).map(eclToThree);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x6a5a80, transparent: true, opacity: 0.4 })
    );
    line.visible = false;
    scene.add(line);
    dwarfOrbitLines.set(d.id, line);
  }
  let dwarfsWanted = false;
  function applyDwarfVisibility() {
    const on = dwarfsWanted && !trueScale;
    for (const m of dwarfMeshes.values()) m.visible = on;
    for (const l of dwarfOrbitLines.values()) l.visible = on;
  }

  // Post-processing: bloom for the sun (desktop only; mobile keeps raw render)
  const isCoarse = window.matchMedia("(pointer: coarse)").matches;
  let composer: EffectComposer | null = null;
  if (!isCoarse) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.9, 0.6, 0.85));
  }

  let trueScale = false;
  function applyScale() {
    for (const [id, mesh] of planetMeshes) {
      const f = facts.find((x) => x.id === id)!;
      const r = trueScale ? f.meanRadiusKm / AU_KM : decorativeRadius(f.meanRadiusKm);
      mesh.geometry.dispose();
      mesh.geometry = new THREE.SphereGeometry(r, 40, 28);
    }
    const sr = trueScale ? SUN_RADIUS_KM / AU_KM : decorativeRadius(SUN_RADIUS_KM);
    sunMesh.geometry.dispose();
    sunMesh.geometry = new THREE.SphereGeometry(sr, 48, 32);
    // The Moon must be rebuilt too: keeping its decorative radius (~0.0013 AU)
    // while main.ts snaps the separation to the true 0.00257 AU would let it
    // engulf Earth. Mesh scales are reset to 1 by main.ts's clamp in both
    // directions (it early-returns on trueScale), so geometry is the only fix.
    const mr = trueScale ? MOON_RADIUS_KM / AU_KM : decorativeRadius(MOON_RADIUS_KM);
    moonMesh.geometry.dispose();
    moonMesh.geometry = new THREE.SphereGeometry(mr, 24, 16);
    // Dwarf planets have no sourced radii, so true scale cannot represent them:
    // hide rather than misrepresent (disclosed in About).
    applyDwarfVisibility();
  }

  const raycaster = new THREE.Raycaster();
  function pick(clientX: number, clientY: number): string | null {
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    const targets = [sunMesh, ...planetMeshes.values(), moonMesh,
      ...[...dwarfMeshes.values()].filter((m) => m.visible)];
    const hits = raycaster.intersectObjects(targets, false);
    return hits.length ? (hits[0].object.name || null) : null;
  }

  function labelPos(id: string): THREE.Vector3 | null {
    const m = id === "sun" ? sunMesh : id === "moon" ? moonMesh : planetMeshes.get(id) ?? dwarfMeshes.get(id);
    if (!m || !m.visible) return null;
    return m.position.clone();
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    composer?.setSize(w, h);
  }

  function render() {
    if (composer) composer.render();
    else renderer.render(scene, camera);
  }

  resize();
  window.addEventListener("resize", resize);

  return {
    renderer, scene, camera, controls,
    planetMeshes, sunMesh, moonMesh, dwarfMeshes, orbitLines, dwarfOrbitLines,
    setTrueScale(on) { trueScale = on; applyScale(); },
    setDwarfsVisible(on) { dwarfsWanted = on; applyDwarfVisibility(); },
    resize, render, pick, labelPos,
  };
}