/**
 * Phase 4+: Three.js 3D WRC Rally Stage, Sculpted Rally1 Car + Panoramic 3D Cockpit,
 * Live 3D Dash Pod, Equirectangular Sky Dome, 3-Tier Biome Trees, Braking Boards,
 * Discrete Event Co-Driver Pacenotes & Career-Unified Timing.
 * Coordinate contract matching chassis.js:
 *   yaw = 0 faces +Z, +X is LEFT, +Y is UP; Forward = (sin(yaw), 0, cos(yaw)), Left = (cos(yaw), 0, -sin(yaw)).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { STAGES, loadStageGhost, saveStageGhost } from './career.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const ROAD_HALF_W = 4.0;
const BARRIER_W = 8.0;
const CAMERAS = ['CHASE', 'COCKPIT', 'BONNET', 'BUMPER'];
const BEST_STORAGE_KEY = 'wrc_stage_best_v1';
const CAREER_STORAGE_KEY = 'wrc_heywood_career_v1';

// Deterministic PRNG for procedural textures so visuals stay crisp & repeatable
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function perturbGeometry(geo, amp = 0.14, freq = 2.4, seed = 1, strataAmp = 0) {
  const pos = geo.attributes.position;
  geo.computeVertexNormals();
  const norm = geo.attributes.normal;
  const avgN = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
    let acc = avgN.get(key);
    if (!acc) { acc = [0, 0, 0]; avgN.set(key, acc); }
    acc[0] += norm.getX(i);
    acc[1] += norm.getY(i);
    acc[2] += norm.getZ(i);
  }
  const s1 = seed * 1.37;
  const s2 = seed * 2.71;
  const s3 = seed * 4.13;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    const acc = avgN.get(key);
    const len = Math.hypot(acc[0], acc[1], acc[2]) || 1;
    const nx = acc[0] / len;
    const ny = acc[1] / len;
    const nz = acc[2] / len;
    const n1 = Math.sin(x * freq + s1) * Math.cos(y * freq * 1.13 + s2) * Math.sin(z * freq * 0.91 + s3);
    const n2 = Math.cos((x + z) * freq * 1.85 - s2) * Math.sin((y - x) * freq * 2.1 + s1) * 0.55;
    const n3 = Math.sin((y + z * 1.3) * freq * 3.4 + s3) * 0.25;
    const strata = strataAmp ? Math.sin(y * freq * 4.2 + x * 1.1 + s2) * strataAmp : 0;
    const d = (n1 + n2 + n3) * amp + strata;
    pos.setXYZ(i, x + nx * d, y + ny * d, z + nz * d);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function mergeGeometries(geos) {
  const clean = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (let i = 0; i < clean.length; i++) totalVerts += clean[i].attributes.position.count;
  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (let i = 0; i < clean.length; i++) {
    const g = clean[i];
    if (!g.attributes.normal) g.computeVertexNormals();
    posArr.set(g.attributes.position.array, offset * 3);
    normArr.set(g.attributes.normal.array, offset * 3);
    offset += g.attributes.position.count;
    if (g !== geos[i]) g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  return merged;
}

function hexToRgbCss(hex, mul = 1, alpha = 1) {
  const r = clamp(Math.round(((hex >> 16) & 255) * mul), 0, 255);
  const g = clamp(Math.round(((hex >> 8) & 255) * mul), 0, 255);
  const b = clamp(Math.round((hex & 255) * mul), 0, 255);
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
}

function makeSurfaceTexture(surface, maxAniso = 8) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const seed = surface === 'tarmac' ? 101
    : surface === 'wet_tarmac' ? 151
    : surface === 'snow' ? 202
    : surface === 'mud' ? 252
    : 303;
  const rng = mulberry32(seed);

  if (surface === 'tarmac') {
    g.fillStyle = '#252931';
    g.fillRect(0, 0, S, S);
    // Asphalt aggregate grain
    for (let i = 0; i < 14000; i++) {
      const v = 28 + rng() * 34;
      const sz = rng() > 0.85 ? 3 : 2;
      g.fillStyle = `rgb(${v | 0},${(v + 2) | 0},${(v + 5) | 0})`;
      g.fillRect(rng() * S, rng() * S, sz, sz);
    }
    // Rubbered-in wheel tracks
    g.fillStyle = 'rgba(14,16,20,0.28)';
    g.fillRect(118, 0, 62, S);
    g.fillRect(332, 0, 62, S);
    // Subtle tar repair seams
    g.fillStyle = 'rgba(16,18,24,0.42)';
    for (let y = 24; y < S; y += 128) g.fillRect(40 + rng() * 60, y, 160 + rng() * 140, 3);
    // Painted red-white rally curbs along outer shoulders
    for (let y = 0; y < S; y += 64) {
      g.fillStyle = (y / 64) % 2 === 0 ? '#dc2626' : '#f1f5f9';
      g.fillRect(0, y, 16, 64);
      g.fillRect(S - 16, y, 16, 64);
    }
    // Crisp white road edge lines & dashed yellow centerline
    g.fillStyle = 'rgba(248,250,252,0.52)';
    g.fillRect(22, 0, 8, S);
    g.fillRect(S - 30, 0, 8, S);
    g.fillStyle = 'rgba(250,204,21,0.58)';
    for (let y = 0; y < S; y += 64) g.fillRect(253, y, 6, 34);
  } else if (surface === 'wet_tarmac') {
    // Dark damp charcoal Japanese mountain touge asphalt
    g.fillStyle = '#191d24';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 14000; i++) {
      const v = 18 + rng() * 28;
      const sz = rng() > 0.84 ? 3 : 2;
      g.fillStyle = `rgb(${v | 0},${(v + 3) | 0},${(v + 8) | 0})`;
      g.fillRect(rng() * S, rng() * S, sz, sz);
    }
    // Darker damp wheel tracks & shiny water sheen patches
    g.fillStyle = 'rgba(8,11,16,0.42)';
    g.fillRect(114, 0, 68, S);
    g.fillRect(330, 0, 68, S);
    for (let i = 0; i < 28; i++) {
      const px = 44 + rng() * (S - 88);
      const py = rng() * S;
      const rx = 18 + rng() * 44;
      const ry = 28 + rng() * 64;
      const sheen = g.createRadialGradient(px, py, 2, px, py, Math.max(rx, ry));
      sheen.addColorStop(0.0, 'rgba(148,184,216,0.20)');
      sheen.addColorStop(0.55, 'rgba(92,124,158,0.12)');
      sheen.addColorStop(1.0, 'rgba(25,29,36,0)');
      g.save();
      g.translate(px, py);
      g.scale(rx / 50, ry / 50);
      g.fillStyle = sheen;
      g.beginPath();
      g.arc(0, 0, 50, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    // Subtle wet tar seams & damp moss outer curbs
    g.fillStyle = 'rgba(10,13,18,0.52)';
    for (let y = 32; y < S; y += 128) g.fillRect(36 + rng() * 55, y, 165 + rng() * 140, 3);
    g.fillStyle = 'rgba(38,62,42,0.55)';
    g.fillRect(0, 0, 16, S);
    g.fillRect(S - 16, 0, 16, S);
    // Crisp Japanese white road edge lines & dashed yellow center lines
    g.fillStyle = 'rgba(248,250,252,0.68)';
    g.fillRect(20, 0, 8, S);
    g.fillRect(S - 28, 0, 8, S);
    g.fillStyle = 'rgba(250,204,21,0.74)';
    for (let y = 0; y < S; y += 64) g.fillRect(253, y, 6, 38);
  } else if (surface === 'snow') {
    g.fillStyle = '#e0ecf7';
    g.fillRect(0, 0, S, S);
    // Fine sparkling snow crystals & drift shading
    for (let i = 0; i < 14000; i++) {
      const v = 200 + rng() * 54;
      const sz = rng() > 0.82 ? 3 : 2;
      g.fillStyle = `rgb(${(v * 0.93) | 0},${(v * 0.97) | 0},${Math.min(255, v | 0)})`;
      g.fillRect(rng() * S, rng() * S, sz, sz);
    }
    // Crisp snowbanks on edges
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.fillRect(0, 0, 36, S);
    g.fillRect(S - 36, 0, 36, S);
    g.fillStyle = 'rgba(148,178,208,0.45)';
    g.fillRect(34, 0, 8, S);
    g.fillRect(S - 42, 0, 8, S);
    // Packed icy rally ruts & studded tire grooves
    g.fillStyle = 'rgba(130,162,194,0.42)';
    g.fillRect(118, 0, 64, S);
    g.fillRect(330, 0, 64, S);
    g.fillStyle = 'rgba(98,132,168,0.34)';
    g.fillRect(132, 0, 18, S);
    g.fillRect(160, 0, 14, S);
    g.fillRect(338, 0, 14, S);
    g.fillRect(362, 0, 18, S);
    for (let i = 0; i < 120; i++) {
      g.fillStyle = 'rgba(85,118,154,0.22)';
      g.fillRect(122 + rng() * 56, rng() * S, 2, 16 + rng() * 24);
      g.fillRect(334 + rng() * 56, rng() * S, 2, 16 + rng() * 24);
    }
  } else if (surface === 'mud') {
    // Rich Kenyan red-orange laterite earth, dark wet mud ruts, puddles & savanna grass verges
    g.fillStyle = '#8a4526';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 15000; i++) {
      const r = 104 + rng() * 68;
      const gr = 48 + rng() * 38;
      const b = 24 + rng() * 22;
      const sz = rng() > 0.84 ? 3 : 2;
      g.fillStyle = `rgb(${r | 0},${gr | 0},${b | 0})`;
      g.fillRect(rng() * S, rng() * S, sz, sz);
    }
    // Deep dark wet mud wheel ruts
    g.fillStyle = 'rgba(64,28,14,0.44)';
    g.fillRect(114, 0, 68, S);
    g.fillRect(330, 0, 68, S);
    g.fillStyle = 'rgba(42,18,8,0.34)';
    g.fillRect(128, 0, 38, S);
    g.fillRect(346, 0, 38, S);
    // Muddy standing water puddles
    for (let i = 0; i < 24; i++) {
      const px = 80 + rng() * (S - 160);
      const py = rng() * S;
      const rx = 14 + rng() * 26;
      const ry = 22 + rng() * 44;
      const pg = g.createRadialGradient(px, py, 2, px, py, Math.max(rx, ry));
      pg.addColorStop(0.0, 'rgba(46,28,18,0.58)');
      pg.addColorStop(0.65, 'rgba(84,48,28,0.36)');
      pg.addColorStop(1.0, 'rgba(138,69,38,0)');
      g.save();
      g.translate(px, py);
      g.scale(rx / 36, ry / 36);
      g.fillStyle = pg;
      g.beginPath();
      g.arc(0, 0, 36, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    // Laterite pebbles & stones
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = rng() > 0.45 ? 'rgba(186,118,74,0.42)' : 'rgba(50,24,12,0.42)';
      const sz = 1.5 + rng() * 2.8;
      g.fillRect(24 + rng() * (S - 48), rng() * S, sz, sz);
    }
    // Dry/olive grassy savanna verges
    g.fillStyle = 'rgba(98,104,42,0.68)';
    g.fillRect(0, 0, 24, S);
    g.fillRect(S - 24, 0, 24, S);
    for (let i = 0; i < 650; i++) {
      g.fillStyle = rng() > 0.5 ? 'rgba(134,128,52,0.58)' : 'rgba(72,78,30,0.58)';
      g.fillRect(rng() * 28, rng() * S, 3, 4);
      g.fillRect(S - 28 + rng() * 28, rng() * S, 3, 4);
    }
  } else {
    g.fillStyle = '#92704e';
    g.fillRect(0, 0, S, S);
    // Earthy gravel grain + multi-size pebbles
    for (let i = 0; i < 14000; i++) {
      const v = 98 + rng() * 68;
      const sz = rng() > 0.86 ? 3 : 2;
      g.fillStyle = `rgb(${v | 0},${(v * 0.78) | 0},${(v * 0.54) | 0})`;
      g.fillRect(rng() * S, rng() * S, sz, sz);
    }
    for (let i = 0; i < 1800; i++) {
      const light = rng() > 0.5;
      g.fillStyle = light ? 'rgba(214,190,156,0.38)' : 'rgba(54,38,24,0.38)';
      const r = 1.5 + rng() * 2.8;
      g.fillRect(24 + rng() * (S - 48), rng() * S, r, r);
    }
    // Worn compacted gravel ruts
    g.fillStyle = 'rgba(66,46,28,0.28)';
    g.fillRect(120, 0, 60, S);
    g.fillRect(332, 0, 60, S);
    g.fillStyle = 'rgba(50,34,20,0.20)';
    g.fillRect(134, 0, 32, S);
    g.fillRect(346, 0, 32, S);
    // Grassy/mossy road verge strips
    g.fillStyle = 'rgba(72,88,44,0.58)';
    g.fillRect(0, 0, 22, S);
    g.fillRect(S - 22, 0, 22, S);
    for (let i = 0; i < 600; i++) {
      g.fillStyle = rng() > 0.5 ? 'rgba(86,108,52,0.55)' : 'rgba(56,70,34,0.55)';
      g.fillRect(rng() * 26, rng() * S, 3, 4);
      g.fillRect(S - 26 + rng() * 26, rng() * S, 3, 4);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(16, maxAniso);
  return tex;
}

function makeTerrainTexture(biome, surf, maxAniso = 8) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const seed = surf === 'snow' ? 701 : surf === 'tarmac' ? 702 : surf === 'wet_tarmac' ? 704 : surf === 'mud' ? 705 : 703;
  const rng = mulberry32(seed);

  // Rich organic detail texture multiplied with terrain vertex colors
  g.fillStyle = surf === 'snow' ? '#e8eef5' : '#dde3dc';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 5600; i++) {
    const shade = surf === 'snow' ? (210 + rng() * 45) : (164 + rng() * 86);
    const sz = rng() > 0.78 ? 3 : 2;
    const rMul = surf === 'mud' ? 1.08 : (surf === 'gravel' ? 1.02 : 0.98);
    const gMul = surf === 'wet_tarmac' ? 1.03 : 1.00;
    const bMul = surf === 'snow' ? 1.02 : (surf === 'mud' ? 0.86 : 0.94);
    g.fillStyle = `rgb(${Math.min(255, (shade * rMul) | 0)},${Math.min(255, (shade * gMul) | 0)},${Math.min(255, (shade * bMul) | 0)})`;
    g.fillRect(rng() * S, rng() * S, sz, sz);
  }
  // Organic patches (moss/grass/laterite/snow drifts)
  for (let i = 0; i < 280; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const rx = 4 + rng() * 14;
    const ry = 3 + rng() * 10;
    if (surf === 'snow') {
      g.fillStyle = rng() > 0.3 ? 'rgba(255,255,255,0.32)' : 'rgba(165,192,218,0.28)';
    } else if (surf === 'mud') {
      g.fillStyle = rng() > 0.45 ? 'rgba(166,118,62,0.28)' : 'rgba(118,74,42,0.26)';
    } else {
      g.fillStyle = rng() > 0.45 ? 'rgba(138,172,108,0.28)' : 'rgba(108,96,74,0.26)';
    }
    g.beginPath();
    g.ellipse(x, y, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // Fine grass/pine/fern speckles
  const speckCol = hexToRgbCss(biome?.treeColor ?? 0x2a4530, 1.35, 0.34);
  g.fillStyle = speckCol;
  for (let i = 0; i < 900; i++) {
    g.fillRect(rng() * S, rng() * S, 2, 3);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(16, maxAniso);
  return tex;
}

function makeSkyTexture(biome) {
  const W = 1024, H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const rng = mulberry32(907);

  const skyTopCol = new THREE.Color(biome?.skyTop ?? 0x25548a);
  const skyMidCol = new THREE.Color(biome?.skyMid ?? 0x8eb6d9);
  const skyHorCol = new THREE.Color(biome?.skyHor ?? 0xc8d7e4);
  const fogCol = new THREE.Color(biome?.fog ?? skyHorCol.getHex());

  // Enrich zenith & mid-sky saturation for crisp atmospheric contrast
  const zenithHex = skyTopCol.clone().multiplyScalar(0.68).getHex();
  const upperHex = skyTopCol.clone().lerp(skyMidCol, 0.22).getHex();
  const midHex = skyMidCol.getHex();
  const warmHorizonHex = skyHorCol.clone().lerp(new THREE.Color(0xf6c992), 0.24).getHex();
  const hazeHex = fogCol.clone().lerp(new THREE.Color(0x9fb4c8), 0.12).getHex();

  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, hexToRgbCss(zenithHex));
  grad.addColorStop(0.20, hexToRgbCss(upperHex));
  grad.addColorStop(0.38, hexToRgbCss(midHex));
  grad.addColorStop(0.495, hexToRgbCss(warmHorizonHex));
  grad.addColorStop(0.54, hexToRgbCss(hazeHex));
  grad.addColorStop(0.70, hexToRgbCss(hazeHex, 0.78));
  grad.addColorStop(1.0, hexToRgbCss(hazeHex, 0.46));
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);

  // Warm golden-orange low sun glow band along horizon + directional sun disc (+65, +52, +40)
  const sunX = Math.round(W * 0.412);
  const sunY = Math.round(H * 0.365);
  const horGlow = g.createRadialGradient(sunX, H * 0.48, 18, sunX, H * 0.48, 420);
  horGlow.addColorStop(0.0, 'rgba(255,196,115,0.52)');
  horGlow.addColorStop(0.35, 'rgba(255,172,96,0.24)');
  horGlow.addColorStop(0.72, 'rgba(255,160,95,0.08)');
  horGlow.addColorStop(1.0, 'rgba(255,160,95,0)');
  g.fillStyle = horGlow;
  g.fillRect(0, 0, W, H);

  const sunGlow = g.createRadialGradient(sunX, sunY, 6, sunX, sunY, 220);
  sunGlow.addColorStop(0.0, 'rgba(255,253,240,0.98)');
  sunGlow.addColorStop(0.08, 'rgba(255,234,185,0.84)');
  sunGlow.addColorStop(0.26, 'rgba(255,194,118,0.38)');
  sunGlow.addColorStop(1.0, 'rgba(255,180,105,0)');
  g.fillStyle = sunGlow;
  g.fillRect(0, 0, W, H);

  g.fillStyle = 'rgba(255,254,244,0.98)';
  g.beginPath();
  g.arc(sunX, sunY, 13, 0, Math.PI * 2);
  g.fill();

  // Layered sunlit equirectangular clouds (wrapped horizontally for seamless dome)
  for (let i = 0; i < 46; i++) {
    const cx = rng() * W;
    const cy = 96 + rng() * 126;
    const puffs = 3 + Math.floor(rng() * 5);
    for (let p = 0; p < puffs; p++) {
      const px = cx + (p - puffs * 0.5) * (20 + rng() * 26);
      const py = cy + (rng() - 0.5) * 12;
      const rw = 42 + rng() * 68;
      const rh = 11 + rng() * 18;
      for (const wrapOff of [-W, 0, W]) {
        const dx = px + wrapOff;
        if (dx + rw < 0 || dx - rw > W) continue;
        // Soft cool shadow underside
        const sg = g.createRadialGradient(dx, py + rh * 0.25, 3, dx, py + rh * 0.2, rw * 0.96);
        sg.addColorStop(0.0, 'rgba(130,152,182,0.26)');
        sg.addColorStop(0.65, 'rgba(145,165,192,0.12)');
        sg.addColorStop(1.0, 'rgba(145,165,192,0)');
        g.save();
        g.translate(dx, py + rh * 0.25);
        g.scale(1, rh / rw);
        g.fillStyle = sg;
        g.beginPath();
        g.arc(0, 0, rw, 0, Math.PI * 2);
        g.fill();
        g.restore();

        // Warm sunlit cloud crest
        const cg = g.createRadialGradient(dx, py - rh * 0.22, 4, dx, py, rw);
        cg.addColorStop(0.0, 'rgba(255,246,228,0.52)');
        cg.addColorStop(0.55, 'rgba(244,242,238,0.24)');
        cg.addColorStop(1.0, 'rgba(232,238,246,0)');
        g.save();
        g.translate(dx, py);
        g.scale(1, rh / rw);
        g.fillStyle = cg;
        g.beginPath();
        g.arc(0, 0, rw, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeParticleTexture() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S * 0.5, S * 0.5, 2, S * 0.5, S * 0.5, S * 0.5);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRainStreakTexture() {
  const W = 32, H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, 'rgba(215,232,255,0.0)');
  grad.addColorStop(0.25, 'rgba(225,240,255,0.55)');
  grad.addColorStop(0.55, 'rgba(240,248,255,0.92)');
  grad.addColorStop(1.0, 'rgba(215,232,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(W * 0.42, 2, W * 0.16, H - 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSponsorTexture(brand, bg = '#0f172a', fg = '#f8fafc', accent = '#ff5a1f') {
  const W = 256, H = 96;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  g.fillStyle = accent;
  g.fillRect(0, 0, 14, H);
  g.fillRect(W - 14, 0, 14, H);
  g.fillRect(0, H - 7, W, 7);
  g.strokeStyle = 'rgba(255,255,255,0.24)';
  g.lineWidth = 2;
  g.strokeRect(2, 2, W - 4, H - 4);
  g.fillStyle = fg;
  g.font = brand.length > 10 ? 'bold 26px monospace' : 'bold 34px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(brand, W * 0.5, H * 0.48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFinishBannerTexture() {
  const W = 256, H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const sq = 16;
  for (let y = 0; y < H; y += sq) {
    for (let x = 0; x < W; x += sq) {
      g.fillStyle = ((x / sq + y / sq) % 2 === 0) ? '#f8fafc' : '#0f172a';
      g.fillRect(x, y, sq, sq);
    }
  }
  g.fillStyle = 'rgba(15,23,42,0.88)';
  g.fillRect(54, 12, 148, 40);
  g.strokeStyle = '#facc15';
  g.lineWidth = 2;
  g.strokeRect(55, 13, 146, 38);
  g.fillStyle = '#f8fafc';
  g.font = 'bold 26px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('FINISH', W * 0.5, H * 0.52);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBrakeBoardTexture(label) {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, S, S);
  g.fillStyle = '#dc2626';
  g.fillRect(0, 0, S, 18);
  g.fillRect(0, S - 18, S, 18);
  g.strokeStyle = '#0f172a';
  g.lineWidth = 4;
  g.strokeRect(2, 2, S - 4, S - 4);
  g.fillStyle = '#0f172a';
  g.font = 'bold 54px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, S * 0.5, S * 0.54);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeKmBoardTexture(km) {
  const W = 128, H = 96;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#0f2966';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#facc15';
  g.fillRect(0, 0, W, 12);
  g.fillRect(0, H - 10, W, 10);
  g.strokeStyle = '#f8fafc';
  g.lineWidth = 4;
  g.strokeRect(2, 2, W - 4, H - 4);
  g.fillStyle = '#ffffff';
  g.font = 'bold 34px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(`${km} KM`, W * 0.5, H * 0.54);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 14, 64, 64, 62);
  grad.addColorStop(0, 'rgba(6, 9, 14, 0.85)');
  grad.addColorStop(0.55, 'rgba(6, 9, 14, 0.45)');
  grad.addColorStop(1, 'rgba(6, 9, 14, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRallyTapeTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, 64, 16);
  g.fillStyle = '#dc2626';
  g.fillRect(0, 0, 32, 16);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRedFenceTexture() {
  const W = 128, H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  // Top and bottom red WRC safety mesh tension bands
  g.fillStyle = 'rgba(220, 38, 38, 0.92)';
  g.fillRect(0, 0, W, 6);
  g.fillRect(0, H - 6, W, 6);
  // Criss-cross diamond mesh strands
  g.strokeStyle = 'rgba(239, 68, 68, 0.86)';
  g.lineWidth = 2.4;
  const step = 16;
  for (let x = -H; x < W + H; x += step) {
    g.beginPath();
    g.moveTo(x, 4);
    g.lineTo(x + H, H - 4);
    g.stroke();
    g.beginPath();
    g.moveTo(x + H, 4);
    g.lineTo(x, H - 4);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStartArchTexture() {
  const W = 512, H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, W, 0);
  bg.addColorStop(0.0, '#0f2966');
  bg.addColorStop(0.5, '#1d4ed8');
  bg.addColorStop(1.0, '#0f2966');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // Crisp angled white sponsor blocks
  g.fillStyle = '#f8fafc';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(106, 0);
  g.lineTo(84, H);
  g.lineTo(0, H);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(W, 0);
  g.lineTo(W - 106, 0);
  g.lineTo(W - 84, H);
  g.lineTo(W, H);
  g.closePath();
  g.fill();

  // WRC cyan & yellow racing slashes
  g.fillStyle = '#00d4ff';
  g.fillRect(0, 0, W, 8);
  g.fillStyle = '#facc15';
  g.fillRect(0, H - 8, W, 8);

  // Side badges
  g.fillStyle = '#0f172a';
  g.font = 'bold 24px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('RALLY1', 46, H * 0.52);
  g.fillText('FIA', W - 46, H * 0.52);

  // Centerpiece WRC // HEYWOOD branding
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.font = 'bold 42px monospace';
  g.fillText('WRC // HEYWOOD', W * 0.5 + 2, H * 0.52 + 2);
  g.fillStyle = '#ffffff';
  g.fillText('WRC // HEYWOOD', W * 0.5, H * 0.52);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTargetBoardTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#0f172a';
  g.fillRect(0, 0, S, S);
  g.fillStyle = '#dc2626';
  g.fillRect(0, 0, S * 0.5, S * 0.5);
  g.fillRect(S * 0.5, S * 0.5, S * 0.5, S * 0.5);
  g.strokeStyle = '#f8fafc';
  g.lineWidth = 6;
  g.strokeRect(3, 3, S - 6, S - 6);
  g.fillStyle = '#dc2626';
  g.fillRect(S * 0.34, S * 0.34, S * 0.32, S * 0.32);
  g.strokeStyle = '#f8fafc';
  g.lineWidth = 3;
  g.strokeRect(S * 0.34, S * 0.34, S * 0.32, S * 0.32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCarbonTexture() {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#12161e';
  g.fillRect(0, 0, S, S);
  const cell = 8;
  for (let y = 0; y < S; y += cell) {
    for (let x = 0; x < S; x += cell) {
      const alt = ((x / cell + y / cell) & 1) === 0;
      g.fillStyle = alt ? '#232a38' : '#161b24';
      g.fillRect(x, y, cell - 1, cell - 1);
      g.fillStyle = alt ? 'rgba(148,163,184,0.14)' : 'rgba(255,255,255,0.04)';
      g.fillRect(x, y, cell * 0.5, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePlateTexture() {
  const W = 256, H = 96;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#1d4ed8';
  g.fillRect(0, 0, 34, H);
  g.fillStyle = '#ef4444';
  g.fillRect(0, 0, W, 10);
  g.strokeStyle = '#0f172a';
  g.lineWidth = 4;
  g.strokeRect(2, 2, W - 4, H - 4);
  g.fillStyle = '#facc15';
  g.font = 'bold 14px monospace';
  g.textAlign = 'center';
  g.fillText('WRC', 17, 56);
  g.fillStyle = '#0f172a';
  g.font = 'bold 28px monospace';
  g.textBaseline = 'middle';
  g.fillText('WRC HEYWOOD', W * 0.56, H * 0.56);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class World3D {
  constructor(containerEl, chassis, audio, hudCallbacks = {}, stageDef = STAGES[0], bestRecord = null) {
    this.container = containerEl;
    this.chassis = chassis;
    this.audio = audio;
    this.hud = hudCallbacks;
    this.stageDef = stageDef || STAGES[0];

    this.running = false;
    this._rafId = 0;
    this._lastTime = 0;
    this._stationIdx = 0;
    this.stageTime = 0;
    this.startedRun = false;
    this.finished = false;
    this.countdown = 3.0;
    this.topSpeedKmh = 0;
    this._finishReported = false;
    this._lastCountdownSpoken = null;
    this._goSpoken = false;

    this.cameraIdx = 0;
    this.menuMode = false;
    this._menuOrbitAngle = 0;
    this._camRoll = 0;
    this._steerSmooth = 0;
    this._brakeSmooth = 0;
    this._camThump = 0;
    this._vibPhase = 0;
    this._dashTimer = 0;
    this._keys = new Set();
    this._braking = false;
    this.gamepadConnected = false;
    this._gpState = { connected: false, throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    this._gpPrevButtons = { up: false, down: false, als: false };

    this.rivals = [];
    this._rivalsSummary = [];
    this._rivalsGroup = null;
    this._stageTextures = [];
    this._envRT = null;
    this.mountainRing = null;
    this._mountainBaseY = -12;

    // Spatial hash grids (20 m station grid + 12 m obstacle hitbox grid)
    this._stationGrid = new Map();
    this._hitboxGrid = new Map();
    this._hitboxes = [];
    this._hitboxStamp = new Int32Array(0);
    this._hitboxStampId = 0;
    this._crashCooldown = 0;

    // Player PB Ghost Car ("Spöke") state
    this._ghostGroup = null;
    this._ghostMat = null;
    this._hasGhost = false;
    this._ghostData = null;
    this._ghostRec = [];
    this._ghostRecTimer = 0;
    this._ghostCursor = 0;
    this._ghostStationHint = 0;
    this._ghostDeltaSec = null;
    this._ghostSaved = false;
    this._ghostPos = { x: 0, y: 0, z: 0, yaw: 0, distM: 0 };

    this.voiceEnabled = true;
    this.pacenoteTiming = 'normal';
    this._lastSpeakMs = -2000;
    this._speechQueue = [];
    this._currentUtt = null;
    this._spokenEventIds = new Set();
    this._events = [];

    this._nextSectorKm = 2;
    this._sectorPopup = null;
    this.headlightsOn = false;
    this._headlightL = null;
    this._headlightR = null;
    this._headLensMat = null;
    this._sunOffset = new THREE.Vector3(65, 52, 40);
    this._cockpitGShift = 0;
    this._weatherMode = 'clear';
    this._weatherClock = 0;

    this.split1Time = null;
    this.split2Time = null;
    this.splitDelta = null;
    this.bestTime = null;
    this.bestSplits = [null, null];
    if (bestRecord) {
      this.setBestRecord(bestRecord);
    } else {
      const best = this._loadBest();
      this.bestTime = best.bestTime;
      this.bestSplits = best.bestSplits;
    }

    this._minimapCanvas = null;
    this._minimapCtx = null;

    // Pre-allocated smoke flare arrays (animated on rocky stages, zero per-frame allocs)
    this._flarePoints = null;
    this._flareEmber = null;
    this._flareCount = 48;
    this._flarePos = new Float32Array(this._flareCount * 3);
    this._flareVel = new Float32Array(this._flareCount * 3);
    this._flareLife = new Float32Array(this._flareCount);
    this._flareOrigin = { x: 0, y: 0, z: 0 };
    this._flarePhase = 0;

    // Pre-allocated scratch vectors & result structs (zero per-frame allocations)
    this._camPos = new THREE.Vector3(0, 3, -7);
    this._camLook = new THREE.Vector3(0, 1, 10);
    this._tmpCamPos = new THREE.Vector3();
    this._tmpCamLook = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._camUpTilted = new THREE.Vector3(0, 1, 0);
    this._cockpitEye = new THREE.Vector3();
    this._cockpitTarget = new THREE.Vector3();
    this._cockpitUp = new THREE.Vector3(0, 1, 0);
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._groundOut = {
      height: 0, lat: 0, offRoad: false, wheelOffRoad: [false, false, false, false],
      station: null, surface: 'gravel', slopeForward: 0, slopeRight: 0,
    };
    this._pacenoteOut = { text: 'RAK 100', arrow: 'straight', severity: 'green', distM: 100, nextText: '', nextArrow: '' };
    this._stepInput = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutchPedal: 0 };
    this._frameOut = {
      tel: null, pacenote: this._pacenoteOut, stageTime: 0, progress: 0, distM: 0, totalDistM: 0,
      cameraName: 'CHASE', offRoad: false, finished: false, countdown: 3,
      split1: null, split2: null, splitDelta: null, bestTime: null,
      medalPaceDelta: null, sectorPopup: null, throttleIn: 0, brakeIn: 0, steerIn: 0,
      gamepadConnected: false, voiceEnabled: true,
      position: 1, totalRacers: 1, rivalsSummary: this._rivalsSummary,
      hasGhost: false, ghostDeltaSec: null, ghostBestTime: null, ghostSaved: false,
    };

    this._initRenderer();
    this.chassis.setSurface(this.stageDef.surface || 'gravel');
    this._buildStage();
    this._buildCar();
    this._buildGhostCar();
    this._buildEffects();
    this._bindEvents();
    this.resetStage();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.container.prepend(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9cb3c9);
    this.scene.fog = new THREE.FogExp2(0x9cb3c9, 0.00072);
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.12, 5200);

    this.hemiLight = new THREE.HemisphereLight(0xffe9d0, 0x263222, 0.92);
    this.scene.add(this.hemiLight);
    this.sun = new THREE.DirectionalLight(0xffe8c8, 2.45);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    Object.assign(this.sun.shadow.camera, { near: 5, far: 260, left: -75, right: 75, top: 75, bottom: -75 });
    this.scene.add(this.sun, this.sun.target);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy?.() || 8;
    this._maxAniso = maxAniso;
    this._texGravel = makeSurfaceTexture('gravel', maxAniso);
    this._texTarmac = makeSurfaceTexture('tarmac', maxAniso);
    this._texWetTarmac = makeSurfaceTexture('wet_tarmac', maxAniso);
    this._texSnow = makeSurfaceTexture('snow', maxAniso);
    this._texMud = makeSurfaceTexture('mud', maxAniso);
    this._texTape = makeRallyTapeTexture();
    this._texRedFence = makeRedFenceTexture();
    this._texStartArch = makeStartArchTexture();
    this._texTargetBoard = makeTargetBoardTexture();
    this._texCarbon = makeCarbonTexture();
    this._texPlate = makePlateTexture();
    this._texFinish = makeFinishBannerTexture();
    this._texBoard100 = makeBrakeBoardTexture('100');
    this._texBoard50 = makeBrakeBoardTexture('50');
    this._texParticle = makeParticleTexture();
    this._texRainStreak = makeRainStreakTexture();

    this.composer = null;
    this._bloomPass = null;
    try {
      const cw = this.container.clientWidth || 960;
      const ch = this.container.clientHeight || 540;
      this.composer = new EffectComposer(this.renderer);
      this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.composer.setSize(cw, ch);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this._bloomPass = new UnrealBloomPass(new THREE.Vector2(cw, ch), 0.26, 0.42, 0.92);
      this.composer.addPass(this._bloomPass);
      this.composer.addPass(new OutputPass());
    } catch {
      this.composer = null;
      this._bloomPass = null;
    }

    this.stageGroup = new THREE.Group();
    this.scene.add(this.stageGroup);
    this._rivalsGroup = new THREE.Group();
    this.scene.add(this._rivalsGroup);
    this.resize();
  }

  _renderFrame() {
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  _rebuildEnvMap(biome) {
    if (!this.renderer || !this._skyTex) return;
    let pmrem = null;
    try {
      pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader?.();
      const envScene = new THREE.Scene();
      const envSkyGeo = new THREE.SphereGeometry(40, 24, 14);
      const envSkyMat = new THREE.MeshBasicMaterial({ map: this._skyTex, side: THREE.BackSide });
      envScene.add(new THREE.Mesh(envSkyGeo, envSkyMat));

      const terrRGB = biome?.terrainRGB || [0.24, 0.36, 0.19];
      const groundCol = new THREE.Color(terrRGB[0] * 0.65, terrRGB[1] * 0.65, terrRGB[2] * 0.65);
      const envGroundGeo = new THREE.CircleGeometry(38, 24);
      envGroundGeo.rotateX(-Math.PI * 0.5);
      const envGroundMat = new THREE.MeshBasicMaterial({ color: groundCol });
      const envGround = new THREE.Mesh(envGroundGeo, envGroundMat);
      envGround.position.y = -2;
      envScene.add(envGround);

      const envSunGeo = new THREE.SphereGeometry(2.6, 12, 10);
      const envSunMat = new THREE.MeshBasicMaterial({ color: 0xfff3d6 });
      const envSun = new THREE.Mesh(envSunGeo, envSunMat);
      envSun.position.set(22, 17, 13);
      envScene.add(envSun);

      const nextRT = pmrem.fromScene(envScene, 0.04);
      this._envRT?.dispose();
      this._envRT = nextRT;
      this.scene.environment = nextRT.texture;

      envSkyGeo.dispose();
      envSkyMat.dispose();
      envGroundGeo.dispose();
      envGroundMat.dispose();
      envSunGeo.dispose();
      envSunMat.dispose();
    } catch {
      // Safe fallback in environments without full WebGL render target support
    } finally {
      pmrem?.dispose();
    }
  }

  _surfaceTex(name) {
    if (name === 'tarmac') return this._texTarmac;
    if (name === 'wet_tarmac') return this._texWetTarmac;
    if (name === 'snow') return this._texSnow;
    if (name === 'mud') return this._texMud;
    return this._texGravel;
  }

  _surfaceRoughness(name) {
    if (name === 'wet_tarmac') return 0.34;
    if (name === 'tarmac') return 0.78;
    if (name === 'snow') return 0.60;
    if (name === 'mud') return 0.72;
    return 0.94;
  }

  _surfaceMetalness(name) {
    if (name === 'wet_tarmac') return 0.14;
    if (name === 'mud') return 0.04;
    return 0.02;
  }

  _addHitbox(x, z, r, stiffness, kind) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(r) || r <= 0) return;
    const idx = this._hitboxes.length;
    this._hitboxes.push({ x, z, r, stiffness, kind });
    const cellSize = 12;
    const minCx = Math.floor((x - r) / cellSize);
    const maxCx = Math.floor((x + r) / cellSize);
    const minCz = Math.floor((z - r) / cellSize);
    const maxCz = Math.floor((z + r) / cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        let cell = this._hitboxGrid.get(key);
        if (!cell) {
          cell = [];
          this._hitboxGrid.set(key, cell);
        }
        cell.push(idx);
      }
    }
  }

  _clearStageGroup() {
    this._stationGrid.clear();
    this._hitboxGrid.clear();
    this._hitboxes.length = 0;
    this._hitboxStampId = 0;
    if (!this.stageGroup) return;
    this.stageGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          for (let i = 0; i < obj.material.length; i++) obj.material[i].dispose();
        } else {
          obj.material.dispose();
        }
      }
    });
    this.stageGroup.clear();
    this._flarePoints = null;
    this._flareEmber = null;
    this.mountainRing = null;
    this._terrainTex?.dispose();
    this._terrainTex = null;
    this._skyTex?.dispose();
    this._skyTex = null;
    if (this._stageTextures?.length) {
      for (let i = 0; i < this._stageTextures.length; i++) this._stageTextures[i]?.dispose();
      this._stageTextures.length = 0;
    }
    this._envRT?.dispose();
    this._envRT = null;
    this.scene.environment = null;
  }

  _buildEvents(N) {
    const rawTurns = [];
    let i = 5;
    const endLimit = this._finishIdx - 2;
    const turnThresh = 0.0068;
    while (i <= endLimit) {
      const c = this.stations[i].curvature;
      if (Math.abs(c) > turnThresh) {
        const dir = c >= 0 ? 1 : -1; // +1 = left, -1 = right
        const startIdx = i;
        while (i + 1 <= endLimit) {
          const nc = this.stations[i + 1].curvature;
          if (Math.abs(nc) > turnThresh && (nc >= 0 ? 1 : -1) === dir) i++;
          else break;
        }
        rawTurns.push({ startIdx, endIdx: i, dir });
      }
      i++;
    }

    // Merge tiny gaps (< 14 stations at N=960) of identical turn direction
    const mergedTurns = [];
    for (let k = 0; k < rawTurns.length; k++) {
      const seg = rawTurns[k];
      const prev = mergedTurns[mergedTurns.length - 1];
      if (prev && prev.dir === seg.dir && seg.startIdx - prev.endIdx < 14) {
        prev.endIdx = seg.endIdx;
      } else {
        mergedTurns.push({ ...seg });
      }
    }

    const events = [];
    for (let k = 0; k < mergedTurns.length; k++) {
      const seg = mergedTurns[k];
      let peakAbs = 0;
      let apexIdx = seg.startIdx;
      let maxDrop = 0;
      let firstPeak = 0;
      let secondPeak = 0;
      const midIdx = Math.floor((seg.startIdx + seg.endIdx) * 0.5);

      const scanLo = Math.max(4, seg.startIdx - 3);
      const scanHi = Math.min(endLimit, seg.endIdx + 3);
      for (let s = scanLo; s <= scanHi; s++) {
        const drop = this.stations[Math.max(0, s - 5)].slope - this.stations[s].slope;
        if (drop > maxDrop) maxDrop = drop;
      }
      for (let s = seg.startIdx; s <= seg.endIdx; s++) {
        const absC = Math.abs(this.stations[s].curvature);
        if (absC > peakAbs) { peakAbs = absC; apexIdx = s; }
        if (s <= midIdx) { if (absC > firstPeak) firstPeak = absC; }
        else if (absC > secondPeak) secondPeak = absC;
      }
      if (peakAbs <= turnThresh) continue;
      if (seg.endIdx - seg.startIdx < 2 && peakAbs < 0.0105) continue;

      const isL = seg.dir > 0;
      const dirLabel = isL ? 'VÄNSTER' : 'HÖGER';
      const dirSpoken = isL ? 'Vänster' : 'Höger';
      const isCrest = maxDrop > 0.060;
      let grade = 5;
      let severity = 'green';
      let arrow = isL ? 'left' : 'right';
      let isHairpin = false;
      let tightens = false;

      if (peakAbs > 0.028) {
        grade = 2;
        severity = 'red';
        arrow = isL ? 'hairpin-left' : 'hairpin-right';
        isHairpin = true;
      } else if (peakAbs > 0.017) {
        grade = 3;
        severity = 'amber';
        tightens = secondPeak > firstPeak * 1.12;
      } else if (peakAbs > 0.0105) {
        grade = 4;
        severity = 'amber';
        tightens = secondPeak > firstPeak * 1.18;
      }

      const suffix = isHairpin
        ? ' HÅRNÅL'
        : (isCrest ? ' ÖVER KRÖN' : (tightens ? ' NYPER' : ''));
      const spokenSuffix = isHairpin
        ? ' hårnål'
        : (isCrest ? ' över krön' : (tightens ? ' nyper' : ''));

      events.push({
        id: '',
        startIdx: seg.startIdx,
        apexIdx,
        endIdx: seg.endIdx,
        startDist: this.stations[seg.startIdx].dist,
        apexDist: this.stations[apexIdx].dist,
        endDist: this.stations[seg.endIdx].dist,
        distM: Math.round(this.stations[seg.startIdx].dist),
        dir: seg.dir,
        grade,
        isCrest,
        isHairpin,
        tightens,
        isSCurve: false,
        text: `${dirLabel} ${grade}${suffix}`,
        spokenText: `${dirSpoken} ${grade}${spokenSuffix}`,
        arrow,
        severity,
      });
    }

    // Standalone sharp crests outside corners
    let cIdx = 8;
    while (cIdx <= endLimit) {
      const drop = this.stations[Math.max(0, cIdx - 5)].slope - this.stations[cIdx].slope;
      if (drop > 0.060) {
        const startIdx = cIdx;
        while (cIdx + 1 <= endLimit && (this.stations[Math.max(0, cIdx - 4)].slope - this.stations[cIdx + 1].slope) > 0.050) {
          cIdx++;
        }
        const endIdx = cIdx;
        const apexIdx = Math.round((startIdx + endIdx) * 0.5);
        const insideCorner = events.some((ev) => apexIdx >= ev.startIdx - 8 && apexIdx <= ev.endIdx + 8);
        if (!insideCorner) {
          events.push({
            id: '',
            startIdx,
            apexIdx,
            endIdx,
            startDist: this.stations[startIdx].dist,
            apexDist: this.stations[apexIdx].dist,
            endDist: this.stations[endIdx].dist,
            distM: Math.round(this.stations[startIdx].dist),
            dir: 0,
            grade: 4,
            isCrest: true,
            isHairpin: false,
            tightens: false,
            isSCurve: false,
            text: 'KRÖN HOPP',
            spokenText: 'Krön hopp',
            arrow: 'crest',
            severity: 'amber',
          });
        }
      }
      cIdx++;
    }

    events.sort((a, b) => a.startIdx - b.startIdx);
    // Tag closely linked opposite-direction S-curves / chicanes
    for (let k = 0; k < events.length - 1; k++) {
      const ev = events[k];
      const nextEv = events[k + 1];
      if (ev.dir !== 0 && nextEv.dir === -ev.dir && (nextEv.startDist - ev.endDist) <= 45) {
        ev.isSCurve = true;
        nextEv.isSCurve = true;
        if (!ev.isHairpin && !ev.isCrest && !ev.tightens) {
          ev.text = `${ev.text} S-KURVA`;
        }
      }
    }
    for (let k = 0; k < events.length; k++) events[k].id = `ev_${k}`;

    const finishSt = this.stations[this._finishIdx];
    events.push({
      id: 'finish',
      startIdx: this._finishIdx,
      apexIdx: this._finishIdx,
      endIdx: N,
      startDist: finishSt.dist,
      apexDist: finishSt.dist,
      endDist: this.totalDistM,
      distM: Math.round(finishSt.dist),
      dir: 0,
      grade: 0,
      isCrest: false,
      isHairpin: false,
      tightens: false,
      text: 'MÅLGÅNG!',
      spokenText: 'Målgång!',
      arrow: 'finish',
      severity: 'green',
    });

    this._events = events;
  }

  _buildStage() {
    const def = this.stageDef || STAGES[0];
    const biome = def.biome || STAGES[0].biome;
    const surf = def.surface || this.chassis.surfaceName || 'gravel';
    const rawWps = def.waypoints || STAGES[0].waypoints;
    const waypoints = rawWps.map((p) => (p instanceof THREE.Vector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2])));

    // Update sky/fog colors & biome time-of-day lighting
    const lit = biome.lighting || {};
    const rawFogCol = new THREE.Color(biome.fog ?? biome.skyHor ?? 0x9cb3c9);
    const horWarm = new THREE.Color(biome.skyHor ?? 0xc8d7e4).lerp(new THREE.Color(0xd8c3a5), 0.10);
    const fogColor = rawFogCol.clone().lerp(horWarm, 0.25);
    this.scene.background.copy(fogColor);
    this.scene.fog.color.copy(fogColor);
    this.scene.fog.density = lit.fogDensity ?? 0.00072;

    if (this.sun) {
      this.sun.color.setHex(lit.sunColor ?? 0xffe8c8);
      this.sun.intensity = lit.sunIntensity ?? 2.45;
    }
    if (Array.isArray(lit.sunPos) && lit.sunPos.length >= 3) {
      this._sunOffset.set(lit.sunPos[0], lit.sunPos[1], lit.sunPos[2]);
    } else {
      this._sunOffset.set(65, 52, 40);
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(lit.hemiSky ?? 0xffe9d0);
      this.hemiLight.groundColor.setHex(lit.hemiGround ?? 0x263222);
    }
    this.setHeadlights(Boolean(lit.headlightsOn));
    this._weatherMode = biome.weather || 'clear';
    this._configureWeather(this._weatherMode);

    // Equirectangular sky dome (2800 m radius) with vibrant gradient, sunlit clouds & low sun glow
    this._skyTex = makeSkyTexture(biome);
    const skyGeo = new THREE.SphereGeometry(2800, 40, 24);
    this.skyDome = new THREE.Mesh(
      skyGeo,
      new THREE.MeshBasicMaterial({ map: this._skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -10;
    this.stageGroup.add(this.skyDome);
    this._rebuildEnvMap(biome);

    const curve = new THREE.CatmullRomCurve3(waypoints, false, 'catmullrom', 0.45);
    this.totalDistM = curve.getLength();
    const N = Math.max(960, Math.min(3000, Math.round(this.totalDistM / 4.4)));
    const baseHalfW = def.roadHalfW ?? ROAD_HALF_W;
    this.stations = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const pos = curve.getPointAt(u);
      const tang = curve.getTangentAt(u);
      const hLen = Math.hypot(tang.x, tang.z) || 1;
      const tx = tang.x / hLen;
      const tz = tang.z / hLen;
      this.stations.push({
        idx: i, u, dist: u * this.totalDistM, pos, tx, tz, lx: tz, lz: -tx,
        height: pos.y, slope: Math.atan2(tang.y, hLen), curvature: 0, camber: 0,
        halfW: baseHalfW, barrierW: baseHalfW + 4.0,
      });
    }
    for (let i = 1; i < N; i++) {
      const a = this.stations[i - 1];
      const b = this.stations[i + 1];
      const curv = Math.atan2(b.tx * a.tz - b.tz * a.tx, b.tx * a.tx + b.tz * a.tz) / Math.max(1, b.dist - a.dist);
      this.stations[i].curvature = curv;
      this.stations[i].camber = clamp(curv * 1.8, -0.07, 0.07);
    }

    // Dynamic per-station road half-width (smoothed 5-station box blur) and runoff barrier width
    const rawExtraW = new Float32Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const absC = Math.abs(this.stations[i].curvature);
      rawExtraW[i] = clamp((absC - 0.011) * 48, 0, 1.35);
    }
    for (let i = 0; i <= N; i++) {
      let sum = 0;
      for (let k = -2; k <= 2; k++) sum += rawExtraW[clamp(i + k, 0, N)];
      const smoothedExtraW = sum / 5;
      const st = this.stations[i];
      st.halfW = baseHalfW + smoothedExtraW;
      st.barrierW = st.halfW + 4.0 + clamp((Math.abs(st.curvature) - 0.010) * 65, 0, 2.4);
    }

    // Build 2D Station Spatial Hash Grid (20 m cells) for O(1) clearance & ground queries
    const ST_CELL = 20;
    this._stationGrid.clear();
    for (let i = 0; i <= N; i++) {
      const p = this.stations[i].pos;
      const key = `${Math.floor(p.x / ST_CELL)},${Math.floor(p.z / ST_CELL)}`;
      let bucket = this._stationGrid.get(key);
      if (!bucket) {
        bucket = [];
        this._stationGrid.set(key, bucket);
      }
      bucket.push(i);
    }

    // Pre-sample 2D minimap bounds, polyline & split indices
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const step = Math.max(4, Math.round(N / 260));
    const mapPts = [];
    for (let i = 0; i <= N; i++) {
      const p = this.stations[i].pos;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      if (i % step === 0 || i === N) mapPts.push(p.x, p.z, i);
    }
    this._mapBounds = { minX, maxX, minZ, maxZ, spanX: maxX - minX || 1, spanZ: maxZ - minZ || 1 };
    this._minimapPts = new Float32Array(mapPts);
    this._split1Idx = Math.round(N * 0.33);
    this._split2Idx = Math.round(N * 0.66);
    this._finishIdx = N - 10;

    this._buildEvents(N);

    // Stage Scenery Zones: 3 Village/Town Zones (~65 stations ≈ 290 m) + 2 River/Gorge Bridge Zones (~18 stations ≈ 80 m)
    const villageHalf = 32;
    const bridgeHalf = 9;
    const villageCenters = [Math.round(N * 0.20), Math.round(N * 0.54), Math.round(N * 0.81)];
    const bridgeCenters = [Math.round(N * 0.37), Math.round(N * 0.69)];
    const getZoneKind = (stationIdx) => {
      for (let b = 0; b < bridgeCenters.length; b++) {
        if (Math.abs(stationIdx - bridgeCenters[b]) <= bridgeHalf) return 'bridge';
      }
      for (let v = 0; v < villageCenters.length; v++) {
        if (Math.abs(stationIdx - villageCenters[v]) <= villageHalf) return 'village';
      }
      return 'forest';
    };
    const getBridgeDip = (stationIdx) => {
      if (stationIdx < 0) return 0;
      let maxDip = 0;
      for (let b = 0; b < bridgeCenters.length; b++) {
        const ad = Math.abs(stationIdx - bridgeCenters[b]);
        if (ad <= bridgeHalf) return 1;
        if (ad < bridgeHalf + 7) {
          const t = 1 - (ad - bridgeHalf) / 7;
          const smooth = t * t * (3 - 2 * t);
          if (smooth > maxDip) maxDip = smooth;
        }
      }
      return maxDip;
    };
    const getVillageFlat = (stationIdx) => {
      if (stationIdx < 0) return 0;
      let maxF = 0;
      for (let v = 0; v < villageCenters.length; v++) {
        const ad = Math.abs(stationIdx - villageCenters[v]);
        if (ad <= villageHalf) return 1;
        if (ad < villageHalf + 8) {
          const t = 1 - (ad - villageHalf) / 8;
          const smooth = t * t * (3 - 2 * t);
          if (smooth > maxF) maxF = smooth;
        }
      }
      return maxF;
    };

    const terrRGB = biome.terrainRGB || [0.24, 0.36, 0.19];
    const roadPos = [], roadUv = [], roadIdx = [], terrPos = [], terrCol = [], terrUv = [], terrIdx = [];
    const skRel = [-54, -24, -9.0, -2.6, 0.1, -0.1, 2.6, 9.0, 24, 54];
    const terrainProfileOffset = (d, stationIdx = -1) => {
      const forestH = d <= 0 ? -0.05
        : d <= 2.6 ? lerp(-0.05, 0.26, d / 2.6)
        : d <= 9.0 ? lerp(0.26, 1.95, (d - 2.6) / 6.4)
        : d <= 24.0 ? lerp(1.95, 5.5, (d - 9.0) / 15.0)
        : lerp(5.5, 11.6, clamp((d - 24.0) / 30.0, 0, 1));
      if (stationIdx < 0) return forestH;
      const vFlat = getVillageFlat(stationIdx);
      const bDip = getBridgeDip(stationIdx);
      let hOff = forestH;
      if (vFlat > 0) {
        const villageH = d <= 0 ? -0.05
          : d <= 2.6 ? lerp(-0.05, 0.04, d / 2.6)
          : d <= 16.0 ? lerp(0.04, 0.34, (d - 2.6) / 13.4)
          : d <= 24.0 ? lerp(0.34, 1.9, (d - 16.0) / 8.0)
          : lerp(1.9, 7.2, clamp((d - 24.0) / 30.0, 0, 1));
        hOff = lerp(hOff, villageH, vFlat);
      }
      if (bDip > 0) {
        const gorgeH = d <= 0 ? -0.48
          : d <= 2.6 ? lerp(-0.48, -4.9, d / 2.6)
          : d <= 9.0 ? lerp(-4.9, -7.8, (d - 2.6) / 6.4)
          : d <= 24.0 ? lerp(-7.8, -8.2, (d - 9.0) / 15.0)
          : lerp(-8.2, -3.5, clamp((d - 24.0) / 30.0, 0, 1));
        hOff = lerp(hOff, gorgeH, bDip);
      }
      return hOff;
    };
    const embankmentY = (baseH, absLat, halfW = baseHalfW, stationIdx = -1) => {
      return baseH + terrainProfileOffset(absLat - halfW, stationIdx);
    };
    for (let i = 0; i <= N; i++) {
      const st = this.stations[i];
      const hw = st.halfW;
      const rx = -st.lx, rz = -st.lz;
      const bankH = hw * st.camber;
      const vFlat = getVillageFlat(i);
      const bDip = getBridgeDip(i);
      const hillScale = (1 - vFlat) * (1 - bDip);
      roadPos.push(
        st.pos.x + st.lx * hw, st.height + 0.03 - bankH, st.pos.z + st.lz * hw,
        st.pos.x + rx * hw, st.height + 0.03 + bankH, st.pos.z + rz * hw
      );
      roadUv.push(0, st.dist / 12.0, 1, st.dist / 12.0);
      for (let j = 0; j < skRel.length; j++) {
        const off = j < 5 ? (-hw + skRel[j]) : (hw + skRel[j]);
        const absOff = Math.abs(off);
        const dOut = Math.max(0, absOff - hw);
        const hill = dOut > 5.5
          ? (Math.sin(i * 0.14 + j * 1.7) * 2.4 + Math.cos(i * 0.062 - j * 1.1) * (dOut > 16 ? 4.2 : 1.55) + Math.sin(i * 0.31 + j * 2.3) * (dOut > 12 ? 0.95 : 0.32)) * hillScale
          : 0;
        const bankTerr = dOut < 6.0
          ? clamp(off, -hw, hw) * st.camber * (1 - dOut / 6.0) * (1 - bDip)
          : 0;
        const sideAsym = (j === 0 ? -0.2 : j === 9 ? 0.2 : 0) * (1 - bDip);
        terrPos.push(st.pos.x + rx * off, st.height + terrainProfileOffset(dOut, i) + sideAsym + hill + bankTerr, st.pos.z + rz * off);
        terrUv.push(off * 0.14, st.dist * 0.14);

        // Vertex-color depth shading: ditch AO, tree-line shadow, sunlit outer ridge highlights, mottled organic patches
        const mottle = Math.sin(i * 0.27 + j * 2.1) * 0.06 + Math.cos(i * 0.11 - j * 1.4) * 0.05;
        let ao = 1.0;
        if (dOut >= 1.8 && dOut <= 11.0) ao = 0.78 + (j % 2) * 0.07; // darkened AO near ditches & tree-line
        else if (dOut > 11.0) ao = 0.84 + clamp((hill + 2.0) * 0.045, -0.08, 0.24);
        if (bDip > 0.2) ao = lerp(ao, 0.62, bDip * 0.7);
        const sunWarm = (dOut > 16 && hill > 0.6) ? clamp((hill - 0.6) * 0.045, 0, 0.18) : 0;
        const shadeR = ao + mottle + sunWarm * 1.15;
        const shadeG = ao + mottle * 0.9 + sunWarm * 1.05;
        const shadeB = ao + mottle * 0.7 - sunWarm * 0.25;
        terrCol.push(clamp(terrRGB[0] * shadeR, 0, 1), clamp(terrRGB[1] * shadeG, 0, 1), clamp(terrRGB[2] * shadeB, 0, 1));
      }
      if (i < N) {
        const r = i * 2, S = skRel.length, t = i * S;
        roadIdx.push(r, r + 1, r + 2, r + 1, r + 3, r + 2);
        for (let j = 0; j < S - 1; j++) terrIdx.push(t + j, t + j + 1, t + S + j, t + j + 1, t + S + j + 1, t + S + j);
      }
    }

    this.roadMat = new THREE.MeshStandardMaterial({
      map: this._surfaceTex(surf),
      roughness: this._surfaceRoughness(surf),
      metalness: this._surfaceMetalness(surf),
      envMapIntensity: surf === 'wet_tarmac' ? 1.45 : (surf === 'mud' ? 0.65 : 0.85),
    });
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();
    const roadMesh = new THREE.Mesh(roadGeo, this.roadMat);
    roadMesh.receiveShadow = true;
    this.stageGroup.add(roadMesh);

    this._terrainTex = makeTerrainTexture(biome, surf, this._maxAniso);
    const terrGeo = new THREE.BufferGeometry();
    terrGeo.setAttribute('position', new THREE.Float32BufferAttribute(terrPos, 3));
    terrGeo.setAttribute('color', new THREE.Float32BufferAttribute(terrCol, 3));
    terrGeo.setAttribute('uv', new THREE.Float32BufferAttribute(terrUv, 2));
    terrGeo.setIndex(terrIdx);
    terrGeo.computeVertexNormals();
    const terrMesh = new THREE.Mesh(
      terrGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, map: this._terrainTex, roughness: 0.96 })
    );
    terrMesh.receiveShadow = true;
    this.stageGroup.add(terrMesh);

    const dummy = new THREE.Object3D();
    const leanQuat = new THREE.Quaternion();
    const spinQuat = new THREE.Quaternion();
    const leanAxis = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);
    const instCol = new THREE.Color();
    const baseTreeCol = new THREE.Color(biome.treeColor ?? 0x1e3c28);
    const snowCapCol = new THREE.Color(0xdce8f2);
    const treeStyle = biome.treeStyle || 'nordic';
    const isWinter = treeStyle === 'winter' || def.id === 'sweden' || surf === 'snow';
    const isFinland = def.id === 'finland';
    const isMonte = def.id === 'montecarlo';
    const isAcropolis = def.id === 'acropolis';
    const isSavanna = treeStyle === 'savanna';
    const isCypress = treeStyle === 'cypress';
    const isRainforest = treeStyle === 'rainforest';
    const isMedOrCanyon = treeStyle === 'mediterranean' || treeStyle === 'canyon';
    const isRocky = isAcropolis || isMonte || def.id === 'argentina' || def.id === 'japan';
    const useArmcoGuardrail = surf === 'tarmac' || surf === 'wet_tarmac' || isAcropolis || def.id === 'argentina';
    const treeRng = mulberry32(411);

    // O(1) spatial hash road clearance check (checks 3x3 cells of 20 m, with 5x5 fallback for deep forest)
    const isClearOfRoad = (px, pz, margin, fallbackSt = null) => {
      const cx = Math.floor(px / ST_CELL);
      const cz = Math.floor(pz / ST_CELL);
      let bestDist2 = Infinity;
      let bestSt = null;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = this._stationGrid.get(`${cx + dx},${cz + dz}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const os = this.stations[bucket[b]];
            const minR = os.halfW + margin;
            const d2 = (px - os.pos.x) ** 2 + (pz - os.pos.z) ** 2;
            if (d2 < minR * minR) return null;
            if (d2 < bestDist2) { bestDist2 = d2; bestSt = os; }
          }
        }
      }
      if (!bestSt) {
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) continue;
            const bucket = this._stationGrid.get(`${cx + dx},${cz + dz}`);
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const os = this.stations[bucket[b]];
              const minR = os.halfW + margin;
              const d2 = (px - os.pos.x) ** 2 + (pz - os.pos.z) ** 2;
              if (d2 < minR * minR) return null;
              if (d2 < bestDist2) { bestDist2 = d2; bestSt = os; }
            }
          }
        }
      }
      if (bestSt) return { st: bestSt, latDist: Math.sqrt(bestDist2) };
      if (fallbackSt) {
        const d2 = (px - fallbackSt.pos.x) ** 2 + (pz - fallbackSt.pos.z) ** 2;
        return { st: fallbackSt, latDist: Math.sqrt(d2) };
      }
      return null;
    };

    // 3,000 Primary Layered Forest Trees:
    //   0..1499    = Inner Verge Forest Tunnel (st.halfW + 1.55 m to +4.4 m, leaning slightly inward!)
    //   1500..2999 = Mid & Deep Forest Groves (st.halfW + 4.4 m to +42 m)
    const makeConiferTier = (rad, height, yCenter, radSeg, hSeg, lobes, seed) => {
      const geo = new THREE.ConeGeometry(rad, height, radSeg, hSeg);
      geo.translate(0, height * 0.5, 0);
      const pos = geo.attributes.position;
      for (let vi = 0; vi < pos.count; vi++) {
        const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
        const hNorm = clamp(y / height, 0, 1);
        const ang = Math.atan2(z, x);
        const flare = 1 + (1 - hNorm) * 0.18 * Math.sin(ang * lobes + hNorm * 3.2);
        const droop = (1 - hNorm) * -0.22 * (0.5 + 0.5 * Math.cos(ang * lobes + seed));
        pos.setXYZ(vi, x * flare, y + droop, z * flare);
      }
      geo.translate(0, yCenter - height * 0.5, 0);
      return perturbGeometry(geo, rad * 0.10, 2.3, seed);
    };

    const tunnelTreeN = 1500;
    const midTreeN = 1500;
    const treeN = tunnelTreeN + midTreeN;
    let tGeo, cBotGeo, cMidGeo, cTopGeo;
    if (isSavanna) {
      // Kenyan flat-topped umbrella acacia silhouettes
      const trMain = new THREE.CylinderGeometry(0.11, 0.28, 4.2, 7, 3);
      trMain.translate(0, 2.1, 0);
      const trFork = new THREE.CylinderGeometry(0.06, 0.12, 2.2, 6, 2);
      trFork.rotateZ(0.45);
      trFork.translate(-0.55, 4.2, 0.15);
      tGeo = perturbGeometry(mergeGeometries([trMain, trFork]), 0.04, 1.8, 12);
      trMain.dispose();
      trFork.dispose();

      cBotGeo = perturbGeometry(new THREE.IcosahedronGeometry(2.6, 1), 0.22, 1.5, 21);
      cBotGeo.scale(1.35, 0.26, 1.35);
      cBotGeo.translate(0, 5.15, 0);

      cMidGeo = perturbGeometry(new THREE.IcosahedronGeometry(2.1, 1), 0.18, 1.7, 22);
      cMidGeo.scale(1.25, 0.22, 1.25);
      cMidGeo.translate(0.55, 5.55, -0.35);

      cTopGeo = perturbGeometry(new THREE.IcosahedronGeometry(1.65, 1), 0.15, 1.9, 23);
      cTopGeo.scale(1.22, 0.20, 1.22);
      cTopGeo.translate(-0.45, 5.85, 0.32);
    } else if (isCypress) {
      // Tall slender Japanese mountain cedars & cypresses
      tGeo = new THREE.CylinderGeometry(0.12, 0.28, 4.2, 7, 3);
      tGeo.translate(0, 2.1, 0);
      perturbGeometry(tGeo, 0.04, 1.8, 11);
      cBotGeo = makeConiferTier(1.38, 5.4, 5.0, 10, 4, 5, 21);
      cMidGeo = makeConiferTier(1.06, 5.0, 8.1, 10, 4, 5, 22);
      cTopGeo = makeConiferTier(0.68, 4.2, 11.0, 9, 3, 4, 23);
    } else {
      const rMul = isRainforest ? 1.18 : 1.0;
      tGeo = new THREE.CylinderGeometry(0.13, 0.30, 3.3, 7, 3);
      tGeo.translate(0, 1.65, 0);
      perturbGeometry(tGeo, 0.045, 1.9, 11);
      cBotGeo = makeConiferTier(2.42 * rMul, 4.1, 3.9, 10, 4, 6, 21);
      cMidGeo = makeConiferTier(1.86 * rMul, 3.7, 6.1, 10, 4, 5, 22);
      cTopGeo = makeConiferTier(1.20 * rMul, 3.3, 8.3, 9, 3, 5, 23);
    }

    const trunks = new THREE.InstancedMesh(
      tGeo,
      new THREE.MeshStandardMaterial({ color: biome.trunkColor ?? 0x4a3525, roughness: 0.95 }),
      treeN
    );
    const tierBot = new THREE.InstancedMesh(cBotGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), treeN);
    const tierMid = new THREE.InstancedMesh(cMidGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.90 }), treeN);
    const tierTop = new THREE.InstancedMesh(cTopGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 }), treeN);
    trunks.castShadow = trunks.receiveShadow = true;
    tierBot.castShadow = tierBot.receiveShadow = true;
    tierMid.castShadow = tierMid.receiveShadow = true;
    tierTop.castShadow = tierTop.receiveShadow = true;

    const coniferAltA = isSavanna
      ? new THREE.Color(0x6e6a26)
      : isRainforest
        ? new THREE.Color(0x286b32)
        : isCypress
          ? new THREE.Color(0x1f4930)
          : new THREE.Color(0x3a5228);
    const coniferAltB = isSavanna
      ? new THREE.Color(0x3f4a1c)
      : isRainforest
        ? new THREE.Color(0x0f341b)
        : isCypress
          ? new THREE.Color(0x0f271a)
          : new THREE.Color(0x132b1c);

    for (let i = 0; i < treeN; i++) {
      const isTunnel = i < tunnelTreeN;
      const localIdx = isTunnel ? i : (i - tunnelTreeN);
      const localCount = isTunnel ? tunnelTreeN : midTreeN;
      const st = this.stations[Math.floor((localIdx / localCount) * (N - 6)) + 3];
      const side = i % 2 ? 1 : -1;
      const latDistOff = isTunnel
        ? (1.55 + Math.pow(treeRng(), 1.15) * 2.85)
        : (4.4 + Math.pow(treeRng(), 1.25) * 37.6);
      const lat = side * (st.halfW + latDistOff);
      const tx = st.pos.x - st.lx * lat;
      const tz = st.pos.z - st.lz * lat;
      const clear = isClearOfRoad(tx, tz, isTunnel ? 1.45 : 2.2, st);
      const zKind = clear ? getZoneKind(clear.st.idx) : 'forest';
      const srcZone = getZoneKind(st.idx);
      const zoneBlocked = !clear
        || ((zKind === 'bridge' || srcZone === 'bridge') && clear.latDist < clear.st.halfW + 26.0)
        || ((zKind === 'village' || srcZone === 'village') && clear.latDist < clear.st.halfW + 14.5);
      if (zoneBlocked) {
        dummy.scale.set(0, 0, 0);
      } else {
        const s = (isTunnel ? 0.78 : 0.74) + treeRng() * (isTunnel ? 0.62 : 0.86);
        const baseTreeY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) - 0.38;
        dummy.position.set(tx, baseTreeY, tz);
        spinQuat.setFromAxisAngle(upVec, treeRng() * Math.PI * 2);
        if (isTunnel) {
          // Lean slightly inward toward road centerline so overhanging canopies frame a tight rally tunnel
          const inX = clear.st.pos.x - tx;
          const inZ = clear.st.pos.z - tz;
          const inLen = Math.hypot(inX, inZ) || 1;
          leanAxis.set(-inZ / inLen, 0, inX / inLen);
          leanQuat.setFromAxisAngle(leanAxis, -(0.045 + treeRng() * 0.065));
          dummy.quaternion.copy(leanQuat).multiply(spinQuat);
        } else {
          dummy.rotation.set((treeRng() - 0.5) * 0.06, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.06);
        }
        dummy.scale.set(s, s * (0.88 + treeRng() * 0.42), s);
        if (clear.latDist <= clear.st.halfW + 7.5) {
          this._addHitbox(tx, tz, 0.44 * s, 0.88, 'tree');
        }
      }
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      tierBot.setMatrixAt(i, dummy.matrix);
      tierMid.setMatrixAt(i, dummy.matrix);
      tierTop.setMatrixAt(i, dummy.matrix);

      const shade = 0.72 + treeRng() * 0.46;
      const tint = treeRng();
      instCol.copy(baseTreeCol).lerp(tint > 0.52 ? coniferAltA : coniferAltB, 0.28 * Math.abs(tint - 0.5) * 2).multiplyScalar(shade);
      tierBot.setColorAt(i, instCol);
      instCol.multiplyScalar(1.09);
      tierMid.setColorAt(i, instCol);
      if (isWinter) {
        instCol.copy(snowCapCol).multiplyScalar(0.92 + treeRng() * 0.10);
      } else {
        instCol.multiplyScalar(1.08);
      }
      tierTop.setColorAt(i, instCol);
    }
    trunks.instanceMatrix.needsUpdate = true;
    tierBot.instanceMatrix.needsUpdate = true;
    tierMid.instanceMatrix.needsUpdate = true;
    tierTop.instanceMatrix.needsUpdate = true;
    tierBot.instanceColor.needsUpdate = true;
    tierMid.instanceColor.needsUpdate = true;
    tierTop.instanceColor.needsUpdate = true;
    this.stageGroup.add(trunks, tierBot, tierMid, tierTop);

    // 800 Broadleaf / Species Trees (birch, olive, savanna acacia, rainforest emerald, Japanese maple)
    const broadN = 800;
    const btMain = new THREE.CylinderGeometry(0.11, 0.26, 3.5, 7, 3);
    btMain.translate(0, 1.75, 0);
    const btFork = new THREE.CylinderGeometry(0.06, 0.12, 1.9, 6, 2);
    btFork.rotateZ(0.46);
    btFork.translate(-0.42, 3.3, 0.12);
    const broadTrunkGeo = perturbGeometry(mergeGeometries([btMain, btFork]), 0.04, 2.0, 31);
    btMain.dispose();
    btFork.dispose();

    const bl1 = perturbGeometry(new THREE.IcosahedronGeometry(1.70, 1), 0.24, 1.85, 41);
    bl1.translate(0, 4.75, 0);
    const bl2 = perturbGeometry(new THREE.IcosahedronGeometry(1.32, 1), 0.20, 2.05, 42);
    bl2.translate(-0.88, 4.15, 0.52);
    const bl3 = perturbGeometry(new THREE.IcosahedronGeometry(1.26, 1), 0.20, 2.15, 43);
    bl3.translate(0.84, 4.25, -0.46);
    const broadCanopyGeo = mergeGeometries([bl1, bl2, bl3]);
    if (isSavanna) {
      broadCanopyGeo.scale(1.32, 0.42, 1.32);
      broadCanopyGeo.translate(0, 2.8, 0);
    }
    bl1.dispose();
    bl2.dispose();
    bl3.dispose();

    const broadTrunkColor = (isFinland || isWinter) ? 0xd6d3cd : (biome.trunkColor ?? 0x4f3a28);
    const broadTrunks = new THREE.InstancedMesh(
      broadTrunkGeo,
      new THREE.MeshStandardMaterial({ color: broadTrunkColor, roughness: 0.92 }),
      broadN
    );
    const broadCanopies = new THREE.InstancedMesh(
      broadCanopyGeo,
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.90 }),
      broadN
    );
    broadTrunks.castShadow = broadTrunks.receiveShadow = true;
    broadCanopies.castShadow = broadCanopies.receiveShadow = true;

    const broadPalette = isFinland
      ? [new THREE.Color(0x6b8e23), new THREE.Color(0x88a832), new THREE.Color(0x4d7c2c)]
      : isWinter
        ? [new THREE.Color(0xc8d8e4), new THREE.Color(0x9fb8c9), new THREE.Color(0x788e88)]
        : isSavanna
          ? [new THREE.Color(0x6c752b), new THREE.Color(0x8b7e34), new THREE.Color(0x4e5b24)]
          : isCypress
            ? [new THREE.Color(0x285432), new THREE.Color(0x4f6c2e), new THREE.Color(0x9a4a24)]
            : isRainforest
              ? [new THREE.Color(0x1b5c2c), new THREE.Color(0x2d7a3a), new THREE.Color(0x144522)]
              : isMedOrCanyon
                ? [new THREE.Color(0x6b7b44), new THREE.Color(0x818f58), new THREE.Color(0x556436)]
                : [new THREE.Color(0x3d5c2a), new THREE.Color(0x5b6e2c), new THREE.Color(0x7a6a2e)];

    for (let i = 0; i < broadN; i++) {
      const st = this.stations[Math.floor((i / broadN) * (N - 8)) + 4];
      const lat = (i % 2 ? -1 : 1) * (st.halfW + 3.0 + Math.pow(treeRng(), 1.25) * 37);
      const bx = st.pos.x - st.lx * lat;
      const bz = st.pos.z - st.lz * lat;
      const clear = isClearOfRoad(bx, bz, 2.2, st);
      const zKind = clear ? getZoneKind(clear.st.idx) : 'forest';
      const srcZone = getZoneKind(st.idx);
      const zoneBlocked = !clear
        || ((zKind === 'bridge' || srcZone === 'bridge') && clear.latDist < clear.st.halfW + 26.0)
        || ((zKind === 'village' || srcZone === 'village') && clear.latDist < clear.st.halfW + 14.5);
      if (zoneBlocked) {
        dummy.scale.set(0, 0, 0);
      } else {
        const s = (isWinter ? 0.65 : 0.78) + treeRng() * 0.72;
        const baseY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) - 0.30;
        dummy.position.set(bx, baseY, bz);
        dummy.rotation.set((treeRng() - 0.5) * 0.08, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.08);
        dummy.scale.set(s, s * (0.9 + treeRng() * 0.35), s);
        if (clear.latDist <= clear.st.halfW + 7.5) {
          this._addHitbox(bx, bz, 0.44 * s, 0.88, 'tree');
        }
      }
      dummy.updateMatrix();
      broadTrunks.setMatrixAt(i, dummy.matrix);
      broadCanopies.setMatrixAt(i, dummy.matrix);
      const basePal = broadPalette[i % broadPalette.length];
      instCol.copy(basePal).multiplyScalar(0.78 + treeRng() * 0.40);
      broadCanopies.setColorAt(i, instCol);
    }
    broadTrunks.instanceMatrix.needsUpdate = true;
    broadCanopies.instanceMatrix.needsUpdate = true;
    if (broadCanopies.instanceColor) broadCanopies.instanceColor.needsUpdate = true;
    this.stageGroup.add(broadTrunks, broadCanopies);

    // 1,600 Dense Multi-Lobe Bushes & Rainforest Ferns along st.halfW + 0.55 m to +6.2 m
    const bushN = 1600;
    const bu1 = perturbGeometry(new THREE.IcosahedronGeometry(0.56, 1), 0.11, 3.1, 51);
    bu1.translate(0, 0.25, 0);
    const bu2 = perturbGeometry(new THREE.IcosahedronGeometry(0.42, 1), 0.09, 3.4, 52);
    bu2.translate(0.36, 0.15, 0.24);
    const bu3 = perturbGeometry(new THREE.IcosahedronGeometry(0.40, 1), 0.09, 3.6, 53);
    bu3.translate(-0.32, 0.16, -0.22);
    const bushGeo = mergeGeometries([bu1, bu2, bu3]);
    bu1.dispose();
    bu2.dispose();
    bu3.dispose();

    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 });
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, bushN);
    bushes.castShadow = true;
    bushes.receiveShadow = true;
    const bushPalette = isWinter
      ? [new THREE.Color(0xcbd9e6), new THREE.Color(0x9fb6ca), new THREE.Color(0x526b60)]
      : isSavanna
        ? [new THREE.Color(0x7c7432), new THREE.Color(0x96813a), new THREE.Color(0x535e28)]
        : isRainforest
          ? [new THREE.Color(0x1f6b32), new THREE.Color(0x348a3e), new THREE.Color(0x154c24)]
          : [
              new THREE.Color(biome.treeColor ?? 0x264b2e).lerp(new THREE.Color(0x557538), 0.35),
              new THREE.Color(0x4f682f),
              new THREE.Color(0x746b2b),
            ];
    for (let i = 0; i < bushN; i++) {
      const st = this.stations[Math.floor((i / bushN) * (N - 8)) + 4];
      const lat = (i % 2 ? 1 : -1) * (st.halfW + 0.55 + treeRng() * 5.65);
      const bx = st.pos.x - st.lx * lat;
      const bz = st.pos.z - st.lz * lat;
      const clear = isClearOfRoad(bx, bz, 0.45, st);
      const zKind = clear ? getZoneKind(clear.st.idx) : 'forest';
      if (!clear || zKind === 'bridge' || (zKind === 'village' && clear.latDist > clear.st.halfW + 1.8)) {
        dummy.scale.set(0, 0, 0);
      } else {
        const fernSpread = isRainforest ? 1.24 : 1.0;
        const sx = (0.62 + treeRng() * 0.85) * fernSpread;
        const sy = (0.45 + treeRng() * 0.55) * (isRainforest ? 0.82 : 1.0);
        const sz = (0.62 + treeRng() * 0.85) * fernSpread;
        const bankY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
        dummy.position.set(bx, bankY + sy * 0.06, bz);
        dummy.rotation.set(treeRng() * 0.25, treeRng() * Math.PI * 2, treeRng() * 0.25);
        dummy.scale.set(sx, sy, sz);
      }
      dummy.updateMatrix();
      bushes.setMatrixAt(i, dummy.matrix);
      instCol.copy(bushPalette[i % bushPalette.length]).multiplyScalar(0.76 + treeRng() * 0.44);
      bushes.setColorAt(i, instCol);
    }
    bushes.instanceMatrix.needsUpdate = true;
    if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
    this.stageGroup.add(bushes);

    // 450 Wildflowers / Savanna Grass / Fern Tufts along st.halfW + 0.55 m to +5.2 m
    {
      const tuftN = 450;
      const spikesPerCluster = 3;
      const tuftGeo = perturbGeometry(new THREE.IcosahedronGeometry(0.24, 1), 0.05, 4.0, 58);
      const spikeGeo = new THREE.ConeGeometry(0.068, 0.54, 6, 2);
      spikeGeo.translate(0, 0.32, 0);
      const tuftColor = isSavanna ? 0x6f6828 : (isWinter ? 0x456058 : 0x2f5a2e);
      const tufts = new THREE.InstancedMesh(
        tuftGeo,
        new THREE.MeshStandardMaterial({ color: tuftColor, roughness: 0.92 }),
        tuftN
      );
      const spikes = new THREE.InstancedMesh(
        spikeGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
        tuftN * spikesPerCluster
      );
      const flowerCols = (isFinland || isWinter)
        ? [new THREE.Color(0x6366f1), new THREE.Color(0x7c3aed), new THREE.Color(0x8b5cf6)]
        : isSavanna
          ? [new THREE.Color(0xc29b42), new THREE.Color(0xd4b254), new THREE.Color(0x9a7b32)]
          : isRainforest
            ? [new THREE.Color(0x389c46), new THREE.Color(0x56b850), new THREE.Color(0x287c38)]
            : [new THREE.Color(0xeab308), new THREE.Color(0xf8fafc), new THREE.Color(0xa3b838)];
      for (let i = 0; i < tuftN; i++) {
        const st = this.stations[Math.floor((i / tuftN) * (N - 10)) + 5];
        const lat = (i % 2 ? 1 : -1) * (st.halfW + 0.55 + treeRng() * 4.65);
        const fx = st.pos.x - st.lx * lat;
        const fz = st.pos.z - st.lz * lat;
        const clear = isClearOfRoad(fx, fz, 0.45, st);
        const zKind = clear ? getZoneKind(clear.st.idx) : 'forest';
        if (!clear || zKind === 'bridge' || (zKind === 'village' && clear.latDist > clear.st.halfW + 1.8)) {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          tufts.setMatrixAt(i, dummy.matrix);
          for (let s = 0; s < spikesPerCluster; s++) {
            spikes.setMatrixAt(i * spikesPerCluster + s, dummy.matrix);
          }
        } else {
          const fy = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
          const ts = 0.8 + treeRng() * 0.65;
          dummy.position.set(fx, fy + 0.06, fz);
          dummy.rotation.set(0, treeRng() * Math.PI * 2, 0);
          dummy.scale.set(ts, ts * 0.65, ts);
          dummy.updateMatrix();
          tufts.setMatrixAt(i, dummy.matrix);

          for (let s = 0; s < spikesPerCluster; s++) {
            const ang = (s / spikesPerCluster) * Math.PI * 2 + treeRng() * 0.7;
            const rad = 0.08 + treeRng() * 0.14;
            const ss = 0.85 + treeRng() * 0.55;
            dummy.position.set(fx + Math.cos(ang) * rad, fy + 0.05, fz + Math.sin(ang) * rad);
            dummy.rotation.set((treeRng() - 0.5) * 0.22, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.22);
            dummy.scale.set(ss, ss * (0.9 + treeRng() * 0.45), ss);
            dummy.updateMatrix();
            const idxS = i * spikesPerCluster + s;
            spikes.setMatrixAt(idxS, dummy.matrix);
            instCol.copy(flowerCols[(i + s) % flowerCols.length]).multiplyScalar(0.86 + treeRng() * 0.26);
            spikes.setColorAt(idxS, instCol);
          }
        }
      }
      tufts.instanceMatrix.needsUpdate = true;
      spikes.instanceMatrix.needsUpdate = true;
      if (spikes.instanceColor) spikes.instanceColor.needsUpdate = true;
      this.stageGroup.add(tufts, spikes);
    }

    // 750-950 Craggy Roadside Boulders & Outcrops hugging embankments (st.halfW + 0.85 m to +14 m)
    const rockN = isRocky ? 950 : 750;
    const rockGeo = perturbGeometry(new THREE.IcosahedronGeometry(1.0, 2), 0.18, 2.35, 61, 0.085);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.05 });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockN);
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    const baseRockCol = new THREE.Color(biome.rockColor ?? 0x6b7280);
    const warmStone = baseRockCol.clone().lerp(new THREE.Color(0x9a8468), 0.32);
    const coolStone = baseRockCol.clone().lerp(new THREE.Color(0x4f5d6b), 0.32);
    const rockCol = new THREE.Color();
    for (let i = 0; i < rockN; i++) {
      const st = this.stations[Math.floor((i / rockN) * (N - 8)) + 4];
      const lat = (i % 2 ? 1 : -1) * (st.halfW + 0.85 + Math.pow(treeRng(), 1.1) * 13.15);
      const bx = st.pos.x - st.lx * lat;
      const bz = st.pos.z - st.lz * lat;
      const clear = isClearOfRoad(bx, bz, 0.78, st);
      const zKind = clear ? getZoneKind(clear.st.idx) : 'forest';
      const srcZone = getZoneKind(st.idx);
      if (!clear || zKind === 'bridge' || srcZone === 'bridge' || zKind === 'village' || srcZone === 'village') {
        dummy.scale.set(0, 0, 0);
      } else {
        const sx = (isRocky ? 0.62 : 0.45) + treeRng() * (isRocky ? 1.45 : 0.95);
        const sy = (isRocky ? 0.48 : 0.34) + treeRng() * (isRocky ? 1.05 : 0.65);
        const sz = (isRocky ? 0.62 : 0.45) + treeRng() * (isRocky ? 1.45 : 0.95);
        const bankY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
        dummy.position.set(bx, bankY - sy * 0.24, bz);
        dummy.rotation.set(treeRng() * 0.6, treeRng() * Math.PI * 2, treeRng() * 0.6);
        dummy.scale.set(sx, sy, sz);
        if (clear.latDist <= clear.st.halfW + 7.0) {
          this._addHitbox(bx, bz, 0.58 * Math.max(sx, sz), 0.94, 'rock');
        }
      }
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
      const shade = 0.74 + treeRng() * 0.42;
      rockCol.copy(warmStone).lerp(coolStone, treeRng()).multiplyScalar(shade);
      rocks.setColorAt(i, rockCol);
    }
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    this.stageGroup.add(rocks);

    // Continuous Armco Metal Guardrails / Rustic Wooden Rally Fences along outer curves (|curvature| > 0.013) at st.halfW + 0.55 m
    // + Red WRC Safety Mesh Fencing along start area (~120 m)
    const railPostCoords = [];
    const railPos = [], railIdx = [];
    let railVert = 0;
    const fencePostCoords = [];
    const fencePos = [], fenceUv = [], fenceIdx = [];
    let fenceVert = 0;
    for (const side of [-1, 1]) {
      let prevPt = null;
      let prevI = -99;
      let prevMeshPt = null;
      let prevMeshI = -99;
      for (let i = 1; i <= this._finishIdx; i += 2) {
        const st = this.stations[i];
        const inBridge = getZoneKind(i) === 'bridge';
        const inStart = st.dist <= 120;
        const isOuterCurve = !inBridge && Math.abs(st.curvature) > 0.013 && ((st.curvature > 0 ? -1 : 1) === side);
        const offW = st.halfW + 0.55;
        const px = st.pos.x + st.lx * side * offW;
        const pz = st.pos.z + st.lz * side * offW;
        const py = st.height - side * st.halfW * st.camber + 0.02;

        if (inStart) {
          fencePostCoords.push(px, py, pz);
          if (prevMeshPt && prevMeshI === i - 2) {
            const segLen = Math.hypot(px - prevMeshPt.x, py - prevMeshPt.y, pz - prevMeshPt.z);
            if (segLen > 0.4 && segLen < 16) {
              const uEnd = segLen * 0.85;
              fencePos.push(
                prevMeshPt.x, prevMeshPt.y + 0.05, prevMeshPt.z,
                px, py + 0.05, pz,
                prevMeshPt.x, prevMeshPt.y + 0.98, prevMeshPt.z,
                px, py + 0.98, pz
              );
              fenceUv.push(0, 0, uEnd, 0, 0, 1, uEnd, 1);
              fenceIdx.push(fenceVert, fenceVert + 1, fenceVert + 2, fenceVert + 1, fenceVert + 3, fenceVert + 2);
              fenceVert += 4;
            }
          }
          prevMeshPt = { x: px, y: py, z: pz };
          prevMeshI = i;
        }

        if (isOuterCurve) {
          railPostCoords.push(px, py, pz);
          if (prevPt && prevI === i - 2) {
            const segLen = Math.hypot(px - prevPt.x, py - prevPt.y, pz - prevPt.z);
            if (segLen > 0.4 && segLen < 18) {
              if (useArmcoGuardrail) {
                railPos.push(
                  prevPt.x, prevPt.y + 0.46, prevPt.z,
                  px, py + 0.46, pz,
                  prevPt.x, prevPt.y + 0.78, prevPt.z,
                  px, py + 0.78, pz
                );
                railIdx.push(railVert, railVert + 1, railVert + 2, railVert + 1, railVert + 3, railVert + 2);
                railVert += 4;
              } else {
                // Two horizontal rustic wooden fence rails
                railPos.push(
                  prevPt.x, prevPt.y + 0.38, prevPt.z,
                  px, py + 0.38, pz,
                  prevPt.x, prevPt.y + 0.50, prevPt.z,
                  px, py + 0.50, pz,
                  prevPt.x, prevPt.y + 0.72, prevPt.z,
                  px, py + 0.72, pz,
                  prevPt.x, prevPt.y + 0.84, prevPt.z,
                  px, py + 0.84, pz
                );
                railIdx.push(
                  railVert, railVert + 1, railVert + 2, railVert + 1, railVert + 3, railVert + 2,
                  railVert + 4, railVert + 5, railVert + 6, railVert + 5, railVert + 7, railVert + 6
                );
                railVert += 8;
              }
            }
          }
          prevPt = { x: px, y: py, z: pz };
          prevI = i;
        }
      }
    }
    if (railPostCoords.length > 0) {
      const rpCount = railPostCoords.length / 3;
      const rpGeo = useArmcoGuardrail
        ? new THREE.BoxGeometry(0.09, 0.84, 0.09)
        : new THREE.CylinderGeometry(0.055, 0.065, 0.94, 6);
      rpGeo.translate(0, 0.44, 0);
      const rpMat = new THREE.MeshStandardMaterial({
        color: useArmcoGuardrail ? 0x94a3b8 : 0x6b4c32,
        metalness: useArmcoGuardrail ? 0.65 : 0.02,
        roughness: useArmcoGuardrail ? 0.38 : 0.92,
      });
      const rPosts = new THREE.InstancedMesh(rpGeo, rpMat, rpCount);
      for (let i = 0; i < rpCount; i++) {
        dummy.position.set(railPostCoords[i * 3], railPostCoords[i * 3 + 1], railPostCoords[i * 3 + 2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        rPosts.setMatrixAt(i, dummy.matrix);
      }
      rPosts.instanceMatrix.needsUpdate = true;
      this.stageGroup.add(rPosts);
    }
    if (railIdx.length > 0) {
      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
      railGeo.setIndex(railIdx);
      railGeo.computeVertexNormals();
      const railMat = new THREE.MeshStandardMaterial({
        color: useArmcoGuardrail ? 0xcbd5e1 : 0x7c5838,
        metalness: useArmcoGuardrail ? 0.70 : 0.02,
        roughness: useArmcoGuardrail ? 0.32 : 0.90,
        side: THREE.DoubleSide,
      });
      const railMesh = new THREE.Mesh(railGeo, railMat);
      railMesh.castShadow = true;
      this.stageGroup.add(railMesh);
    }
    if (fencePostCoords.length > 0) {
      const postCount = fencePostCoords.length / 3;
      const fPostGeo = new THREE.CylinderGeometry(0.036, 0.036, 1.06, 6);
      fPostGeo.translate(0, 0.53, 0);
      const fPosts = new THREE.InstancedMesh(
        fPostGeo,
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 }),
        postCount
      );
      for (let i = 0; i < postCount; i++) {
        dummy.position.set(fencePostCoords[i * 3], fencePostCoords[i * 3 + 1], fencePostCoords[i * 3 + 2]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        fPosts.setMatrixAt(i, dummy.matrix);
      }
      fPosts.instanceMatrix.needsUpdate = true;
      this.stageGroup.add(fPosts);
    }
    if (fenceIdx.length > 0) {
      const fenceGeo = new THREE.BufferGeometry();
      fenceGeo.setAttribute('position', new THREE.Float32BufferAttribute(fencePos, 3));
      fenceGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fenceUv, 2));
      fenceGeo.setIndex(fenceIdx);
      fenceGeo.computeVertexNormals();
      const fenceMat = new THREE.MeshStandardMaterial({
        map: this._texRedFence,
        transparent: true,
        alphaTest: 0.12,
        side: THREE.DoubleSide,
        roughness: 0.72,
      });
      this.stageGroup.add(new THREE.Mesh(fenceGeo, fenceMat));
    }

    // Wooden Telegraph / Utility Poles every ~160 m along the verge (st.halfW + 2.2 m) + overhead wire
    const findStationAtDist = (targetD) => {
      let lo = 4;
      let hi = this._finishIdx;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.stations[mid].dist < targetD) lo = mid + 1;
        else hi = mid;
      }
      return this.stations[lo]?.dist >= targetD ? lo : -1;
    };

    {
      const poleStepM = 160;
      const poleCoords = [];
      for (let d = 90; d < this.totalDistM - 100; d += poleStepM) {
        const idx = findStationAtDist(d);
        if (idx < 6 || idx >= this._finishIdx - 6) continue;
        if (getZoneKind(idx) === 'bridge') continue;
        const st = this.stations[idx];
        const side = 1;
        const offW = st.halfW + 2.2;
        const px = st.pos.x + st.lx * side * offW;
        const pz = st.pos.z + st.lz * side * offW;
        const clear = isClearOfRoad(px, pz, 1.5, st);
        if (!clear || getZoneKind(clear.st.idx) === 'bridge') continue;
        const py = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) - 0.15;
        poleCoords.push({ x: px, y: py, z: pz, yaw: Math.atan2(st.tx, st.tz) });
        this._addHitbox(px, pz, 0.36, 0.85, 'post');
      }
      if (poleCoords.length > 0) {
        const pShaft = new THREE.CylinderGeometry(0.10, 0.15, 6.4, 7);
        pShaft.translate(0, 3.2, 0);
        const pArm = new THREE.BoxGeometry(1.35, 0.10, 0.12);
        pArm.translate(0, 6.05, 0);
        const poleGeo = mergeGeometries([pShaft, pArm]);
        pShaft.dispose();
        pArm.dispose();
        const polesInst = new THREE.InstancedMesh(
          poleGeo,
          new THREE.MeshStandardMaterial({ color: 0x4e3724, roughness: 0.92 }),
          poleCoords.length
        );
        polesInst.castShadow = true;
        const wirePts = [];
        for (let i = 0; i < poleCoords.length; i++) {
          const pc = poleCoords[i];
          dummy.position.set(pc.x, pc.y, pc.z);
          dummy.rotation.set(0, pc.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          polesInst.setMatrixAt(i, dummy.matrix);
          if (i > 0) {
            const prev = poleCoords[i - 1];
            const distP = Math.hypot(pc.x - prev.x, pc.z - prev.z);
            if (distP < 240) {
              wirePts.push(prev.x, prev.y + 6.05, prev.z, pc.x, pc.y + 6.05, pc.z);
            }
          }
        }
        polesInst.instanceMatrix.needsUpdate = true;
        this.stageGroup.add(polesInst);
        if (wirePts.length > 0) {
          const wireGeo = new THREE.BufferGeometry();
          wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
          this.stageGroup.add(new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x1e293b })));
        }
      }
    }

    // Corner chevrons (adapting to st.halfW)
    const chevMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x330505 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0 });
    const chevPostGeo = new THREE.BoxGeometry(0.12, 1.5, 0.12);
    const chevSignGeo = new THREE.BoxGeometry(1.1, 0.7, 0.1);
    const chevTriGeo = new THREE.BoxGeometry(0.42, 0.42, 0.12);
    for (let i = 16; i < this._finishIdx; i += 4) {
      const st = this.stations[i];
      if (getZoneKind(i) === 'bridge' || Math.abs(st.curvature) < 0.013) continue;
      const out = st.curvature > 0 ? -1 : 1;
      const offW = st.halfW + 0.90;
      const b = new THREE.Group();
      const post = new THREE.Mesh(chevPostGeo, whiteMat);
      post.position.y = 0.75;
      const sign = new THREE.Mesh(chevSignGeo, chevMat);
      sign.position.y = 1.35;
      const chev = new THREE.Mesh(chevTriGeo, whiteMat);
      chev.position.y = 1.35;
      chev.rotation.z = Math.PI * 0.25;
      b.add(post, sign, chev);
      b.position.set(st.pos.x + st.lx * out * offW, st.height - out * st.halfW * st.camber, st.pos.z + st.lz * out * offW);
      b.rotation.y = Math.atan2(st.tx, st.tz);
      this.stageGroup.add(b);
    }

    // 100m / 50m red-white corner braking marker boards before sharp curves (grade <= 3)
    const boardPostGeo = new THREE.BoxGeometry(0.10, 1.65, 0.10);
    const boardSignGeo = new THREE.BoxGeometry(0.85, 0.85, 0.08);
    const board100Mat = new THREE.MeshStandardMaterial({ map: this._texBoard100, roughness: 0.6 });
    const board50Mat = new THREE.MeshStandardMaterial({ map: this._texBoard50, roughness: 0.6 });
    let lastSharpEndDist = -100;
    for (let k = 0; k < this._events.length; k++) {
      const ev = this._events[k];
      if (ev.grade > 0 && ev.grade <= 3) {
        const side = ev.dir > 0 ? -1 : 1; // outside verge
        for (const [offsetM, mat] of [[100, board100Mat], [50, board50Mat]]) {
          const targetD = ev.startDist - offsetM;
          if (targetD < 35 || targetD < lastSharpEndDist + 10) continue;
          const idx = findStationAtDist(targetD);
          if (idx < 6) continue;
          const st = this.stations[idx];
          const offW = st.halfW + 0.80;
          const board = new THREE.Group();
          const post = new THREE.Mesh(boardPostGeo, whiteMat);
          post.position.y = 0.82;
          const panel = new THREE.Mesh(boardSignGeo, mat);
          panel.position.y = 1.45;
          board.add(post, panel);
          board.position.set(st.pos.x + st.lx * side * offW, st.height - side * st.halfW * st.camber, st.pos.z + st.lz * side * offW);
          board.rotation.y = Math.atan2(st.tx, st.tz);
          this.stageGroup.add(board);
        }
        lastSharpEndDist = ev.endDist;
      }
    }

    // Crisp KM Marker Boards every 1,000 m (1 KM .. 12 KM)
    const kmPostGeo = new THREE.BoxGeometry(0.11, 1.85, 0.11);
    const kmSignGeo = new THREE.BoxGeometry(1.10, 0.82, 0.08);
    const maxKm = Math.floor((this.totalDistM - 90) / 1000);
    for (let km = 1; km <= maxKm; km++) {
      const idx = findStationAtDist(km * 1000);
      if (idx < 6 || idx >= this._finishIdx - 4) continue;
      const st = this.stations[idx];
      const side = -1;
      const offW = st.halfW + 0.95;
      const kmTex = makeKmBoardTexture(km);
      this._stageTextures.push(kmTex);
      const kmGrp = new THREE.Group();
      const post = new THREE.Mesh(kmPostGeo, whiteMat);
      post.position.y = 0.92;
      const panel = new THREE.Mesh(kmSignGeo, new THREE.MeshStandardMaterial({ map: kmTex, roughness: 0.5 }));
      panel.position.y = 1.62;
      kmGrp.add(post, panel);
      kmGrp.position.set(st.pos.x + st.lx * side * offW, st.height - side * st.halfW * st.camber, st.pos.z + st.lz * side * offW);
      kmGrp.rotation.y = Math.atan2(st.tx, st.tz);
      this.stageGroup.add(kmGrp);
    }

    // Red/white rally tape marker stakes along tight corners (adapting to st.halfW)
    const stakeGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.1, 6);
    const capGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.22, 6);
    const tapeMat = new THREE.MeshStandardMaterial({ map: this._texTape, side: THREE.DoubleSide, roughness: 0.7 });
    let prevStakePos = null, prevStakeIdx = -99, prevStakeOut = 0;
    for (let i = 14; i < this._finishIdx; i += 3) {
      const st = this.stations[i];
      if (getZoneKind(i) === 'bridge' || Math.abs(st.curvature) < 0.015) continue;
      const out = st.curvature > 0 ? -1 : 1;
      const offW = st.halfW + 0.45;
      const sx = st.pos.x + st.lx * out * offW;
      const sz = st.pos.z + st.lz * out * offW;
      const sy = st.height - out * st.halfW * st.camber;
      const stake = new THREE.Mesh(stakeGeo, whiteMat);
      stake.position.set(sx, sy + 0.55, sz);
      const cap = new THREE.Mesh(capGeo, chevMat);
      cap.position.set(sx, sy + 0.99, sz);
      this.stageGroup.add(stake, cap);
      if (prevStakePos && i - prevStakeIdx === 3 && out === prevStakeOut) {
        const dx = sx - prevStakePos.x, dy = sy - prevStakePos.y, dz = sz - prevStakePos.z;
        const len = Math.hypot(dx, dy, dz);
        if (len > 0.5 && len < 20) {
          const tape = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.11), tapeMat);
          tape.position.set((sx + prevStakePos.x) * 0.5, (sy + prevStakePos.y) * 0.5 + 0.92, (sz + prevStakePos.z) * 0.5);
          tape.rotation.order = 'YXZ';
          tape.rotation.y = Math.atan2(-dz, dx);
          tape.rotation.z = Math.atan2(dy, Math.hypot(dx, dz));
          this.stageGroup.add(tape);
        }
      }
      prevStakePos = { x: sx, y: sy, z: sz };
      prevStakeIdx = i;
      prevStakeOut = out;
    }

    // WRC Sponsor-styled Curved Inflatable Start Arch (WRC // HEYWOOD) + Flanking Red/Black Corner Target Boards
    const stStart = this.stations[1];
    const startSpan = stStart.halfW + 0.55;
    const startArch = new THREE.Group();
    const archBlueMat = new THREE.MeshStandardMaterial({ color: 0x163a8a, roughness: 0.45 });
    const archWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    const archBannerMat = new THREE.MeshStandardMaterial({ map: this._texStartArch, roughness: 0.4 });
    const infLegGeo = new THREE.CylinderGeometry(0.42, 0.48, 3.55, 14);
    const collarGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.75, 14);
    for (const sx of [startSpan, -startSpan]) {
      const leg = new THREE.Mesh(infLegGeo, archBlueMat);
      leg.position.set(sx, 1.77, 0);
      leg.castShadow = true;
      const collar = new THREE.Mesh(collarGeo, archWhiteMat);
      collar.position.set(sx, 2.15, 0);
      startArch.add(leg, collar);
      this._addHitbox(stStart.pos.x + stStart.lx * sx, stStart.pos.z + stStart.lz * sx, 0.48, 0.85, 'post');
    }
    const archCurve = new THREE.Mesh(new THREE.TorusGeometry(startSpan, 0.42, 12, 28, Math.PI), archBlueMat);
    archCurve.position.set(0, 3.45, 0);
    archCurve.castShadow = true;
    const bannerBox = new THREE.Mesh(new THREE.BoxGeometry(startSpan * 2 - 0.8, 1.08, 0.92), archBannerMat);
    bannerBox.position.set(0, 3.45 + startSpan * 0.36, 0);
    bannerBox.castShadow = true;
    startArch.add(archCurve, bannerBox);
    startArch.position.copy(stStart.pos);
    startArch.rotation.y = Math.atan2(stStart.tx, stStart.tz);
    this.stageGroup.add(startArch);

    // Two red/black square corner target boards flanking the start
    const targetMat = new THREE.MeshStandardMaterial({ map: this._texTargetBoard, roughness: 0.5 });
    const tPostGeo = new THREE.BoxGeometry(0.11, 1.8, 0.11);
    const tBoardGeo = new THREE.BoxGeometry(0.96, 0.96, 0.08);
    const stTarget = this.stations[2];
    const targetOffW = stTarget.halfW + 0.80;
    for (const side of [-1, 1]) {
      const tb = new THREE.Group();
      const post = new THREE.Mesh(tPostGeo, new THREE.MeshStandardMaterial({ color: 0x1e293b }));
      post.position.y = 0.9;
      const panel = new THREE.Mesh(tBoardGeo, targetMat);
      panel.position.y = 1.62;
      panel.castShadow = true;
      tb.add(post, panel);
      tb.position.set(stTarget.pos.x + stTarget.lx * side * targetOffW, stTarget.height, stTarget.pos.z + stTarget.lz * side * targetOffW);
      tb.rotation.y = Math.atan2(stTarget.tx, stTarget.tz);
      this.stageGroup.add(tb);
    }

    // Checkered FINISH gantry right at this._finishIdx
    const finSt = this.stations[this._finishIdx];
    const finSpan = finSt.halfW + 0.55;
    const archLegMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.3, roughness: 0.6 });
    const archLegGeo = new THREE.BoxGeometry(0.45, 4.8, 0.45);
    const archTopGeo = new THREE.BoxGeometry(finSpan * 2 + 0.7, 1.12, 0.70);
    const buildGantry = (st, topMat) => {
      const g = new THREE.Group();
      const pL = new THREE.Mesh(archLegGeo, archLegMat);
      const pR = new THREE.Mesh(archLegGeo, archLegMat);
      pL.position.set(finSpan, 2.40, 0);
      pR.position.set(-finSpan, 2.40, 0);
      pL.castShadow = true;
      pR.castShadow = true;
      const top = new THREE.Mesh(archTopGeo, topMat);
      top.position.y = 4.70;
      top.castShadow = true;
      g.add(pL, pR, top);
      g.position.copy(st.pos);
      g.rotation.y = Math.atan2(st.tx, st.tz);
      this.stageGroup.add(g);
      this._addHitbox(st.pos.x + st.lx * finSpan, st.pos.z + st.lz * finSpan, 0.48, 0.85, 'post');
      this._addHitbox(st.pos.x - st.lx * finSpan, st.pos.z - st.lz * finSpan, 0.48, 0.85, 'post');
    };
    buildGantry(finSt, new THREE.MeshStandardMaterial({ map: this._texFinish, roughness: 0.45 }));

    // Painted checkered line right across the road at this._finishIdx
    const finLine = new THREE.Mesh(
      new THREE.PlaneGeometry(finSt.halfW * 2, 1.3),
      new THREE.MeshBasicMaterial({ map: this._texFinish, polygonOffset: true, polygonOffsetFactor: -2 })
    );
    finLine.rotation.order = 'YXZ';
    finLine.rotation.y = Math.atan2(finSt.tx, finSt.tz);
    finLine.rotation.x = -Math.PI * 0.5;
    finLine.position.set(finSt.pos.x, finSt.height + 0.05, finSt.pos.z);
    this.stageGroup.add(finLine);

    // Animated orange spectator smoke flare on rocky stages near the start hillside
    if (isRocky) {
      const fSt = this.stations[Math.min(N - 12, 18)];
      const fLat = fSt.halfW + 2.6;
      const fx = fSt.pos.x - fSt.lx * fLat;
      const fz = fSt.pos.z - fSt.lz * fLat;
      const fy = embankmentY(fSt.height, fLat, fSt.halfW);
      this._flareOrigin.x = fx;
      this._flareOrigin.y = fy + 0.35;
      this._flareOrigin.z = fz;

      const canister = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.07, 0.38, 8),
        new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.6 })
      );
      canister.position.set(fx, fy + 0.16, fz);
      this._flareEmber = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xff6b1a })
      );
      this._flareEmber.position.set(fx, fy + 0.38, fz);
      this.stageGroup.add(canister, this._flareEmber);

      for (let i = 0; i < this._flareCount; i++) {
        const life = (i / this._flareCount) * 2.2;
        this._flareLife[i] = life;
        this._flarePos[i * 3] = fx + (treeRng() - 0.5) * 0.4;
        this._flarePos[i * 3 + 1] = fy + 0.38 + life * 2.4;
        this._flarePos[i * 3 + 2] = fz + (treeRng() - 0.5) * 0.4;
        this._flareVel[i * 3] = 0.55 + (treeRng() - 0.5) * 0.45;
        this._flareVel[i * 3 + 1] = 2.1 + treeRng() * 1.1;
        this._flareVel[i * 3 + 2] = 0.35 + (treeRng() - 0.5) * 0.45;
      }
      const fGeo = new THREE.BufferGeometry();
      fGeo.setAttribute('position', new THREE.BufferAttribute(this._flarePos, 3));
      const fMat = new THREE.PointsMaterial({
        size: 2.35,
        map: this._texParticle,
        color: 0xff6b1a,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      });
      this._flarePoints = new THREE.Points(fGeo, fMat);
      this._flarePoints.frustumCulled = false;
      this.stageGroup.add(this._flarePoints);
    }

    // -------------------------------------------------------------------------
    // MODULE 1B: Endless Marathon Landscape & 360° Mountain Ring (1950–2400 m)
    // -------------------------------------------------------------------------
    let minStageY = Infinity;
    for (let i = 0; i <= N; i++) {
      if (this.stations[i].height < minStageY) minStageY = this.stations[i].height;
    }
    const stageCx = (minX + maxX) * 0.5;
    const stageCz = (minZ + maxZ) * 0.5;
    this._mountainBaseY = minStageY - 12;

    const sampleStep = Math.max(8, Math.round(N / 220));
    const sampleStations = [];
    for (let i = 0; i <= N; i += sampleStep) sampleStations.push(this.stations[i]);
    if (sampleStations[sampleStations.length - 1] !== this.stations[N]) sampleStations.push(this.stations[N]);

    const bgW = Math.max(5200, this._mapBounds.spanX + 2600);
    const bgD = Math.max(5200, this._mapBounds.spanZ + 2600);
    const bgGeo = new THREE.PlaneGeometry(bgW, bgD, 128, 128);
    bgGeo.rotateX(-Math.PI * 0.5);
    bgGeo.translate(stageCx, 0, stageCz);
    const bgPos = bgGeo.attributes.position;
    const bgUv = bgGeo.attributes.uv;
    const bgColArr = new Float32Array(bgPos.count * 3);
    const baseTerrCol = new THREE.Color(terrRGB[0], terrRGB[1], terrRGB[2]);
    const forestCol = new THREE.Color(biome.treeColor ?? 0x1e3c28).lerp(baseTerrCol, 0.35);
    const meadowCol = baseTerrCol.clone().multiplyScalar(1.18);
    const ridgeCol = new THREE.Color(biome.rockColor ?? 0x6b7280).lerp(baseTerrCol, 0.28);
    const snowAlpineCol = new THREE.Color(0xdbe7f2);
    const tmpBgCol = new THREE.Color();

    const bridgeWaterLevels = bridgeCenters.map((bc) => {
      const bLo = Math.max(2, bc - bridgeHalf);
      const bHi = Math.min(this._finishIdx - 2, bc + bridgeHalf);
      let minH = Infinity;
      for (let k = bLo; k <= bHi; k++) {
        if (this.stations[k].height < minH) minH = this.stations[k].height;
      }
      const cSt = this.stations[bc];
      return { bc, center: cSt.pos, waterY: (Number.isFinite(minH) ? minH : cSt.height) - 5.2, lo: bLo, hi: bHi };
    });

    for (let vi = 0; vi < bgPos.count; vi++) {
      const vx = bgPos.getX(vi);
      const vz = bgPos.getZ(vi);
      let bestD2 = Infinity;
      let nearSt = sampleStations[0];
      for (let s = 0; s < sampleStations.length; s++) {
        const st = sampleStations[s];
        const d2 = (vx - st.pos.x) ** 2 + (vz - st.pos.z) ** 2;
        if (d2 < bestD2) { bestD2 = d2; nearSt = st; }
      }
      const distRoad = Math.sqrt(bestD2);
      const tCorridor = clamp((distRoad - 52) / 135, 0, 1);
      const smoothT = tCorridor * tCorridor * (3 - 2 * tCorridor);

      const wave1 = Math.sin(vx * 0.0038 + 0.7) * Math.cos(vz * 0.0036 - 0.4) * 28;
      const wave2 = Math.sin((vx + vz) * 0.0085) * 14 + Math.cos((vx - vz) * 0.013) * 7;
      const hills = wave1 + wave2 + 26;
      const innerY = Math.min(minStageY - 6.0, nearSt.height - 7.5);
      const outerY = nearSt.height - 3.0 + hills * (isRocky ? 1.38 : 0.92);
      let vy = lerp(innerY, outerY, smoothT);
      for (let b = 0; b < bridgeWaterLevels.length; b++) {
        const bw = bridgeWaterLevels[b];
        if (Math.hypot(vx - bw.center.x, vz - bw.center.z) < 85) {
          vy = Math.min(vy, bw.waterY - 1.4);
        }
      }
      bgPos.setY(vi, vy);
      bgUv.setXY(vi, vx * 0.045, vz * 0.045);

      const elevNorm = clamp((vy - minStageY) / 85, 0, 1);
      const nPatch = 0.5 + 0.5 * Math.sin(vx * 0.012 - vz * 0.011);
      tmpBgCol.copy(forestCol).lerp(meadowCol, nPatch * 0.65);
      if (isWinter) {
        tmpBgCol.lerp(snowAlpineCol, 0.55 + elevNorm * 0.35);
      } else {
        tmpBgCol.lerp(ridgeCol, elevNorm * (isRocky ? 0.65 : 0.38));
        if (elevNorm > 0.78) tmpBgCol.lerp(snowAlpineCol, (elevNorm - 0.78) * 1.4);
      }
      const mottle = 0.86 + 0.24 * Math.cos(vx * 0.021 + vz * 0.019);
      bgColArr[vi * 3] = clamp(tmpBgCol.r * mottle, 0, 1);
      bgColArr[vi * 3 + 1] = clamp(tmpBgCol.g * mottle, 0, 1);
      bgColArr[vi * 3 + 2] = clamp(tmpBgCol.b * mottle, 0, 1);
    }
    bgGeo.setAttribute('color', new THREE.BufferAttribute(bgColArr, 3));
    bgGeo.computeVertexNormals();
    const bgMesh = new THREE.Mesh(
      bgGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, map: this._terrainTex, roughness: 0.96, fog: true })
    );
    bgMesh.renderOrder = -2;
    this.stageGroup.add(bgMesh);

    // 360° Continuous Procedural Distant Mountain Silhouette Ring (1950–2400 m)
    this.mountainRing = new THREE.Group();
    const buildMountainLayer = (rMin, rMax, hMin, hMax, segs, seed, colLow, colHigh, colSnow) => {
      const rows = 4;
      const mPos = [];
      const mCol = [];
      const mIdx = [];
      const cTmp = new THREE.Color();
      for (let i = 0; i <= segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const ridge =
          0.50 +
          0.26 * Math.sin(ang * 5 + seed) +
          0.15 * Math.cos(ang * 11 - seed * 1.7) +
          0.09 * Math.sin(ang * 23 + seed * 2.3);
        const peakH = lerp(hMin, hMax, clamp(ridge, 0, 1));
        const rad = lerp(rMin, rMax, 0.5 + 0.5 * Math.cos(ang * 7 + seed));
        for (let r = 0; r <= rows; r++) {
          const rf = r / rows;
          const rCur = rad + (1 - rf) * 85;
          const yCur = r === 0 ? -55 : peakH * Math.pow(rf, 1.15);
          mPos.push(cosA * rCur, yCur, sinA * rCur);
          cTmp.copy(colLow).lerp(colHigh, clamp(rf * 1.1, 0, 1));
          if (rf > 0.62) cTmp.lerp(colSnow, clamp((rf - 0.62) / 0.38, 0, 1) * (isWinter ? 0.95 : 0.65));
          mCol.push(cTmp.r, cTmp.g, cTmp.b);
        }
      }
      const stride = rows + 1;
      for (let i = 0; i < segs; i++) {
        const a = i * stride;
        const b = (i + 1) * stride;
        for (let r = 0; r < rows; r++) {
          mIdx.push(a + r, b + r, a + r + 1, b + r, b + r + 1, a + r + 1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(mCol, 3));
      geo.setIndex(mIdx);
      geo.computeVertexNormals();
      return new THREE.Mesh(
        geo,
        new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true })
      );
    };
    const mBaseLow = new THREE.Color(biome.fog ?? 0x8da5be).lerp(new THREE.Color(0x3a4b5c), 0.48);
    const mMidRidge = new THREE.Color(biome.rockColor ?? 0x64748b).lerp(new THREE.Color(0x52657a), 0.42);
    const mSnow = new THREE.Color(0xe6eff8);
    this.mountainRing.add(
      buildMountainLayer(1950, 2120, 140, 260, 180, 1.4, mBaseLow, mMidRidge, mSnow),
      buildMountainLayer(2180, 2400, 210, 350, 180, 4.9, mBaseLow.clone().multiplyScalar(0.95), mMidRidge.clone().lerp(mSnow, 0.22), mSnow)
    );
    const st0 = this.stations[0];
    this.mountainRing.position.set(st0.pos.x, this._mountainBaseY, st0.pos.z);
    this.stageGroup.add(this.mountainRing);

    // -------------------------------------------------------------------------
    // MODULE 2: Living Racing Arena Props (Grandstands, Tire Barriers, Bridges, Ads)
    // -------------------------------------------------------------------------
    const propRng = mulberry32(1337);
    const sponsorDefs = [
      { brand: 'WRC', bg: '#0f2966', fg: '#ffffff', accent: '#00d4ff' },
      { brand: 'HEYWOOD', bg: '#111827', fg: '#facc15', accent: '#ff5a1f' },
      { brand: 'PIRELLI', bg: '#facc15', fg: '#111827', accent: '#dc2626' },
      { brand: 'CASTROL', bg: '#f8fafc', fg: '#15803d', accent: '#dc2626' },
      { brand: 'BOSCH', bg: '#f8fafc', fg: '#dc2626', accent: '#1d4ed8' },
      { brand: 'SPARCO', bg: '#0b1320', fg: '#ffffff', accent: '#38bdf8' },
    ];
    const sponsorMats = sponsorDefs.map((s) => {
      const tex = makeSponsorTexture(s.brand, s.bg, s.fg, s.accent);
      this._stageTextures.push(tex);
      return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 });
    });

    // 1. 5 Overhead Bridges / Sponsor Portals across 12 km (5.2 m clear above road)
    const bridgeConfigs = [
      { frac: 0.16, label: 'WRC // HEYWOOD', bg: '#0f2966', fg: '#ffffff', accent: '#00d4ff' },
      { frac: 0.34, label: 'PIRELLI', bg: '#facc15', fg: '#0f172a', accent: '#dc2626' },
      { frac: 0.52, label: 'BOSCH', bg: '#f8fafc', fg: '#dc2626', accent: '#1e3a8a' },
      { frac: 0.70, label: 'CASTROL', bg: '#f8fafc', fg: '#15803d', accent: '#dc2626' },
      { frac: 0.86, label: 'SPARCO', bg: '#0b1320', fg: '#ffffff', accent: '#38bdf8' },
    ];
    const trussSteelMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.42 });
    const bridgeLegGeo = new THREE.BoxGeometry(0.44, 6.4, 0.44);
    for (const bc of bridgeConfigs) {
      let bIdx = Math.round(N * bc.frac);
      for (let off = 0; off <= 30; off++) {
        const cand = clamp(bIdx + (off % 2 === 0 ? off >> 1 : -(off >> 1)), 12, this._finishIdx - 12);
        if (getZoneKind(cand) !== 'bridge' && Math.abs(this.stations[cand].curvature) < 0.014) { bIdx = cand; break; }
      }
      if (getZoneKind(bIdx) === 'bridge') continue;
      const bst = this.stations[bIdx];
      const spanHalf = bst.halfW + 1.15;
      const bGroup = new THREE.Group();
      for (const sx of [-spanHalf, spanHalf]) {
        const leg = new THREE.Mesh(bridgeLegGeo, trussSteelMat);
        leg.position.set(sx, 3.1, 0);
        leg.castShadow = true;
        bGroup.add(leg);
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.45, 0.76), trussSteelMat);
        foot.position.set(sx, 0.15, 0);
        bGroup.add(foot);
      }
      const bTex = makeSponsorTexture(bc.label, bc.bg, bc.fg, bc.accent);
      this._stageTextures.push(bTex);
      const bBannerMat = new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.4 });
      const deckW = spanHalf * 2 + 0.5;
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.24, 1.15), trussSteelMat);
      crossBeam.position.set(0, 5.37, 0);
      crossBeam.castShadow = true;
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.18, 1.15), trussSteelMat);
      topRail.position.set(0, 6.32, 0);
      const bannerCore = new THREE.Mesh(new THREE.BoxGeometry(deckW - 0.6, 0.92, 0.95), bBannerMat);
      bannerCore.position.set(0, 5.84, 0);
      bannerCore.castShadow = true;
      bGroup.add(crossBeam, topRail, bannerCore);
      bGroup.position.copy(bst.pos);
      bGroup.rotation.y = Math.atan2(bst.tx, bst.tz);
      this.stageGroup.add(bGroup);
      bGroup.updateMatrixWorld(true);
      const wpP = new THREE.Vector3();
      for (const sx of [-spanHalf, spanHalf]) {
        wpP.set(sx, 0, 0);
        bGroup.localToWorld(wpP);
        this._addHitbox(wpP.x, wpP.z, 0.48, 0.88, 'post');
      }
    }

    // 2. ~8 Spectator Grandstands at start, scenic hairpins, and finish
    const standCandidates = [];
    standCandidates.push({ idx: 18, side: 1 });
    const minStandGap = Math.max(80, Math.round(N / 10));
    for (let k = 0; k < this._events.length && standCandidates.length < 7; k++) {
      const ev = this._events[k];
      if ((ev.isHairpin || ev.grade <= 3) && ev.apexIdx > 45 && ev.apexIdx < this._finishIdx - 45 && getZoneKind(ev.apexIdx) !== 'bridge') {
        const tooClose = standCandidates.some((c) => Math.abs(c.idx - ev.apexIdx) < minStandGap);
        if (!tooClose) standCandidates.push({ idx: ev.apexIdx, side: ev.dir > 0 ? -1 : 1 });
      }
    }
    standCandidates.push({ idx: Math.max(30, this._finishIdx - 18), side: -1 });

    const standDeckMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });
    const standStepMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.82 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x0f2966, roughness: 0.48 });
    const crowdPositions = [];
    const crowdColors = [
      new THREE.Color(0xef4444), new THREE.Color(0x3b82f6), new THREE.Color(0xfacc15),
      new THREE.Color(0xff5a1f), new THREE.Color(0xf8fafc), new THREE.Color(0x22c55e),
      new THREE.Color(0x00d4ff),
    ];

    const cornerLocal = new THREE.Vector3();
    for (let gIdx = 0; gIdx < standCandidates.length; gIdx++) {
      const cand = standCandidates[gIdx];
      const gst = this.stations[cand.idx];
      const lat = cand.side * (gst.halfW + 4.9);
      const gx = gst.pos.x + gst.lx * lat;
      const gz = gst.pos.z + gst.lz * lat;
      const clear = isClearOfRoad(gx, gz, 3.8, gst);
      if (!clear || getZoneKind(clear.st.idx) === 'bridge') continue;

      const gy = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) - 0.25;
      const gsGroup = new THREE.Group();
      const basePlat = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.7, 5.0), standDeckMat);
      basePlat.position.y = 0.35;
      basePlat.receiveShadow = true;
      gsGroup.add(basePlat);

      for (let tier = 0; tier < 4; tier++) {
        const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.55, 1.05), standStepMat);
        const stepZ = -1.6 + tier * 1.05;
        const stepY = 0.85 + tier * 0.55;
        stepMesh.position.set(0, stepY, stepZ);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        gsGroup.add(stepMesh);

        for (let sx = -4.8; sx <= 4.8; sx += 1.2) {
          if (propRng() < 0.18) continue;
          const localPt = new THREE.Vector3(sx + (propRng() - 0.5) * 0.3, stepY + 0.28, stepZ + (propRng() - 0.5) * 0.2);
          crowdPositions.push({ gsGroup, localPt, scale: 0.88 + propRng() * 0.22 });
        }
      }

      for (const px of [-5.4, 0, 5.4]) {
        const backPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.4, 0.18), trussSteelMat);
        backPost.position.set(px, 2.5, 2.25);
        gsGroup.add(backPost);
        if (px !== 0) {
          const frontPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.9, 0.16), trussSteelMat);
          frontPost.position.set(px, 2.1, -2.15);
          gsGroup.add(frontPost);
        }
      }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.18, 5.6), canopyMat);
      roof.position.set(0, 4.55, 0.1);
      roof.rotation.x = 0.14;
      roof.castShadow = true;
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.56, 0.14), sponsorMats[gIdx % sponsorMats.length]);
      fascia.position.set(0, 4.18, -2.55);
      gsGroup.add(roof, fascia);

      const roadYaw = Math.atan2(gst.tx, gst.tz);
      gsGroup.position.set(gx, gy, gz);
      gsGroup.rotation.y = roadYaw + (cand.side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
      this.stageGroup.add(gsGroup);
      gsGroup.updateMatrixWorld(true);

      // Register grandstand corner & front edge hitboxes
      for (const [cx0, cz0] of [[-5.4, -2.2], [0, -2.2], [5.4, -2.2], [-5.4, 2.2], [5.4, 2.2]]) {
        cornerLocal.set(cx0, 0, cz0);
        gsGroup.localToWorld(cornerLocal);
        this._addHitbox(cornerLocal.x, cornerLocal.z, 0.85, 0.85, 'post');
      }
    }

    if (crowdPositions.length > 0) {
      const torsoGeo = new THREE.CapsuleGeometry(0.18, 0.42, 4, 6);
      torsoGeo.translate(0, 0.44, 0);
      const headGeo = new THREE.SphereGeometry(0.13, 6, 6);
      headGeo.translate(0, 0.88, 0);
      const bodyInst = new THREE.InstancedMesh(torsoGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), crowdPositions.length);
      const headInst = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.78 }), crowdPositions.length);
      const wp = new THREE.Vector3();
      for (let i = 0; i < crowdPositions.length; i++) {
        const cp = crowdPositions[i];
        wp.copy(cp.localPt);
        cp.gsGroup.localToWorld(wp);
        dummy.position.copy(wp);
        dummy.rotation.set(0, propRng() * Math.PI * 2, 0);
        dummy.scale.set(cp.scale, cp.scale, cp.scale);
        dummy.updateMatrix();
        bodyInst.setMatrixAt(i, dummy.matrix);
        headInst.setMatrixAt(i, dummy.matrix);
        bodyInst.setColorAt(i, crowdColors[i % crowdColors.length]);
      }
      bodyInst.instanceMatrix.needsUpdate = true;
      headInst.instanceMatrix.needsUpdate = true;
      if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
      this.stageGroup.add(bodyInst, headInst);
    }

    // 3. Stacked Red/White Rubber Tire Barriers along outer apexes of sharp corners (|curvature| > 0.017)
    const tireBarrierCoords = [];
    for (let i = 10; i < this._finishIdx - 6; i += 2) {
      const st = this.stations[i];
      if (getZoneKind(i) === 'bridge' || Math.abs(st.curvature) <= 0.017) continue;
      const out = st.curvature > 0 ? -1 : 1;
      const offW = st.halfW + 0.90;
      const tx = st.pos.x + st.lx * out * offW;
      const tz = st.pos.z + st.lz * out * offW;
      const clear = isClearOfRoad(tx, tz, 0.72, st);
      if (!clear || getZoneKind(clear.st.idx) === 'bridge') continue;
      const ty = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
      const stackH = (i % 4 === 0) ? 3 : 2;
      const isRed = ((i / 2) | 0) % 2 === 0;
      this._addHitbox(tx, tz, 0.80, 0.45, 'tire');
      for (let s = 0; s < stackH; s++) {
        tireBarrierCoords.push({ x: tx, y: ty + 0.14 + s * 0.27, z: tz, isRed: s % 2 === 0 ? isRed : !isRed });
      }
    }
    if (tireBarrierCoords.length > 0) {
      const barrierTireGeo = new THREE.TorusGeometry(0.32, 0.14, 8, 14);
      barrierTireGeo.rotateX(Math.PI * 0.5);
      const barrierTires = new THREE.InstancedMesh(
        barrierTireGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
        tireBarrierCoords.length
      );
      barrierTires.castShadow = true;
      barrierTires.receiveShadow = true;
      const tireRed = new THREE.Color(0xdc2626);
      const tireWhite = new THREE.Color(0xf8fafc);
      for (let i = 0; i < tireBarrierCoords.length; i++) {
        const tb = tireBarrierCoords[i];
        dummy.position.set(tb.x, tb.y, tb.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        barrierTires.setMatrixAt(i, dummy.matrix);
        barrierTires.setColorAt(i, tb.isRed ? tireRed : tireWhite);
      }
      barrierTires.instanceMatrix.needsUpdate = true;
      if (barrierTires.instanceColor) barrierTires.instanceColor.needsUpdate = true;
      this.stageGroup.add(barrierTires);
    }

    // 4. ~160 Crisp Trackside Sponsor Ad Boards scaled across the 12 km stage at st.halfW + 0.75 m
    const adLegGeo = new THREE.BoxGeometry(0.08, 0.95, 0.08);
    const adPanelGeo = new THREE.BoxGeometry(2.6, 0.85, 0.10);
    const adStep = Math.max(12, Math.floor((this._finishIdx - 16) / 160));
    let adCount = 0;
    for (let i = 8; i < this._finishIdx - 8 && adCount < 168; i += adStep) {
      const st = this.stations[i];
      if (getZoneKind(i) === 'bridge') continue;
      if (Math.abs(st.curvature) > 0.015 && i > 30 && i < this._finishIdx - 30) continue;
      const side = (adCount % 2 === 0) ? 1 : -1;
      const offW = st.halfW + 0.75;
      const ax = st.pos.x + st.lx * side * offW;
      const az = st.pos.z + st.lz * side * offW;
      const clear = isClearOfRoad(ax, az, 0.65, st);
      if (!clear || getZoneKind(clear.st.idx) === 'bridge') continue;
      const ay = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
      const boardGrp = new THREE.Group();
      const postL = new THREE.Mesh(adLegGeo, trussSteelMat);
      postL.position.set(-0.95, 0.45, 0);
      const postR = new THREE.Mesh(adLegGeo, trussSteelMat);
      postR.position.set(0.95, 0.45, 0);
      const panel = new THREE.Mesh(adPanelGeo, sponsorMats[adCount % sponsorMats.length]);
      panel.position.y = 0.56;
      panel.castShadow = true;
      boardGrp.add(postL, postR, panel);
      boardGrp.position.set(ax, ay, az);
      boardGrp.rotation.y = Math.atan2(st.tx, st.tz) + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
      this.stageGroup.add(boardGrp);
      adCount++;
    }

    // 5. Real Elevated Bridges Over Rivers / Gorges (2 Bridge Zones)
    this._buildRiverBridges(def, bridgeWaterLevels, isWinter);

    // 6. Country-Authentic Villages, Landmarks, Spectators & Rally Banners (3 Village Zones)
    this._buildCountryVillages(
      def,
      villageCenters,
      villageHalf,
      standCandidates,
      getZoneKind,
      isClearOfRoad,
      embankmentY,
      crowdColors,
      propRng
    );

    // Prepare reusable per-obstacle collision deduplication stamp array
    this._hitboxStamp = new Int32Array(this._hitboxes.length);
    this._hitboxStampId = 0;
  }

  _buildRiverBridges(def, bridgeWaterLevels, isWinter) {
    const id = def.id || 'finland';
    const bridgeStyle = (id === 'montecarlo' || id === 'acropolis')
      ? 'stone_arch'
      : (id === 'japan' || id === 'argentina')
        ? 'steel_truss'
        : id === 'kenya'
          ? 'bailey'
          : 'timber_concrete';

    const waterMat = id === 'sweden'
      ? new THREE.MeshPhysicalMaterial({
          color: 0xb8dcf0, roughness: 0.14, metalness: 0.12,
          clearcoat: 0.75, clearcoatRoughness: 0.12, envMapIntensity: 1.35,
        })
      : id === 'kenya'
        ? new THREE.MeshPhysicalMaterial({
            color: 0x7c5633, roughness: 0.18, metalness: 0.08,
            clearcoat: 0.45, clearcoatRoughness: 0.16, envMapIntensity: 1.1,
          })
        : new THREE.MeshPhysicalMaterial({
            color: 0x165b73, roughness: 0.15, metalness: 0.10,
            clearcoat: 0.85, clearcoatRoughness: 0.10, envMapIntensity: 1.45,
          });

    const deckMat = new THREE.MeshStandardMaterial({
      color: bridgeStyle === 'stone_arch' ? (id === 'acropolis' ? 0xd2cabd : 0x8d8578) : 0x646e78,
      roughness: 0.88,
      metalness: bridgeStyle === 'steel_truss' ? 0.35 : 0.06,
      side: THREE.DoubleSide,
    });
    const pierMat = new THREE.MeshStandardMaterial({
      color: bridgeStyle === 'stone_arch' ? (id === 'acropolis' ? 0xc8bfae : 0x7d7569) : 0x5c646e,
      roughness: 0.90,
    });
    const wallMat = bridgeStyle === 'stone_arch'
      ? new THREE.MeshStandardMaterial({ color: id === 'acropolis' ? 0xe5dfd3 : 0x999083, roughness: 0.86, side: THREE.DoubleSide })
      : bridgeStyle === 'steel_truss'
        ? new THREE.MeshStandardMaterial({ color: id === 'japan' ? 0x3b5978 : 0x56616d, metalness: 0.58, roughness: 0.36, side: THREE.DoubleSide })
        : bridgeStyle === 'bailey'
          ? new THREE.MeshStandardMaterial({ color: 0x555246, metalness: 0.48, roughness: 0.52, side: THREE.DoubleSide })
          : new THREE.MeshStandardMaterial({ color: isWinter ? 0x8a8278 : 0x6e4e32, roughness: 0.88, side: THREE.DoubleSide });
    const curbMat = new THREE.MeshStandardMaterial({
      color: isWinter ? 0xdbe6f0 : (bridgeStyle === 'bailey' ? 0x66492d : 0x94a3b8),
      roughness: 0.84,
      side: THREE.DoubleSide,
    });
    const bankMat = new THREE.MeshStandardMaterial({
      color: isWinter ? 0xe4edf5 : 0x5c5144,
      roughness: 0.94,
    });

    const waterGeo = new THREE.PlaneGeometry(140, 45);
    waterGeo.rotateX(-Math.PI * 0.5);
    const bankGeo = new THREE.BoxGeometry(140, 0.35, 3.2);
    const pierColGeo = new THREE.BoxGeometry(1.15, 1, 1.35);
    const pierFootGeo = new THREE.BoxGeometry(1.65, 1.1, 1.85);
    const postGeo = bridgeStyle === 'steel_truss'
      ? new THREE.BoxGeometry(0.18, 2.55, 0.18)
      : bridgeStyle === 'bailey'
        ? new THREE.BoxGeometry(0.15, 1.45, 0.15)
        : new THREE.BoxGeometry(0.18, 1.05, 0.18);
    const snowCapMat = isWinter ? new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.72 }) : null;

    for (let b = 0; b < bridgeWaterLevels.length; b++) {
      const bw = bridgeWaterLevels[b];
      const cSt = this.stations[bw.bc];
      const riverYaw = Math.atan2(cSt.tx, cSt.tz);

      // Broad 140 m × 45 m reflective river / ice / savanna river plane
      const waterMesh = new THREE.Mesh(waterGeo, waterMat);
      waterMesh.position.set(cSt.pos.x, bw.waterY, cSt.pos.z);
      waterMesh.rotation.y = riverYaw;
      waterMesh.receiveShadow = true;
      this.stageGroup.add(waterMesh);

      // Riverbank strips at ±22.2 m along the river channel
      for (const bSide of [-1, 1]) {
        const bank = new THREE.Mesh(bankGeo, bankMat);
        bank.position.set(cSt.pos.x + cSt.tx * bSide * 22.2, bw.waterY + 0.06, cSt.pos.z + cSt.tz * bSide * 22.2);
        bank.rotation.y = riverYaw;
        this.stageGroup.add(bank);
      }

      // Under-deck girder soffit + side curbs + solid parapet walls/trusses + hitboxes
      const deckPos = [], deckIdx = [];
      let dv = 0;
      const wallPos = [], wallIdx = [];
      let wv = 0;
      const curbPos = [], curbIdx = [];
      let cv = 0;

      const pushQuad = (arr, idxArr, baseV, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz) => {
        arr.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
        idxArr.push(baseV, baseV + 1, baseV + 2, baseV + 1, baseV + 3, baseV + 2);
        return baseV + 4;
      };

      const prevEdge = { [-1]: null, [1]: null };
      for (let i = bw.lo; i <= bw.hi; i++) {
        const st = this.stations[i];
        const hw = st.halfW + 0.56;
        const bankH = st.halfW * st.camber;
        const yL = st.height - bankH - 0.02;
        const yR = st.height + bankH - 0.02;
        const lx = st.pos.x + st.lx * hw, lz = st.pos.z + st.lz * hw;
        const rx = st.pos.x - st.lx * hw, rz = st.pos.z - st.lz * hw;

        deckPos.push(lx, yL - 0.52, lz, rx, yR - 0.52, rz, lx, yL, lz, rx, yR, rz);
        if (i < bw.hi) {
          const b0 = dv;
          const b1 = dv + 4;
          // Left fascia, right fascia, bottom soffit
          deckIdx.push(b0, b1, b0 + 2, b1, b1 + 2, b0 + 2);
          deckIdx.push(b0 + 1, b0 + 3, b1 + 1, b1 + 1, b0 + 3, b1 + 3);
          deckIdx.push(b0, b0 + 1, b1, b0 + 1, b1 + 1, b1);
        }
        dv += 4;

        for (const side of [-1, 1]) {
          const pOff = st.halfW + 0.45;
          const px = st.pos.x + st.lx * side * pOff;
          const pz = st.pos.z + st.lz * side * pOff;
          const py = st.height - side * st.halfW * st.camber + 0.02;
          const sYaw = Math.atan2(st.tx, st.tz);

          // Solid collision hitbox for every bridge station parapet
          this._addHitbox(px, pz, 0.44, 0.80, 'post');

          // Vertical posts / truss uprights
          if (bridgeStyle !== 'stone_arch' || i === bw.lo || i === bw.hi || (i - bw.lo) % 3 === 0) {
            const pH = bridgeStyle === 'steel_truss' ? 2.55 : bridgeStyle === 'bailey' ? 1.45 : 1.05;
            const post = new THREE.Mesh(postGeo, bridgeStyle === 'stone_arch' ? curbMat : wallMat);
            post.position.set(px, py + pH * 0.5, pz);
            post.rotation.y = sYaw;
            post.castShadow = true;
            this.stageGroup.add(post);

            if (snowCapMat && bridgeStyle === 'timber_concrete') {
              const cap = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.22), snowCapMat);
              cap.position.set(px, py + pH + 0.03, pz);
              cap.rotation.y = sYaw;
              this.stageGroup.add(cap);
            }
          }

          const pe = prevEdge[side];
          if (pe) {
            const segLen = Math.hypot(px - pe.x, py - pe.y, pz - pe.z);
            if (segLen > 0.3 && segLen < 12) {
              // Continuous curb plinth along bridge edge
              cv = pushQuad(curbPos, curbIdx, cv, pe.x, pe.y - 0.05, pe.z, px, py - 0.05, pz, pe.x, pe.y + 0.30, pe.z, px, py + 0.30, pz);

              if (bridgeStyle === 'stone_arch') {
                // Solid stone masonry parapet wall (outer + inner faces + top coping)
                const nx = st.lx * side * 0.19;
                const nz = st.lz * side * 0.19;
                wv = pushQuad(wallPos, wallIdx, wv, pe.x - nx, pe.y, pe.z - nz, px - nx, py, pz - nz, pe.x - nx, pe.y + 0.94, pe.z - nz, px - nx, py + 0.94, pz - nz);
                wv = pushQuad(wallPos, wallIdx, wv, pe.x + nx, pe.y, pe.z + nz, px + nx, py, pz + nz, pe.x + nx, pe.y + 0.94, pe.z + nz, px + nx, py + 0.94, pz + nz);
                wv = pushQuad(wallPos, wallIdx, wv, pe.x - nx, pe.y + 0.94, pe.z - nz, px - nx, py + 0.94, pz - nz, pe.x + nx, pe.y + 0.94, pe.z + nz, px + nx, py + 0.94, pz + nz);
              } else if (bridgeStyle === 'steel_truss') {
                // Bottom & top chord + Warren diagonal strut
                wv = pushQuad(wallPos, wallIdx, wv, pe.x, pe.y + 0.42, pe.z, px, py + 0.42, pz, pe.x, pe.y + 0.62, pe.z, px, py + 0.62, pz);
                wv = pushQuad(wallPos, wallIdx, wv, pe.x, pe.y + 2.38, pe.z, px, py + 2.38, pz, pe.x, pe.y + 2.58, pe.z, px, py + 2.58, pz);
                const diagLen = Math.hypot(segLen, 1.95);
                const diag = new THREE.Mesh(new THREE.BoxGeometry(0.11, diagLen, 0.11), wallMat);
                diag.position.set((pe.x + px) * 0.5, (pe.y + py) * 0.5 + 1.48, (pe.z + pz) * 0.5);
                diag.rotation.order = 'YXZ';
                diag.rotation.y = sYaw;
                diag.rotation.x = ((i % 2 === 0) ? 1 : -1) * Math.atan2(segLen, 1.95);
                this.stageGroup.add(diag);
              } else if (bridgeStyle === 'bailey') {
                // Timber Bailey side rails + X-brace panel struts
                wv = pushQuad(wallPos, wallIdx, wv, pe.x, pe.y + 0.55, pe.z, px, py + 0.55, pz, pe.x, pe.y + 0.72, pe.z, px, py + 0.72, pz);
                wv = pushQuad(wallPos, wallIdx, wv, pe.x, pe.y + 1.25, pe.z, px, py + 1.25, pz, pe.x, pe.y + 1.42, pe.z, px, py + 1.42, pz);
                const xLen = Math.hypot(segLen, 0.95);
                for (const dirSign of [-1, 1]) {
                  const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, xLen, 0.08), wallMat);
                  strut.position.set((pe.x + px) * 0.5, (pe.y + py) * 0.5 + 0.85, (pe.z + pz) * 0.5);
                  strut.rotation.order = 'YXZ';
                  strut.rotation.y = sYaw;
                  strut.rotation.x = dirSign * Math.atan2(segLen, 0.95);
                  this.stageGroup.add(strut);
                }
              } else {
                // Timber / concrete bridge double horizontal guard beams
                wv = pushQuad(wallPos, wallIdx, wv, pe.x, pe.y + 0.42, pe.z, px, py + 0.42, pz, pe.x, pe.y + 0.58, pe.z, px, py + 0.58, pz);
                wv = pushQuad(wallPos, wallIdx, wv, pe.x, pe.y + 0.80, pe.z, px, py + 0.80, pz, pe.x, pe.y + 0.96, pe.z, px, py + 0.96, pz);
              }
            }
          }
          prevEdge[side] = { x: px, y: py, z: pz };
        }

        // Overhead steel truss portal cross-braces (high above car & camera)
        if (bridgeStyle === 'steel_truss' && (i - bw.lo) % 3 === 0) {
          const brace = new THREE.Mesh(new THREE.BoxGeometry((st.halfW + 0.55) * 2, 0.18, 0.20), wallMat);
          brace.position.set(st.pos.x, st.height + 4.95, st.pos.z);
          brace.rotation.y = Math.atan2(st.tx, st.tz);
          this.stageGroup.add(brace);
          for (const side of [-1, 1]) {
            const upperLeg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.5, 0.16), wallMat);
            upperLeg.position.set(st.pos.x + st.lx * side * (st.halfW + 0.45), st.height + 3.75, st.pos.z + st.lz * side * (st.halfW + 0.45));
            upperLeg.rotation.y = Math.atan2(st.tx, st.tz);
            this.stageGroup.add(upperLeg);
          }
        }
      }

      if (deckIdx.length > 0) {
        const dGeo = new THREE.BufferGeometry();
        dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
        dGeo.setIndex(deckIdx);
        dGeo.computeVertexNormals();
        const dMesh = new THREE.Mesh(dGeo, deckMat);
        dMesh.castShadow = true;
        dMesh.receiveShadow = true;
        this.stageGroup.add(dMesh);
      }
      if (curbIdx.length > 0) {
        const cGeo = new THREE.BufferGeometry();
        cGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
        cGeo.setIndex(curbIdx);
        cGeo.computeVertexNormals();
        this.stageGroup.add(new THREE.Mesh(cGeo, curbMat));
      }
      if (wallIdx.length > 0) {
        const wGeo = new THREE.BufferGeometry();
        wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
        wGeo.setIndex(wallIdx);
        wGeo.computeVertexNormals();
        const wMesh = new THREE.Mesh(wGeo, wallMat);
        wMesh.castShadow = true;
        this.stageGroup.add(wMesh);
      }

      // Vertical bridge support piers descending from deck underside deep into river water
      const pierStep = Math.max(3, Math.floor((bw.hi - bw.lo) / 4));
      for (let pi = bw.lo + 2; pi <= bw.hi - 2; pi += pierStep) {
        const pst = this.stations[pi];
        const pYaw = Math.atan2(pst.tx, pst.tz);
        const pierTopY = pst.height - 0.35;
        const pierBotY = bw.waterY - 3.2;
        const pierH = Math.max(2.0, pierTopY - pierBotY);
        for (const side of [-1, 1]) {
          const px = pst.pos.x + pst.lx * side * (pst.halfW - 0.85);
          const pz = pst.pos.z + pst.lz * side * (pst.halfW - 0.85);
          const pier = new THREE.Mesh(pierColGeo, pierMat);
          pier.scale.set(1, pierH, 1);
          pier.position.set(px, pierBotY + pierH * 0.5, pz);
          pier.rotation.y = pYaw;
          pier.castShadow = true;
          this.stageGroup.add(pier);

          const foot = new THREE.Mesh(pierFootGeo, pierMat);
          foot.position.set(px, bw.waterY + 0.1, pz);
          foot.rotation.y = pYaw;
          this.stageGroup.add(foot);
        }
        // Horizontal pier cap beam tying the pair of piers under the deck
        const capBeam = new THREE.Mesh(new THREE.BoxGeometry(pst.halfW * 2 + 0.6, 0.55, 1.35), pierMat);
        capBeam.position.set(pst.pos.x, pst.height - 0.58, pst.pos.z);
        capBeam.rotation.y = pYaw;
        this.stageGroup.add(capBeam);
      }
    }
  }

  _buildCountryVillages(
    def,
    villageCenters,
    villageHalf,
    standCandidates,
    getZoneKind,
    isClearOfRoad,
    embankmentY,
    crowdColors,
    propRng
  ) {
    const id = def.id || 'finland';
    const isWinter = id === 'sweden' || def.surface === 'snow';
    const countryBannerNames = {
      finland: 'FINLAND // VILLAGE',
      sweden: 'SVERIGE // BY',
      montecarlo: 'MONTE CARLO',
      acropolis: 'ACROPOLIS',
      kenya: 'SAFARI KENYA',
      japan: 'JAPAN // MINKA',
      argentina: 'ARGENTINA',
      newzealand: 'NEW ZEALAND',
    };

    // Shared building geometries & country-themed materials
    const whiteTrimMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 });
    const darkRoofMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.88 });
    const snowRoofMat = new THREE.MeshStandardMaterial({ color: 0xeaf2f8, roughness: 0.72 });
    const terraRoofMat = new THREE.MeshStandardMaterial({ color: 0xb4532a, roughness: 0.86 });
    const tinRoofMat = new THREE.MeshStandardMaterial({ color: 0x7c8694, metalness: 0.45, roughness: 0.48 });
    const thatchRoofMat = new THREE.MeshStandardMaterial({ color: 0xbca26a, roughness: 0.96 });
    const woodDarkMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.90 });
    const woodPostMat = new THREE.MeshStandardMaterial({ color: 0x6b4c32, roughness: 0.90 });
    const stoneWallMat = new THREE.MeshStandardMaterial({ color: id === 'acropolis' ? 0xe6e1d6 : 0x78716c, roughness: 0.92 });
    const winWarmMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a, emissive: 0xffb347, emissiveIntensity: isWinter ? 0.82 : 0.48, roughness: 0.3,
    });
    const winDarkMat = new THREE.MeshStandardMaterial({ color: 0x172030, roughness: 0.4 });
    const cobaltBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.55 });
    const vermilionMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42 });
    const lanternMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a, emissive: 0xff8a2b, emissiveIntensity: 1.35, roughness: 0.4,
    });

    const faluRedMat = new THREE.MeshStandardMaterial({ color: 0x9e2a2b, roughness: 0.85 });
    const ochreNordicMat = new THREE.MeshStandardMaterial({ color: 0xd4a343, roughness: 0.84 });
    const monteStoneMat = new THREE.MeshStandardMaterial({ color: 0x9a8c7a, roughness: 0.92 });
    const monteOchreMat = new THREE.MeshStandardMaterial({ color: 0xd9b382, roughness: 0.86 });
    const kenyaMudMat = new THREE.MeshStandardMaterial({ color: 0xa35a34, roughness: 0.95 });
    const japanCedarMat = new THREE.MeshStandardMaterial({ color: 0x2c241e, roughness: 0.90 });
    const argentinaAdobeMat = new THREE.MeshStandardMaterial({ color: 0xc4a484, roughness: 0.92 });
    const nzWallMats = [
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.78 }),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.78 }),
      new THREE.MeshStandardMaterial({ color: 0x3b6e5c, roughness: 0.80 }),
    ];

    // Gable roof prism helper (width along X, length along Z, ridge height H)
    const makeGableGeo = (w, h, len) => {
      const s = new THREE.Shape();
      s.moveTo(-w * 0.5, 0);
      s.lineTo(w * 0.5, 0);
      s.lineTo(0, h);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
      g.translate(0, 0, -len * 0.5);
      return g;
    };
    const gableStdGeo = makeGableGeo(6.4, 1.85, 5.2);
    const gableWideGeo = makeGableGeo(7.6, 2.25, 5.8);
    const rondavelWallGeo = new THREE.CylinderGeometry(2.55, 2.68, 2.35, 14);
    const rondavelRoofGeo = new THREE.ConeGeometry(3.25, 1.95, 14);

    // Village rally banner material
    const bannerTex = makeSponsorTexture(countryBannerNames[id] || 'WRC VILLAGE', '#0f2966', '#ffffff', '#facc15');
    this._stageTextures.push(bannerTex);
    const villageBannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.45 });

    const placedBuildings = [];
    const spectatorPlacements = [];
    const olivePositions = [];
    const fernPositions = [];
    const stakePositions = [];

    const nearExistingBuilding = (bx, bz, minSep = 10.5) => {
      const minSep2 = minSep * minSep;
      for (let k = 0; k < placedBuildings.length; k++) {
        const pb = placedBuildings[k];
        if ((bx - pb.x) ** 2 + (bz - pb.z) ** 2 < minSep2) return true;
      }
      return false;
    };

    const nearGrandstand = (stIdx) => {
      for (let k = 0; k < standCandidates.length; k++) {
        if (Math.abs(stIdx - standCandidates[k].idx) < 5) return true;
      }
      return false;
    };

    const registerBoxHitbox = (grp, halfW, halfD) => {
      grp.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      const r = Math.max(1.35, Math.min(halfW, halfD) * 0.72);
      for (const lx of [-halfW * 0.52, 0, halfW * 0.52]) {
        wp.set(lx, 0, 0);
        grp.localToWorld(wp);
        this._addHitbox(wp.x, wp.z, r, 0.92, 'post');
      }
    };

    for (let vIdx = 0; vIdx < villageCenters.length; vIdx++) {
      const vc = villageCenters[vIdx];
      const vLo = Math.max(10, vc - villageHalf + 4);
      const vHi = Math.min(this._finishIdx - 10, vc + villageHalf - 4);

      // Village entrance & exit rally banners
      for (const bEnd of [vLo + 2, vHi - 2]) {
        const bst = this.stations[bEnd];
        const bSide = bEnd === vLo + 2 ? 1 : -1;
        const bOff = bst.halfW + 1.55;
        const bx = bst.pos.x + bst.lx * bSide * bOff;
        const bz = bst.pos.z + bst.lz * bSide * bOff;
        const clear = isClearOfRoad(bx, bz, 1.2, bst);
        if (clear) {
          const by = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
          const bg = new THREE.Group();
          for (const px of [-1.25, 1.25]) {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.6, 0.10), woodPostMat);
            p.position.set(px, 0.8, 0);
            bg.add(p);
          }
          const panel = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.92, 0.10), villageBannerMat);
          panel.position.y = 1.28;
          panel.castShadow = true;
          bg.add(panel);
          bg.position.set(bx, by, bz);
          bg.rotation.y = Math.atan2(bst.tx, bst.tz) + (bSide > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
          this.stageGroup.add(bg);
        }
      }

      // Finland lakeside meadow pond in the 2nd village clearing
      if (id === 'finland' && vIdx === 1) {
        const lst = this.stations[vc];
        const lSide = 1;
        const lLat = lst.halfW + 22.0;
        const lx = lst.pos.x + lst.lx * lSide * lLat;
        const lz = lst.pos.z + lst.lz * lSide * lLat;
        const clear = isClearOfRoad(lx, lz, 13.0, lst);
        if (clear) {
          const ly = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) + 0.08;
          const pond = new THREE.Mesh(
            new THREE.CircleGeometry(11.5, 24),
            new THREE.MeshPhysicalMaterial({ color: 0x1a5f7a, roughness: 0.14, metalness: 0.10, clearcoat: 0.82 })
          );
          pond.rotation.x = -Math.PI * 0.5;
          pond.position.set(lx, ly, lz);
          this.stageGroup.add(pond);
        }
      }

      // Sweden orange snow-stakes (snökäppar) along village road edges
      if (id === 'sweden') {
        for (let si = vLo; si <= vHi; si += 4) {
          const sst = this.stations[si];
          for (const side of [-1, 1]) {
            const sx = sst.pos.x + sst.lx * side * (sst.halfW + 1.15);
            const sz = sst.pos.z + sst.lz * side * (sst.halfW + 1.15);
            const clear = isClearOfRoad(sx, sz, 0.7, sst);
            if (!clear) continue;
            const sy = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx);
            stakePositions.push({ x: sx, y: sy, z: sz });
          }
        }
      }

      // Japan iconic vermilion-red Torii shrine gate beside the village road
      if (id === 'japan') {
        const tst = this.stations[vc];
        const tSide = (vIdx % 2 === 0) ? 1 : -1;
        const tOff = tst.halfW + 5.2;
        const tx = tst.pos.x + tst.lx * tSide * tOff;
        const tz = tst.pos.z + tst.lz * tSide * tOff;
        const clear = isClearOfRoad(tx, tz, 3.6, tst);
        if (clear) {
          const ty = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) - 0.05;
          const torii = new THREE.Group();
          for (const px of [-1.45, 1.45]) {
            const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.45, 10), darkRoofMat);
            base.position.set(px, 0.22, 0);
            const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 4.3, 12), vermilionMat);
            col.position.set(px, 2.35, 0);
            col.castShadow = true;
            torii.add(base, col);
          }
          const nuki = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.22, 0.20), vermilionMat);
          nuki.position.set(0, 3.65, 0);
          const kasagi = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.28, 0.36), vermilionMat);
          kasagi.position.set(0, 4.52, 0);
          kasagi.castShadow = true;
          const kasagiCap = new THREE.Mesh(new THREE.BoxGeometry(4.85, 0.14, 0.40), darkRoofMat);
          kasagiCap.position.set(0, 4.70, 0);
          const gakuzuka = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.22), vermilionMat);
          gakuzuka.position.set(0, 4.08, 0);
          torii.add(nuki, kasagi, kasagiCap, gakuzuka);
          torii.position.set(tx, ty, tz);
          torii.rotation.y = Math.atan2(clear.st.tx, clear.st.tz) + (tSide > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
          this.stageGroup.add(torii);
          placedBuildings.push({ x: tx, z: tz });
          registerBoxHitbox(torii, 2.0, 0.6);
        }
      }

      // Buildings, yard fences/walls & courtyard props on alternating sides along the village
      let bIdx = 0;
      for (let i = vLo; i <= vHi; i += 5) {
        const st = this.stations[i];
        if (nearGrandstand(i)) continue;
        const side = (bIdx % 2 === 0) ? 1 : -1;
        const latOff = st.halfW + 5.6 + propRng() * 6.8;
        const bx = st.pos.x + st.lx * side * latOff;
        const bz = st.pos.z + st.lz * side * latOff;
        const clear = isClearOfRoad(bx, bz, 3.6, st);
        if (!clear || getZoneKind(clear.st.idx) !== 'village' || nearExistingBuilding(bx, bz)) {
          bIdx++;
          continue;
        }
        const by = embankmentY(clear.st.height, clear.latDist, clear.st.halfW, clear.st.idx) - 0.08;
        const roadYaw = Math.atan2(clear.st.tx, clear.st.tz) + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);

        const house = new THREE.Group();
        let hitW = 3.0;
        let hitD = 2.4;

        if (id === 'finland' || id === 'sweden') {
          const isBarn = (bIdx % 3 === 1);
          const w = isBarn ? 6.8 : 5.6;
          const h = isBarn ? 3.5 : 3.0;
          const d = isBarn ? 5.0 : 4.4;
          hitW = w * 0.5;
          hitD = d * 0.5;
          const wallM = (id === 'finland' && !isBarn && bIdx % 2 === 1) ? ochreNordicMat : faluRedMat;
          const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallM);
          body.position.y = h * 0.5;
          body.castShadow = true;
          body.receiveShadow = true;
          house.add(body);

          // Crisp white corner trim ("vita knutar")
          const trimGeo = new THREE.BoxGeometry(0.18, h, 0.18);
          for (const cx of [-w * 0.5 + 0.06, w * 0.5 - 0.06]) {
            for (const cz of [-d * 0.5 + 0.06, d * 0.5 - 0.06]) {
              const trim = new THREE.Mesh(trimGeo, whiteTrimMat);
              trim.position.set(cx, h * 0.5, cz);
              house.add(trim);
            }
          }
          // Pitched gable roof (snow-covered in Sweden, dark slate in Finland)
          const roofM = id === 'sweden' ? snowRoofMat : darkRoofMat;
          const roof = new THREE.Mesh(isBarn ? gableWideGeo : gableStdGeo, roofM);
          roof.position.y = h - 0.05;
          roof.rotation.y = Math.PI * 0.5;
          roof.castShadow = true;
          house.add(roof);
          if (id === 'sweden') {
            const eaves = new THREE.Mesh(new THREE.BoxGeometry(d + 0.5, 0.14, w + 0.5), darkRoofMat);
            eaves.position.y = h - 0.04;
            house.add(eaves);
          }

          // Warm lit front windows + door
          for (const wx of [-w * 0.28, w * 0.28]) {
            const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.92, 0.12), whiteTrimMat);
            winFrame.position.set(wx, h * 0.52, -d * 0.5 - 0.03);
            const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.72, 0.14), winWarmMat);
            winGlass.position.set(wx, h * 0.52, -d * 0.5 - 0.04);
            house.add(winFrame, winGlass);
          }
          const door = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.85, 0.12), whiteTrimMat);
          door.position.set(0, 0.95, -d * 0.5 - 0.03);
          const chim = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.1, 0.55), stoneWallMat);
          chim.position.set(w * 0.22, h + 1.2, 0);
          house.add(door, chim);
        } else if (id === 'montecarlo') {
          const w = 5.4, h = 4.6 + (bIdx % 2) * 1.1, d = 4.6;
          hitW = w * 0.5; hitD = d * 0.5;
          const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bIdx % 2 === 0 ? monteOchreMat : monteStoneMat);
          body.position.y = h * 0.5;
          body.castShadow = true;
          body.receiveShadow = true;
          const roof = new THREE.Mesh(gableStdGeo, terraRoofMat);
          roof.position.y = h - 0.05;
          roof.rotation.y = Math.PI * 0.5;
          roof.castShadow = true;
          house.add(body, roof);
          for (const floorY of [1.5, 3.3]) {
            if (floorY > h - 0.6) continue;
            for (const wx of [-1.45, 1.45]) {
              const wPane = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.95, 0.10), winWarmMat);
              wPane.position.set(wx, floorY, -d * 0.5 - 0.03);
              const shutter = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.98, 0.08), woodDarkMat);
              shutter.position.set(wx, floorY, -d * 0.5 - 0.01);
              house.add(shutter, wPane);
            }
          }
        } else if (id === 'acropolis') {
          const w = 5.4, h = 3.5 + (bIdx % 2) * 0.6, d = 4.5;
          hitW = w * 0.5; hitD = d * 0.5;
          const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), whiteTrimMat);
          body.position.y = h * 0.5;
          body.castShadow = true;
          body.receiveShadow = true;
          house.add(body);
          if (bIdx % 3 === 0) {
            const terraRoof = new THREE.Mesh(gableStdGeo, terraRoofMat);
            terraRoof.position.y = h - 0.05;
            terraRoof.rotation.y = Math.PI * 0.5;
            house.add(terraRoof);
          } else {
            const parapet = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.24, d + 0.16), cobaltBlueMat);
            parapet.position.y = h + 0.08;
            house.add(parapet);
          }
          const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.95, 0.12), cobaltBlueMat);
          door.position.set(0, 0.98, -d * 0.5 - 0.03);
          house.add(door);
          for (const wx of [-1.55, 1.55]) {
            const sh = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.94, 0.10), cobaltBlueMat);
            sh.position.set(wx, h * 0.58, -d * 0.5 - 0.02);
            const pane = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.12), winDarkMat);
            pane.position.set(wx, h * 0.58, -d * 0.5 - 0.03);
            house.add(sh, pane);
          }
          if (bIdx % 2 === 0) {
            olivePositions.push({ x: bx - clear.st.tx * 4.2, y: by, z: bz - clear.st.tz * 4.2, s: 0.72 + propRng() * 0.28 });
          }
        } else if (id === 'kenya') {
          if (bIdx % 3 === 1) {
            // Corrugated-tin roadside market stall / duka
            const w = 4.8, h = 2.6, d = 3.4;
            hitW = w * 0.5; hitD = d * 0.5;
            const stallCol = bIdx % 2 === 0 ? ochreNordicMat : cobaltBlueMat;
            const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stallCol);
            body.position.y = h * 0.5;
            body.castShadow = true;
            const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, 0.12, d + 1.4), tinRoofMat);
            roof.position.set(0, h + 0.16, -0.35);
            roof.rotation.x = 0.14;
            roof.castShadow = true;
            house.add(body, roof);
            for (const px of [-w * 0.44, w * 0.44]) {
              const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, h + 0.1, 6), woodPostMat);
              post.position.set(px, h * 0.5, -d * 0.5 - 0.75);
              house.add(post);
            }
          } else {
            // Authentic East African circular mud-brick rondavel hut with conical thatched roof
            hitW = 2.7; hitD = 2.7;
            const wall = new THREE.Mesh(rondavelWallGeo, kenyaMudMat);
            wall.position.y = 1.18;
            wall.castShadow = true;
            wall.receiveShadow = true;
            const thatch = new THREE.Mesh(rondavelRoofGeo, thatchRoofMat);
            thatch.position.y = 3.25;
            thatch.castShadow = true;
            const door = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.65, 0.35), woodDarkMat);
            door.position.set(0, 0.84, -2.52);
            house.add(wall, thatch, door);
          }
        } else if (id === 'japan') {
          // Traditional Japanese Minka mountain house with dark cedar, white plaster, kawara slate roof & hanging lanterns
          const w = 6.0, h = 3.4, d = 4.8;
          hitW = w * 0.5; hitD = d * 0.5;
          const lower = new THREE.Mesh(new THREE.BoxGeometry(w, 1.85, d), japanCedarMat);
          lower.position.y = 0.92;
          lower.castShadow = true;
          const upper = new THREE.Mesh(new THREE.BoxGeometry(w - 0.16, 1.55, d - 0.16), whiteTrimMat);
          upper.position.y = 2.62;
          const roof = new THREE.Mesh(gableWideGeo, darkRoofMat);
          roof.scale.set(0.92, 0.92, 0.96);
          roof.position.y = h - 0.1;
          roof.rotation.y = Math.PI * 0.5;
          roof.castShadow = true;
          const ridge = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.24, 0.28), darkRoofMat);
          ridge.position.y = h + 1.92;
          const shoji = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.25, 0.10), winWarmMat);
          shoji.position.set(0, 1.0, -d * 0.5 - 0.03);
          house.add(lower, upper, roof, ridge, shoji);

          for (const lx of [-1.8, 1.8]) {
            const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), lanternMat);
            lantern.scale.set(0.85, 1.25, 0.85);
            lantern.position.set(lx, 2.25, -d * 0.5 - 0.38);
            house.add(lantern);
          }
        } else if (id === 'argentina') {
          const w = 6.2, h = 3.1, d = 4.6;
          hitW = w * 0.5; hitD = d * 0.5;
          const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), argentinaAdobeMat);
          body.position.y = h * 0.5;
          body.castShadow = true;
          const roof = new THREE.Mesh(gableStdGeo, bIdx % 2 === 0 ? terraRoofMat : tinRoofMat);
          roof.position.y = h - 0.05;
          roof.rotation.y = Math.PI * 0.5;
          roof.castShadow = true;
          const verandaRoof = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, 1.4), terraRoofMat);
          verandaRoof.position.set(0, 2.25, -d * 0.5 - 0.65);
          verandaRoof.rotation.x = 0.16;
          house.add(body, roof, verandaRoof);
          for (const px of [-2.6, 0, 2.6]) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.25, 0.16), woodPostMat);
            post.position.set(px, 1.12, -d * 0.5 - 1.22);
            house.add(post);
          }
          const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.85, 0.12), woodDarkMat);
          door.position.set(0, 0.94, -d * 0.5 - 0.03);
          house.add(door);
        } else {
          // newzealand: Painted wooden weatherboard cottage with corrugated iron roof & white sheep-paddock fence
          const w = 5.8, h = 3.0, d = 4.4;
          hitW = w * 0.5; hitD = d * 0.5;
          const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), nzWallMats[bIdx % nzWallMats.length]);
          body.position.y = h * 0.5;
          body.castShadow = true;
          const roof = new THREE.Mesh(gableStdGeo, bIdx % 2 === 0 ? tinRoofMat : terraRoofMat);
          roof.position.y = h - 0.05;
          roof.rotation.y = Math.PI * 0.5;
          roof.castShadow = true;
          const veranda = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, 1.25), tinRoofMat);
          veranda.position.set(0, 2.28, -d * 0.5 - 0.58);
          veranda.rotation.x = 0.15;
          house.add(body, roof, veranda);
          for (const wx of [-1.7, 1.7]) {
            const wF = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.90, 0.10), whiteTrimMat);
            wF.position.set(wx, 1.55, -d * 0.5 - 0.03);
            const wG = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.70, 0.12), winWarmMat);
            wG.position.set(wx, 1.55, -d * 0.5 - 0.04);
            house.add(wF, wG);
          }
          fernPositions.push({ x: bx - clear.st.tx * 3.8, y: by, z: bz - clear.st.tz * 3.8 });
        }

        house.position.set(bx, by, bz);
        house.rotation.y = roadYaw + (propRng() - 0.5) * 0.12;
        this.stageGroup.add(house);
        placedBuildings.push({ x: bx, z: bz });
        registerBoxHitbox(house, hitW, hitD);

        // Yard fence / stone wall along the road edge in front of the house
        const fOff = clear.st.halfW + 2.75;
        const fx = clear.st.pos.x + clear.st.lx * side * fOff;
        const fz = clear.st.pos.z + clear.st.lz * side * fOff;
        const fClear = isClearOfRoad(fx, fz, 1.6, clear.st);
        if (fClear) {
          const fy = embankmentY(fClear.st.height, fClear.latDist, fClear.st.halfW, fClear.st.idx);
          const fenceGrp = new THREE.Group();
          if (id === 'montecarlo' || id === 'acropolis' || id === 'argentina') {
            const wall = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.82, 0.34), stoneWallMat);
            wall.position.y = 0.41;
            wall.castShadow = true;
            fenceGrp.add(wall);
            if (id === 'montecarlo') {
              const lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 3.2, 7), woodDarkMat);
              lampPost.position.set(2.5, 1.6, 0);
              const lampHead = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), lanternMat);
              lampHead.position.set(2.5, 3.25, 0);
              fenceGrp.add(lampPost, lampHead);
            }
          } else {
            const fMat = (id === 'newzealand' || id === 'finland') ? whiteTrimMat : woodPostMat;
            for (const px of [-2.6, -0.85, 0.85, 2.6]) {
              const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.92, 0.10), fMat);
              post.position.set(px, 0.46, 0);
              fenceGrp.add(post);
            }
            for (const ry of [0.35, 0.72]) {
              const rail = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.08, 0.06), fMat);
              rail.position.set(0, ry, 0);
              fenceGrp.add(rail);
            }
          }
          fenceGrp.position.set(fx, fy, fz);
          fenceGrp.rotation.y = roadYaw;
          this.stageGroup.add(fenceGrp);
        }

        // Village spectator clusters cheering near select houses
        if (bIdx % 2 === 0) {
          const spOff = clear.st.halfW + 1.85;
          const baseSx = clear.st.pos.x + clear.st.lx * side * spOff;
          const baseSz = clear.st.pos.z + clear.st.lz * side * spOff;
          const sClear = isClearOfRoad(baseSx, baseSz, 1.2, clear.st);
          if (sClear) {
            const sy = embankmentY(sClear.st.height, sClear.latDist, sClear.st.halfW, sClear.st.idx);
            const count = 4 + (bIdx % 3);
            for (let sp = 0; sp < count; sp++) {
              const along = (sp - (count - 1) * 0.5) * 0.95 + (propRng() - 0.5) * 0.2;
              const latJ = (propRng() - 0.5) * 0.45;
              spectatorPlacements.push({
                x: baseSx + clear.st.tx * along + clear.st.lx * side * latJ,
                y: sy,
                z: baseSz + clear.st.tz * along + clear.st.lz * side * latJ,
                yaw: roadYaw + (propRng() - 0.5) * 0.5,
                scale: 0.88 + propRng() * 0.22,
              });
            }
          }
        }
        bIdx++;
      }
    }

    // Batch village spectator clusters into 2 fast InstancedMeshes
    if (spectatorPlacements.length > 0) {
      const torsoGeo = new THREE.CapsuleGeometry(0.18, 0.42, 4, 6);
      torsoGeo.translate(0, 0.44, 0);
      const headGeo = new THREE.SphereGeometry(0.13, 6, 6);
      headGeo.translate(0, 0.88, 0);
      const vBodyInst = new THREE.InstancedMesh(torsoGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), spectatorPlacements.length);
      const vHeadInst = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: id === 'kenya' ? 0x6f4528 : 0xf1c27d, roughness: 0.78 }), spectatorPlacements.length);
      const sd = new THREE.Object3D();
      for (let i = 0; i < spectatorPlacements.length; i++) {
        const sp = spectatorPlacements[i];
        sd.position.set(sp.x, sp.y, sp.z);
        sd.rotation.set(0, sp.yaw, 0);
        sd.scale.set(sp.scale, sp.scale, sp.scale);
        sd.updateMatrix();
        vBodyInst.setMatrixAt(i, sd.matrix);
        vHeadInst.setMatrixAt(i, sd.matrix);
        vBodyInst.setColorAt(i, crowdColors[i % crowdColors.length]);
      }
      vBodyInst.instanceMatrix.needsUpdate = true;
      vHeadInst.instanceMatrix.needsUpdate = true;
      if (vBodyInst.instanceColor) vBodyInst.instanceColor.needsUpdate = true;
      this.stageGroup.add(vBodyInst, vHeadInst);
    }

    // Batch Sweden village snow-stakes (snökäppar)
    if (stakePositions.length > 0) {
      const stGeo = new THREE.CylinderGeometry(0.032, 0.036, 1.35, 6);
      stGeo.translate(0, 0.67, 0);
      const stInst = new THREE.InstancedMesh(stGeo, new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 }), stakePositions.length);
      const sd = new THREE.Object3D();
      for (let i = 0; i < stakePositions.length; i++) {
        const sp = stakePositions[i];
        sd.position.set(sp.x, sp.y, sp.z);
        sd.rotation.set(0, 0, 0);
        sd.scale.set(1, 1, 1);
        sd.updateMatrix();
        stInst.setMatrixAt(i, sd.matrix);
      }
      stInst.instanceMatrix.needsUpdate = true;
      this.stageGroup.add(stInst);
    }

    // Acropolis courtyard olive trees & NZ fern clusters
    if (olivePositions.length > 0) {
      const oTrunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 1.9, 6);
      oTrunkGeo.translate(0, 0.95, 0);
      const oCrownGeo = perturbGeometry(new THREE.IcosahedronGeometry(1.45, 1), 0.22, 2.0, 91);
      oCrownGeo.scale(1.25, 0.72, 1.25);
      oCrownGeo.translate(0, 2.45, 0);
      const oTrunks = new THREE.InstancedMesh(oTrunkGeo, woodDarkMat, olivePositions.length);
      const oCrowns = new THREE.InstancedMesh(oCrownGeo, new THREE.MeshStandardMaterial({ color: 0x6e8452, roughness: 0.9 }), olivePositions.length);
      const sd = new THREE.Object3D();
      for (let i = 0; i < olivePositions.length; i++) {
        const op = olivePositions[i];
        sd.position.set(op.x, op.y, op.z);
        sd.rotation.set(0, i * 1.1, 0);
        sd.scale.set(op.s, op.s, op.s);
        sd.updateMatrix();
        oTrunks.setMatrixAt(i, sd.matrix);
        oCrowns.setMatrixAt(i, sd.matrix);
      }
      oTrunks.instanceMatrix.needsUpdate = true;
      oCrowns.instanceMatrix.needsUpdate = true;
      this.stageGroup.add(oTrunks, oCrowns);
    }
    if (fernPositions.length > 0) {
      const fGeo = perturbGeometry(new THREE.IcosahedronGeometry(0.75, 1), 0.16, 3.0, 93);
      fGeo.scale(1.3, 0.55, 1.3);
      fGeo.translate(0, 0.25, 0);
      const fInst = new THREE.InstancedMesh(fGeo, new THREE.MeshStandardMaterial({ color: 0x267339, roughness: 0.88 }), fernPositions.length);
      const sd = new THREE.Object3D();
      for (let i = 0; i < fernPositions.length; i++) {
        const fp = fernPositions[i];
        sd.position.set(fp.x, fp.y, fp.z);
        sd.rotation.set(0, i * 0.9, 0);
        sd.scale.set(1, 1, 1);
        sd.updateMatrix();
        fInst.setMatrixAt(i, sd.matrix);
      }
      fInst.instanceMatrix.needsUpdate = true;
      this.stageGroup.add(fInst);
    }
  }

  loadStage(stageDef, bestRecord = null) {
    this.stageDef = stageDef || STAGES[0];
    this._clearStageGroup();
    this.chassis.setSurface(this.stageDef.surface || 'gravel');
    this._buildStage();
    if (bestRecord) {
      this.setBestRecord(bestRecord);
    } else {
      const best = this._loadBest();
      this.bestTime = best.bestTime;
      this.bestSplits = best.bestSplits;
    }
    this.resetStage();
  }

  setBestRecord(bestRecord) {
    if (!bestRecord) return;
    this.bestTime = typeof bestRecord.bestTime === 'number' && bestRecord.bestTime > 0 ? bestRecord.bestTime : null;
    this.bestSplits = Array.isArray(bestRecord.bestSplits)
      ? [
          typeof bestRecord.bestSplits[0] === 'number' ? bestRecord.bestSplits[0] : null,
          typeof bestRecord.bestSplits[1] === 'number' ? bestRecord.bestSplits[1] : null,
        ]
      : [null, null];
  }

  _createCockpitDashCanvas() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 64;
    this._dashCanvas = c;
    this._dashCtx = c.getContext('2d');
    this._dashTex = new THREE.CanvasTexture(c);
    this._dashTex.colorSpace = THREE.SRGBColorSpace;
    this._dashTex.minFilter = THREE.LinearFilter;
    this._dashTex.magFilter = THREE.LinearFilter;

    const cc = document.createElement('canvas');
    cc.width = 128;
    cc.height = 64;
    this._centerCanvas = cc;
    this._centerCtx = cc.getContext('2d');
    this._centerTex = new THREE.CanvasTexture(cc);
    this._centerTex.colorSpace = THREE.SRGBColorSpace;
    this._centerTex.minFilter = THREE.LinearFilter;
    this._centerTex.magFilter = THREE.LinearFilter;

    this._updateCockpitDash({ gearName: '1', speedKmh: 0, rpm: 1100, engine: { boostBar: 0, coolantTempC: 88 } }, true);
  }

  _updateCockpitDash(tel, force = false) {
    if (!this._dashCtx || !this._dashTex) return;
    if (!force && this._dashTimer < 1 / 15) return;
    this._dashTimer = 0;

    // 1. Behind-wheel WRC 9 Glowing Red/White Digital Gear & RPM Screen
    const g = this._dashCtx;
    g.fillStyle = '#070a10';
    g.fillRect(0, 0, 128, 64);
    g.strokeStyle = '#dc2626';
    g.lineWidth = 2;
    g.strokeRect(1, 1, 126, 62);

    const rpm = tel.rpm ?? 1100;
    const lit = clamp(Math.round(((rpm - 2200) / 5800) * 10), 0, 10);
    for (let i = 0; i < 10; i++) {
      g.fillStyle = i < lit ? (i < 6 ? '#f8fafc' : i < 8 ? '#facc15' : '#ef4444') : '#1c212c';
      g.fillRect(7 + i * 11.6, 5, 9, 5);
    }

    // Horizontal red/white RPM bar
    const rpmRatio = clamp((rpm - 1000) / 7200, 0, 1);
    g.fillStyle = '#181e29';
    g.fillRect(7, 13, 114, 4);
    g.fillStyle = rpmRatio > 0.82 ? '#ef4444' : '#f8fafc';
    g.fillRect(7, 13, Math.round(114 * rpmRatio), 4);

    // Big glowing white/red Gear indicator
    g.fillStyle = rpmRatio > 0.85 ? '#ef4444' : '#ffffff';
    g.font = 'bold 34px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(tel.gearName || '1'), 30, 41);

    // Divider
    g.fillStyle = '#334155';
    g.fillRect(54, 21, 1, 36);

    // Crisp Speed + RPM readout
    g.fillStyle = '#f8fafc';
    g.font = 'bold 24px monospace';
    g.textAlign = 'right';
    g.fillText(String(Math.round(tel.speedKmh ?? 0)), 118, 34);
    g.fillStyle = '#ef4444';
    g.font = 'bold 9px monospace';
    g.fillText(`${Math.round(rpm)} RPM`, 118, 53);

    this._dashTex.needsUpdate = true;

    // 2. Secondary right-center WRC Stage/Lap Telemetry Screen
    if (this._centerCtx && this._centerTex) {
      const cg = this._centerCtx;
      cg.fillStyle = '#070a10';
      cg.fillRect(0, 0, 128, 64);
      cg.fillStyle = '#dc2626';
      cg.fillRect(0, 0, 128, 12);
      cg.fillStyle = '#ffffff';
      cg.font = 'bold 8px monospace';
      cg.textAlign = 'left';
      cg.textBaseline = 'middle';
      cg.fillText('WRC TELEMETRY', 6, 6);

      const stTime = this.stageTime || 0;
      const mins = Math.floor(stTime / 60);
      const secs = (stTime % 60).toFixed(1).padStart(4, '0');
      cg.fillStyle = '#ffffff';
      cg.font = 'bold 18px monospace';
      cg.fillText(`${mins}:${secs}`, 6, 28);

      const distM = this.stations?.[this._stationIdx]?.dist ?? 0;
      const pct = this.totalDistM > 0 ? clamp(Math.round((distM / this.totalDistM) * 100), 0, 100) : 0;
      cg.fillStyle = '#facc15';
      cg.font = 'bold 12px monospace';
      cg.textAlign = 'right';
      cg.fillText(`${pct}%`, 122, 28);

      const boost = tel.engine?.boostBar ?? tel.boostBar ?? 0;
      const tempC = tel.engine?.coolantTempC ?? 90;
      cg.fillStyle = '#94a3b8';
      cg.font = 'bold 9px monospace';
      cg.textAlign = 'left';
      cg.fillText(`BST ${boost.toFixed(1)}B`, 6, 50);
      cg.fillStyle = '#ef4444';
      cg.textAlign = 'right';
      cg.fillText(`${Math.round(tempC)}C`, 122, 50);

      this._centerTex.needsUpdate = true;
    }
  }

  _buildCar() {
    this.carGroup = new THREE.Group();
    this.carGroup.rotation.order = 'YXZ';
    this.carBody = new THREE.Group();
    this.carGroup.add(this.carBody);

    this._paintMat = new THREE.MeshPhysicalMaterial({
      color: 0xff5a1f,
      metalness: 0.38,
      roughness: 0.24,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.25,
    });
    this._secondaryMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.45, metalness: 0.28 });
    this._accentMat = new THREE.MeshStandardMaterial({ color: 0x00d4ff, metalness: 0.32, roughness: 0.28 });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.55, metalness: 0.24 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1320, roughness: 0.08, metalness: 0.72, clearcoat: 0.9, clearcoatRoughness: 0.08, envMapIntensity: 1.6 });
    const wellLinerMat = new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.96, side: THREE.DoubleSide });
    const mudflapMat = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.92, side: THREE.DoubleSide });

    const addPart = (geo, mat, x, y, z, shadow = false, parent = this.carBody) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = shadow;
      parent.add(m);
      return m;
    };

    // Sculpted, smoothly curved lower WRC Rally1 shell (open cockpit tub center for unobstructed 1st-person view)
    const lowerShape = new THREE.Shape();
    lowerShape.moveTo(1.94, 0.25);
    lowerShape.quadraticCurveTo(2.10, 0.38, 2.04, 0.56);
    lowerShape.quadraticCurveTo(1.94, 0.65, 1.72, 0.68);
    lowerShape.bezierCurveTo(1.38, 0.72, 0.96, 0.78, 0.58, 0.80); // gently arched hood to windshield cowl
    lowerShape.lineTo(0.50, 0.51); // open cockpit tub floor
    lowerShape.lineTo(-1.60, 0.51);
    lowerShape.lineTo(-1.70, 0.84); // rear deck behind cabin
    lowerShape.quadraticCurveTo(-1.98, 0.80, -2.06, 0.64);
    lowerShape.quadraticCurveTo(-2.12, 0.44, -2.04, 0.28);
    lowerShape.lineTo(-1.72, 0.25);
    lowerShape.closePath();
    const lowerGeo = new THREE.ExtrudeGeometry(lowerShape, {
      depth: 1.62,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.075,
      bevelSegments: 5,
      curveSegments: 16,
    });
    lowerGeo.translate(0, 0, -0.81);
    lowerGeo.rotateY(-Math.PI * 0.5);
    const lowerMesh = new THREE.Mesh(lowerGeo, this._paintMat);
    lowerMesh.castShadow = true;
    this.carBody.add(lowerMesh);

    // Contoured curved side door panels + smooth beveled side skirts (keeping cockpit center open)
    const doorShape = new THREE.Shape();
    doorShape.moveTo(0.58, 0.42);
    doorShape.lineTo(0.58, 0.78);
    doorShape.quadraticCurveTo(-0.55, 0.74, -1.70, 0.84);
    doorShape.lineTo(-1.70, 0.42);
    doorShape.closePath();
    const doorGeo = new THREE.ExtrudeGeometry(doorShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 4,
      curveSegments: 12,
    });
    doorGeo.translate(0, 0, -0.04);
    doorGeo.rotateY(-Math.PI * 0.5);
    const skirtShape = new THREE.Shape();
    skirtShape.moveTo(0.76, 0.22);
    skirtShape.quadraticCurveTo(0.84, 0.29, 0.74, 0.34);
    skirtShape.lineTo(-0.96, 0.34);
    skirtShape.quadraticCurveTo(-1.04, 0.29, -0.96, 0.22);
    skirtShape.closePath();
    const skirtGeo = new THREE.ExtrudeGeometry(skirtShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.02,
      bevelSegments: 3,
      curveSegments: 8,
    });
    skirtGeo.translate(0, 0, -0.04);
    skirtGeo.rotateY(-Math.PI * 0.5);
    for (const dx of [0.835, -0.835]) {
      addPart(doorGeo, this._paintMat, dx, 0, 0, true);
      addPart(skirtGeo, carbon, dx * 1.04, 0, 0);
    }

    // Hood aero NACA/vent scoop + curved front carbon splitter + contoured rear diffuser with strakes
    const ventShape = new THREE.Shape();
    ventShape.moveTo(0.22, 0.0);
    ventShape.quadraticCurveTo(0.18, 0.04, -0.22, 0.03);
    ventShape.lineTo(-0.22, 0.0);
    ventShape.closePath();
    const ventGeo = new THREE.ExtrudeGeometry(ventShape, {
      depth: 0.72, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.015, bevelSegments: 3, curveSegments: 8,
    });
    ventGeo.translate(0, 0, -0.36);
    ventGeo.rotateY(-Math.PI * 0.5);
    addPart(ventGeo, carbon, 0, 0.74, 1.24).rotation.x = 0.13;

    this._modernSplitterGroup = new THREE.Group();
    this.carBody.add(this._modernSplitterGroup);
    const splitGeo = new THREE.ExtrudeGeometry((() => {
      const s = new THREE.Shape();
      s.moveTo(0.24, 0); s.quadraticCurveTo(0.28, 0.04, 0.20, 0.075);
      s.lineTo(-0.24, 0.075); s.lineTo(-0.24, 0); s.closePath();
      return s;
    })(), { depth: 1.88, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 4, curveSegments: 10 });
    splitGeo.translate(0, 0, -0.94);
    splitGeo.rotateY(-Math.PI * 0.5);
    addPart(splitGeo, carbon, 0, 0.20, 1.93, false, this._modernSplitterGroup);

    addPart(new THREE.BoxGeometry(1.82, 0.11, 0.34), carbon, 0, 0.24, -1.96);
    for (const fx of [-0.60, -0.30, 0, 0.30, 0.60]) {
      addPart(new THREE.BoxGeometry(0.030, 0.13, 0.26), carbon, fx, 0.21, -2.01);
    }
    // WRC rear license plate strip & red rear tow ring
    const plateMat = new THREE.MeshStandardMaterial({ map: this._texPlate, roughness: 0.45 });
    const plateMesh = addPart(new THREE.PlaneGeometry(0.54, 0.17), plateMat, 0, 0.50, -2.145);
    plateMesh.rotation.y = Math.PI;
    const towRing = addPart(new THREE.TorusGeometry(0.035, 0.010, 8, 16), new THREE.MeshStandardMaterial({ color: 0xdc2626 }), 0.56, 0.25, -2.15);
    towRing.rotation.x = Math.PI * 0.5;

    // Livery accent stripes (side sill flash, front splitter lip, rear bumper & hood stripe)
    addPart(new THREE.BoxGeometry(1.80, 0.065, 2.08), this._accentMat, 0, 0.41, -0.14);
    addPart(new THREE.BoxGeometry(1.90, 0.030, 0.06), this._accentMat, 0, 0.25, 2.16, false, this._modernSplitterGroup);
    addPart(new THREE.BoxGeometry(1.78, 0.035, 0.05), this._accentMat, 0, 0.34, -2.13);
    addPart(new THREE.BoxGeometry(0.18, 0.016, 1.12), this._accentMat, 0, 0.76, 1.32).rotation.x = 0.13;

    // Exterior cabin group (curved windshield, domed roof, teardrop scoop & curved fastback rear hatch; hidden in COCKPIT)
    this._exteriorCabin = new THREE.Group();
    this.carBody.add(this._exteriorCabin);

    const cabinShape = new THREE.Shape();
    cabinShape.moveTo(0.64, 0.78);
    cabinShape.quadraticCurveTo(0.40, 1.09, 0.12, 1.29); // curved raked windshield
    cabinShape.quadraticCurveTo(-0.48, 1.36, -1.08, 1.28); // gently domed roof line
    cabinShape.quadraticCurveTo(-1.48, 1.16, -1.88, 0.82); // curved fastback rear hatch
    cabinShape.lineTo(-1.66, 0.76);
    cabinShape.lineTo(0.56, 0.76);
    cabinShape.closePath();
    const cabinGeo = new THREE.ExtrudeGeometry(cabinShape, {
      depth: 1.32,
      bevelEnabled: true,
      bevelThickness: 0.065,
      bevelSize: 0.05,
      bevelSegments: 5,
      curveSegments: 16,
    });
    cabinGeo.translate(0, 0, -0.66);
    cabinGeo.rotateY(-Math.PI * 0.5);
    const cabinGlassMesh = new THREE.Mesh(cabinGeo, glass);
    cabinGlassMesh.castShadow = true;
    this._exteriorCabin.add(cabinGlassMesh);

    // Contoured painted roof skin matching the domed greenhouse
    const roofShape = new THREE.Shape();
    roofShape.moveTo(0.10, 1.28);
    roofShape.quadraticCurveTo(-0.48, 1.37, -1.06, 1.28);
    roofShape.lineTo(-1.04, 1.24);
    roofShape.quadraticCurveTo(-0.48, 1.32, 0.08, 1.24);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
      depth: 1.26, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.025, bevelSegments: 4, curveSegments: 14,
    });
    roofGeo.translate(0, 0, -0.63);
    roofGeo.rotateY(-Math.PI * 0.5);
    this._exteriorCabin.add(new THREE.Mesh(roofGeo, this._paintMat));

    // Sleek contoured teardrop roof air scoop
    const scoopShape = new THREE.Shape();
    scoopShape.moveTo(0.24, 0.0);
    scoopShape.quadraticCurveTo(0.21, 0.11, 0.03, 0.115);
    scoopShape.quadraticCurveTo(-0.18, 0.10, -0.32, 0.005);
    scoopShape.closePath();
    const scoopGeo = new THREE.ExtrudeGeometry(scoopShape, {
      depth: 0.28, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.025, bevelSegments: 4, curveSegments: 14,
    });
    scoopGeo.translate(0, 0, -0.14);
    scoopGeo.rotateY(-Math.PI * 0.5);
    addPart(scoopGeo, this._secondaryMat, 0, 1.33, 0.02, false, this._exteriorCabin);

    // Contoured rear hatch pillars, accent decal & wiper
    for (const rx of [-0.66, 0.66]) {
      const hatchPillar = addPart(new THREE.CapsuleGeometry(0.034, 0.84, 5, 8), this._secondaryMat, rx, 1.07, -1.46, false, this._exteriorCabin);
      hatchPillar.rotation.x = 1.08;
    }
    const hatchDecal = addPart(new THREE.BoxGeometry(0.82, 0.02, 0.18), this._accentMat, 0, 0.93, -1.78, false, this._exteriorCabin);
    hatchDecal.rotation.x = -0.48;
    const rearWiper = addPart(new THREE.CapsuleGeometry(0.012, 0.30, 4, 6), carbon, -0.10, 0.96, -1.73, false, this._exteriorCabin);
    rearWiper.rotation.z = Math.PI * 0.5 + 0.12;

    // True curved widebody wheel arches (semicircular absarc flares + dark rounded inner wheel-well liners + mudflaps)
    const archShape = new THREE.Shape();
    archShape.absarc(0, 0, 0.465, -0.08, Math.PI + 0.08, false);
    archShape.absarc(0, 0, 0.365, Math.PI + 0.08, -0.08, true);
    archShape.closePath();
    const archGeo = new THREE.ExtrudeGeometry(archShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.025,
      bevelSegments: 4,
      curveSegments: 18,
    });
    archGeo.translate(0, 0, -0.08);
    archGeo.rotateY(-Math.PI * 0.5);

    const linerGeo = new THREE.CylinderGeometry(0.362, 0.362, 0.28, 20, 1, true, 0, Math.PI);
    linerGeo.rotateZ(Math.PI * 0.5);

    for (const [fx, fz] of [[0.86, 1.18], [-0.86, 1.18], [0.86, -1.38], [-0.86, -1.38]]) {
      const arch = addPart(archGeo, this._paintMat, fx, 0.34, fz, true);
      arch.rotation.z = fx > 0 ? -0.10 : 0.10;
      addPart(linerGeo, wellLinerMat, fx * 0.90, 0.33, fz);
      const flap = addPart(new THREE.BoxGeometry(0.24, 0.24, 0.028), mudflapMat, fx * 0.98, 0.20, fz - 0.38);
      flap.rotation.x = 0.14;
    }

    // Rounded teardrop aerodynamic side mirrors on swept cylindrical stalks (visible from exterior & cockpit!)
    const stalkGeo = new THREE.CylinderGeometry(0.015, 0.021, 0.14, 10);
    stalkGeo.rotateZ(Math.PI * 0.5);
    const mirrorGeo = new THREE.SphereGeometry(0.072, 14, 12);
    mirrorGeo.scale(1.22, 0.72, 1.05);
    for (const mx of [0.95, -0.95]) {
      const stalk = addPart(stalkGeo, carbon, mx * 0.90, 0.85, 0.46);
      stalk.rotation.z = mx > 0 ? 0.18 : -0.18;
      addPart(mirrorGeo, this._paintMat, mx, 0.88, 0.46, true);
    }

    // Aerodynamic Cambered Rear Wing (cambered airfoil main plane + upper flap, curved swan-neck uprights, contoured endplates)
    this._modernWingGroup = new THREE.Group();
    this.carBody.add(this._modernWingGroup);

    const airfoilShape = (chord, camberH) => {
      const s = new THREE.Shape();
      const half = chord * 0.5;
      s.moveTo(half, 0.01);
      s.quadraticCurveTo(0.0, camberH, -half, -0.015);
      s.quadraticCurveTo(0.0, -camberH * 0.25, half, 0.01);
      s.closePath();
      return s;
    };
    const mainWingGeo = new THREE.ExtrudeGeometry(airfoilShape(0.36, 0.055), {
      depth: 1.76, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 3, curveSegments: 14,
    });
    mainWingGeo.translate(0, 0, -0.88);
    mainWingGeo.rotateY(-Math.PI * 0.5);
    addPart(mainWingGeo, this._secondaryMat, 0, 1.34, -2.02, true, this._modernWingGroup).rotation.x = -0.10;

    const flapWingGeo = new THREE.ExtrudeGeometry(airfoilShape(0.19, 0.034), {
      depth: 1.72, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.010, bevelSegments: 3, curveSegments: 12,
    });
    flapWingGeo.translate(0, 0, -0.86);
    flapWingGeo.rotateY(-Math.PI * 0.5);
    addPart(flapWingGeo, this._secondaryMat, 0, 1.43, -2.14, true, this._modernWingGroup).rotation.x = -0.25;
    addPart(new THREE.CapsuleGeometry(0.014, 1.74, 4, 8), this._accentMat, 0, 1.45, -2.22, false, this._modernWingGroup).rotation.z = Math.PI * 0.5;

    const neckShape = new THREE.Shape();
    neckShape.moveTo(0.14, -0.26);
    neckShape.quadraticCurveTo(0.10, 0.06, 0.02, 0.25);
    neckShape.quadraticCurveTo(-0.08, 0.35, -0.18, 0.26);
    neckShape.lineTo(-0.14, 0.20);
    neckShape.quadraticCurveTo(-0.05, 0.26, 0.01, 0.16);
    neckShape.quadraticCurveTo(0.06, 0.02, 0.06, -0.26);
    neckShape.closePath();
    const neckGeo = new THREE.ExtrudeGeometry(neckShape, {
      depth: 0.038, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 3, curveSegments: 12,
    });
    neckGeo.translate(0, 0, -0.019);
    neckGeo.rotateY(-Math.PI * 0.5);

    const endplateShape = new THREE.Shape();
    endplateShape.moveTo(0.22, -0.15);
    endplateShape.quadraticCurveTo(0.28, 0.04, 0.20, 0.18);
    endplateShape.quadraticCurveTo(0.0, 0.22, -0.26, 0.18);
    endplateShape.quadraticCurveTo(-0.30, 0.0, -0.22, -0.15);
    endplateShape.quadraticCurveTo(0.0, -0.18, 0.22, -0.15);
    endplateShape.closePath();
    const endplateGeo = new THREE.ExtrudeGeometry(endplateShape, {
      depth: 0.028, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3, curveSegments: 10,
    });
    endplateGeo.translate(0, 0, -0.014);
    endplateGeo.rotateY(-Math.PI * 0.5);

    for (const sx of [-0.56, 0.56]) {
      addPart(neckGeo, carbon, sx, 1.12, -1.96, true, this._modernWingGroup);
      addPart(endplateGeo, this._paintMat, sx * 1.59, 1.36, -2.06, true, this._modernWingGroup);
      addPart(new THREE.CapsuleGeometry(0.015, 0.42, 4, 8), this._accentMat, sx * 1.61, 1.48, -2.06, false, this._modernWingGroup).rotation.x = Math.PI * 0.5;
    }

    // Sculpted wrap-around headlights, rally bumper LED pods, taillights & ALS exhaust flame
    const headHousingMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.4 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 2.4 });
    this._headLensMat = headMat;
    this._brakeMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xff1e1e, emissiveIntensity: 0.4 });
    const headLensGeo = new THREE.CapsuleGeometry(0.046, 0.20, 6, 10);
    headLensGeo.rotateZ(Math.PI * 0.5);
    const tailLensGeo = new THREE.CapsuleGeometry(0.052, 0.22, 6, 10);
    tailLensGeo.rotateZ(Math.PI * 0.5);
    for (const lx of [0.64, -0.64]) {
      const hShell = addPart(new THREE.CapsuleGeometry(0.062, 0.23, 6, 10), headHousingMat, lx, 0.59, 2.02);
      hShell.rotation.z = Math.PI * 0.5;
      hShell.rotation.y = lx > 0 ? -0.18 : 0.18;
      const hLens = addPart(headLensGeo, headMat, lx, 0.59, 2.045);
      hLens.rotation.y = lx > 0 ? -0.18 : 0.18;

      const tLens = addPart(tailLensGeo, this._brakeMat, lx, 0.68, -2.09);
      tLens.rotation.y = lx > 0 ? 0.14 : -0.14;
    }
    // 4 round rally night-stage LED pods mounted in front bumper
    const podBezelGeo = new THREE.CylinderGeometry(0.068, 0.075, 0.065, 14);
    podBezelGeo.rotateX(Math.PI * 0.5);
    const podBulbGeo = new THREE.SphereGeometry(0.056, 12, 10);
    for (const px of [-0.30, -0.11, 0.11, 0.30]) {
      addPart(podBezelGeo, carbon, px, 0.43, 2.09, false, this._modernSplitterGroup);
      addPart(podBulbGeo, headMat, px, 0.43, 2.11, false, this._modernSplitterGroup);
    }

    // Twin active LED Headlight SpotLights (shadow-free for crisp 60 FPS illumination)
    const makeHeadlight = (sx, tx) => {
      const spot = new THREE.SpotLight(0xfff6e5, 28, 68, 0.48, 0.55, 1.4);
      spot.castShadow = false;
      spot.position.set(sx, 0.62, 2.02);
      spot.target.position.set(tx, 0.0, 26);
      this.carBody.add(spot);
      this.carBody.add(spot.target);
      return spot;
    };
    this._headlightL = makeHeadlight(0.64, 0.45);
    this._headlightR = makeHeadlight(-0.64, -0.45);
    this.setHeadlights(this.headlightsOn);

    // 1985 Audi Sport quattro S1 E2 (Group B Aero Kit — toggled via applyCarStyle('groupb_s1'))
    this._groupBKit = new THREE.Group();
    this.carBody.add(this._groupBKit);
    this._groupBKit.visible = false;
    this._carStyle = 'rally1';
    {
      const gbYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.18 });
      const gbRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.18 });
      const gbDarkMat = new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.78, metalness: 0.15 });
      const gbSilverMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.22 });
      const addGB = (geo, mat, x, y, z, shadow = false) => addPart(geo, mat, x, y, z, shadow, this._groupBKit);

      // 1. Massive boxed "snowplow" front air dam / chin spoiler (z ≈ 2.08..2.32)
      const plowShape = new THREE.Shape();
      plowShape.moveTo(2.03, 0.15);
      plowShape.lineTo(2.33, 0.15);
      plowShape.lineTo(2.26, 0.34);
      plowShape.lineTo(2.14, 0.49);
      plowShape.lineTo(2.03, 0.50);
      plowShape.closePath();
      const plowGeo = new THREE.ExtrudeGeometry(plowShape, {
        depth: 1.94, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.015, bevelSegments: 3, curveSegments: 6,
      });
      plowGeo.translate(0, 0, -0.97);
      plowGeo.rotateY(-Math.PI * 0.5);
      addGB(plowGeo, this._paintMat, 0, 0, 0, true);
      addGB(new THREE.BoxGeometry(2.00, 0.032, 0.16), carbon, 0, 0.145, 2.27);
      addGB(new THREE.BoxGeometry(1.94, 0.042, 0.045), gbYellowMat, 0, 0.345, 2.265);
      addGB(new THREE.BoxGeometry(1.94, 0.032, 0.045), gbRedMat, 0, 0.305, 2.278);

      // Twin snowplow air ducts + central intercooler intake
      addGB(new THREE.BoxGeometry(0.50, 0.14, 0.10), gbDarkMat, 0, 0.245, 2.27);
      addGB(new THREE.BoxGeometry(0.46, 0.018, 0.11), gbSilverMat, 0, 0.245, 2.275);
      const ductGeo = new THREE.BoxGeometry(0.40, 0.14, 0.10);
      const ductFrameGeo = new THREE.BoxGeometry(0.44, 0.17, 0.04);
      const canardGeo = new THREE.BoxGeometry(0.11, 0.022, 0.26);
      const fenceGeo = new THREE.BoxGeometry(0.032, 0.32, 0.30);
      for (const side of [-1, 1]) {
        addGB(ductFrameGeo, this._secondaryMat, side * 0.58, 0.245, 2.25);
        addGB(ductGeo, gbDarkMat, side * 0.58, 0.245, 2.265);
        addGB(fenceGeo, carbon, side * 0.995, 0.30, 2.18, true);
        const cLow = addGB(canardGeo, carbon, side * 1.00, 0.26, 2.16);
        cLow.rotation.x = 0.16;
        cLow.rotation.z = side * -0.10;
        const cHigh = addGB(canardGeo, this._accentMat, side * 0.99, 0.38, 2.13);
        cHigh.rotation.x = 0.20;
        cHigh.rotation.z = side * -0.10;
      }

      // Quad rally fog lights mounted in snowplow face
      const gbPodGeo = new THREE.CylinderGeometry(0.068, 0.074, 0.075, 14);
      gbPodGeo.rotateX(Math.PI * 0.5);
      const gbLensGeo = new THREE.CylinderGeometry(0.058, 0.058, 0.022, 14);
      gbLensGeo.rotateX(Math.PI * 0.5);
      for (const px of [-0.42, -0.15, 0.15, 0.42]) {
        addGB(gbPodGeo, carbon, px, 0.435, 2.22);
        addGB(gbLensGeo, headMat, px, 0.435, 2.252);
      }

      // 2. Triple signature Quattro nose grille slots right above front bumper (z ≈ 2.06)
      addGB(new THREE.BoxGeometry(1.06, 0.115, 0.055), gbDarkMat, 0, 0.57, 2.068);
      for (const sx of [-0.26, 0, 0.26]) {
        addGB(new THREE.BoxGeometry(0.20, 0.042, 0.06), this._secondaryMat, sx, 0.635, 2.058);
        addGB(new THREE.BoxGeometry(0.175, 0.026, 0.068), gbDarkMat, sx, 0.635, 2.062);
      }
      // Classic Quattro rectangular headlamps + Audi four-rings badge
      for (const hx of [-0.66, 0.66]) {
        addGB(new THREE.BoxGeometry(0.30, 0.105, 0.065), gbDarkMat, hx, 0.575, 2.052);
        addGB(new THREE.BoxGeometry(0.26, 0.075, 0.045), headMat, hx, 0.575, 2.070);
      }
      const ringGeo = new THREE.TorusGeometry(0.021, 0.004, 6, 12);
      for (const rx of [-0.051, -0.017, 0.017, 0.051]) {
        addGB(ringGeo, gbSilverMat, rx, 0.57, 2.100);
      }

      // 3. Box-flared Quattro widebody quarter extensions + rear brake cooling side intakes
      const boxFlareGeo = new THREE.BoxGeometry(0.18, 0.41, 0.92);
      const flareShelfGeo = new THREE.BoxGeometry(0.22, 0.042, 0.86);
      const flareRampGeo = new THREE.BoxGeometry(0.17, 0.28, 0.20);
      const sideSkirtGeo = new THREE.BoxGeometry(0.15, 0.17, 1.64);
      const sideCarbonGeo = new THREE.BoxGeometry(0.16, 0.045, 1.66);
      const intakePodGeo = new THREE.BoxGeometry(0.15, 0.22, 0.34);
      const intakeThroatGeo = new THREE.BoxGeometry(0.125, 0.16, 0.10);
      const hbStripeGeo = new THREE.BoxGeometry(0.025, 0.065, 1.48);

      for (const side of [-1, 1]) {
        for (const fz of [1.18, -1.38]) {
          addGB(boxFlareGeo, this._paintMat, side * 0.91, 0.49, fz, true);
          addGB(flareShelfGeo, this._paintMat, side * 0.925, 0.70, fz, true);
          const rampF = addGB(flareRampGeo, this._paintMat, side * 0.905, 0.44, fz + 0.50);
          rampF.rotation.x = 0.52;
          const rampR = addGB(flareRampGeo, this._paintMat, side * 0.905, 0.44, fz - 0.50);
          rampR.rotation.x = -0.52;
        }
        addGB(sideSkirtGeo, this._paintMat, side * 0.925, 0.295, -0.10, true);
        addGB(sideCarbonGeo, carbon, side * 0.935, 0.205, -0.10);
        // Audi HB yellow & red flank stripes
        addGB(hbStripeGeo, gbYellowMat, side * 1.005, 0.32, -0.10);
        addGB(hbStripeGeo, gbRedMat, side * 1.008, 0.26, -0.10);

        // Rear brake cooling side intake scoop ahead of rear quarter box-flare
        addGB(intakePodGeo, this._paintMat, side * 0.975, 0.56, -0.78, true);
        addGB(intakeThroatGeo, gbDarkMat, side * 0.975, 0.56, -0.64);
        addGB(new THREE.BoxGeometry(0.14, 0.02, 0.12), this._accentMat, side * 0.985, 0.56, -0.63);
        // Rear deck cooling vents
        addGB(new THREE.BoxGeometry(0.32, 0.038, 0.26), carbon, side * 0.42, 0.855, -1.82);
      }

      // 4. Massive tall boxy Group B rear bi-plane wing (y ≈ 1.38..1.62, z ≈ -2.05) + HB racing accents
      const gbPlateShape = new THREE.Shape();
      gbPlateShape.moveTo(0.32, -0.58);
      gbPlateShape.lineTo(0.32, 0.12);
      gbPlateShape.lineTo(0.06, 0.28);
      gbPlateShape.lineTo(-0.32, 0.28);
      gbPlateShape.lineTo(-0.34, -0.58);
      gbPlateShape.closePath();
      const gbPlateGeo = new THREE.ExtrudeGeometry(gbPlateShape, {
        depth: 0.042, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 2,
      });
      gbPlateGeo.translate(0, 0, -0.021);
      gbPlateGeo.rotateY(-Math.PI * 0.5);

      const gbStripePlateGeo = new THREE.BoxGeometry(0.052, 0.085, 0.62);
      for (const side of [-1, 1]) {
        addGB(gbPlateGeo, this._paintMat, side * 0.88, 1.36, -2.04, true);
        const stY = addGB(gbStripePlateGeo, gbYellowMat, side * 0.885, 1.46, -2.05);
        stY.rotation.x = 0.22;
        const stR = addGB(gbStripePlateGeo, gbRedMat, side * 0.885, 1.38, -2.05);
        stR.rotation.x = 0.22;
        addGB(new THREE.BoxGeometry(0.048, 0.58, 0.20), carbon, side * 0.46, 1.10, -1.90, true);
      }

      // Lower & upper bi-plane airfoil decks + center fin + HB trailing edge flash
      const gbLowerWing = addGB(new THREE.BoxGeometry(1.74, 0.055, 0.46), carbon, 0, 1.38, -2.02, true);
      gbLowerWing.rotation.x = -0.10;
      const gbUpperWing = addGB(new THREE.BoxGeometry(1.74, 0.048, 0.28), this._secondaryMat, 0, 1.58, -2.14, true);
      gbUpperWing.rotation.x = -0.24;
      addGB(new THREE.BoxGeometry(1.74, 0.030, 0.05), gbRedMat, 0, 1.62, -2.27);
      addGB(new THREE.BoxGeometry(1.74, 0.024, 0.05), gbYellowMat, 0, 1.59, -2.25);
      addGB(new THREE.BoxGeometry(0.032, 0.24, 0.34), carbon, 0, 1.48, -2.08);
    }

    const pipe = addPart(new THREE.CylinderGeometry(0.06, 0.06, 0.24, 12), carbon, -0.46, 0.28, -2.14);
    pipe.rotation.x = Math.PI * 0.5;
    this._alsFlameMat = new THREE.MeshBasicMaterial({ color: 0xff7b1c, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending });
    this._alsFlame = addPart(new THREE.ConeGeometry(0.11, 0.72, 10), this._alsFlameMat, -0.46, 0.28, -2.54);
    this._alsFlame.rotation.x = -Math.PI * 0.5;
    this._alsFlame.visible = false;

    // WRC 9 Authentic Panoramic 3D Cockpit Interior (visible in COCKPIT mode while _exteriorCabin is hidden)
    this.interiorGroup = new THREE.Group();
    this.carBody.add(this.interiorGroup);

    const alcantaraMat = new THREE.MeshStandardMaterial({ color: 0x0c0f14, roughness: 0.98, metalness: 0.02 });
    const carbonCardMat = new THREE.MeshStandardMaterial({ color: 0xd0d8e4, map: this._texCarbon, roughness: 0.38, metalness: 0.35 });
    const cageMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.45, roughness: 0.32 });
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.85, metalness: 0.15 });
    const wheelRimMat = new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.92, metalness: 0.08 });
    const spokeMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.35 });
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    this._sunstripAccentMat = new THREE.MeshBasicMaterial({ color: 0x00d4ff });

    const addInt = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      this.interiorGroup.add(m);
      return m;
    };

    const addCageTube = (x1, y1, z1, x2, y2, z2, r = 0.023) => {
      const p1 = new THREE.Vector3(x1, y1, z1);
      const p2 = new THREE.Vector3(x2, y2, z2);
      const dir = p2.clone().sub(p1);
      const len = dir.length();
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), cageMat);
      tube.position.copy(p1).add(p2).multiplyScalar(0.5);
      tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      this.interiorGroup.add(tube);
      return tube;
    };

    // Flocked matte-black Alcantara dashboard stretching smoothly across bottom of windshield
    addInt(new THREE.BoxGeometry(1.52, 0.16, 0.42), alcantaraMat, 0, 0.69, 0.46);
    addInt(new THREE.BoxGeometry(0.28, 0.055, 0.18), alcantaraMat, 0.28, 0.80, 0.46);
    addInt(new THREE.BoxGeometry(0.22, 0.16, 0.28), carbon, -0.02, 0.68, 0.34);

    // Carbon-fiber textured left door card/sill on left edge of driver's peripheral view (+X is LEFT)
    addInt(new THREE.BoxGeometry(0.05, 0.32, 0.82), carbonCardMat, 0.75, 0.69, 0.16);
    addInt(new THREE.BoxGeometry(0.08, 0.05, 0.38), alcantaraMat, 0.72, 0.81, 0.22);
    addInt(new THREE.BoxGeometry(0.02, 0.03, 0.16), new THREE.MeshBasicMaterial({ color: 0xdc2626 }), 0.72, 0.66, 0.14);

    // White/Silver Tubular Rollcage (left/right A-pillar bars, roof cross-bar, roof rail & diagonal left door bar)
    addCageTube(0.70, 0.75, 0.48, 0.70, 1.33, 0.29, 0.023);
    addCageTube(-0.70, 0.75, 0.48, -0.70, 1.33, 0.29, 0.023);
    addCageTube(0.70, 1.33, 0.29, -0.70, 1.33, 0.29, 0.023);
    addCageTube(0.70, 1.33, 0.29, 0.70, 1.32, -0.35, 0.022);
    addCageTube(0.71, 0.58, 0.38, 0.71, 0.88, -0.22, 0.022);

    // Live 3D Digital Gear/RPM Screen behind steering wheel at (0.28, 0.865, 0.46), facing driver (-Z)
    this._createCockpitDashCanvas();
    const podGroup = new THREE.Group();
    podGroup.position.set(0.28, 0.865, 0.46);
    podGroup.rotation.x = -0.22;
    const podBezel = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.105, 0.026), alcantaraMat);
    const podScreenMat = new THREE.MeshBasicMaterial({ map: this._dashTex });
    const podFace = new THREE.Mesh(new THREE.PlaneGeometry(0.198, 0.088), podScreenMat);
    podFace.position.z = -0.014;
    podFace.rotation.y = Math.PI;
    podGroup.add(podBezel, podFace);
    this.interiorGroup.add(podGroup);

    // Secondary right-center WRC Stage/Lap Telemetry Screen on center console
    const centerScreenGroup = new THREE.Group();
    centerScreenGroup.position.set(-0.02, 0.775, 0.40);
    centerScreenGroup.rotation.set(-0.24, 0.22, 0);
    const cBezel = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.095, 0.024), carbonCardMat);
    const cFace = new THREE.Mesh(new THREE.PlaneGeometry(0.165, 0.078), new THREE.MeshBasicMaterial({ map: this._centerTex }));
    cFace.position.z = -0.013;
    cFace.rotation.y = Math.PI;
    centerScreenGroup.add(cBezel, cFace);
    this.interiorGroup.add(centerScreenGroup);

    // Raised roof panel, slim high sunstrip, wide thin A-pillars (70%+ panoramic windshield)
    addInt(new THREE.BoxGeometry(1.56, 0.04, 1.05), alcantaraMat, 0, 1.38, -0.08);
    addInt(new THREE.BoxGeometry(0.042, 0.68, 0.055), pillarMat, 0.76, 1.05, 0.46, -0.32);
    addInt(new THREE.BoxGeometry(0.042, 0.68, 0.055), pillarMat, -0.76, 1.05, 0.46, -0.32);
    addInt(new THREE.BoxGeometry(1.50, 0.055, 0.014), alcantaraMat, 0, 1.33, 0.41, -0.32);
    addInt(new THREE.BoxGeometry(1.48, 0.012, 0.015), this._sunstripAccentMat, 0, 1.30, 0.42, -0.32);

    // Steering column + WRC 9 Rally Steering Wheel at (0.28, 0.80, 0.34), rim radius 0.125
    addInt(new THREE.CylinderGeometry(0.022, 0.026, 0.16, 10), carbon, 0.28, 0.785, 0.40, Math.PI * 0.5 - 0.28);
    const wheelMount = new THREE.Group();
    wheelMount.position.set(0.28, 0.80, 0.34);
    wheelMount.rotation.x = 0.28;
    this.interiorGroup.add(wheelMount);

    this._steerWheel = new THREE.Group();
    wheelMount.add(this._steerWheel);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.0155, 10, 28), wheelRimMat);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.028, 14), carbon);
    hub.rotation.x = Math.PI * 0.5;
    const spokeL = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.022, 0.010), spokeMat);
    spokeL.position.set(0.062, 0, -0.004);
    const spokeR = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.022, 0.010), spokeMat);
    spokeR.position.set(-0.062, 0, -0.004);
    const spokeB = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.095, 0.010), spokeMat);
    spokeB.position.set(0, -0.062, -0.004);
    const topTape = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.0175, 8, 8, 0.28), stripeMat);
    topTape.rotation.z = Math.PI * 0.5 - 0.14;
    const btnYellowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const btnRedMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const btnGeo = new THREE.CylinderGeometry(0.0065, 0.0065, 0.008, 8);
    btnGeo.rotateX(Math.PI * 0.5);
    const b1 = new THREE.Mesh(btnGeo, btnYellowMat);
    b1.position.set(0.056, 0.004, -0.011);
    const b2 = new THREE.Mesh(btnGeo, btnRedMat);
    b2.position.set(-0.056, 0.004, -0.011);
    const b3 = new THREE.Mesh(btnGeo, btnRedMat);
    b3.position.set(0.013, -0.008, -0.015);
    const b4 = new THREE.Mesh(btnGeo, btnYellowMat);
    b4.position.set(-0.013, -0.008, -0.015);
    this._steerWheel.add(rim, hub, spokeL, spokeR, spokeB, topTape, b1, b2, b3, b4);

    // Rounded Sparco-style White/Black Gloved Driver Hands (CapsuleGeometry & spheres) gripping 9-and-3
    const gloveWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.65 });
    const gloveBlackMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.78 });
    const cuffRedMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.90 });
    const palmGeo = new THREE.CapsuleGeometry(0.021, 0.042, 6, 10);
    const knuckleGeo = new THREE.CapsuleGeometry(0.016, 0.036, 5, 8);
    const fingerGeo = new THREE.CapsuleGeometry(0.014, 0.038, 5, 8);
    const thumbGeo = new THREE.CapsuleGeometry(0.011, 0.020, 5, 8);
    for (const side of [1, -1]) {
      const hand = new THREE.Group();
      hand.position.set(side * 0.124, -0.004, -0.012);
      hand.rotation.z = side * -0.08;
      const palm = new THREE.Mesh(palmGeo, gloveWhiteMat);
      palm.scale.set(0.95, 1, 0.85);
      const knuckle = new THREE.Mesh(knuckleGeo, gloveBlackMat);
      knuckle.position.set(-side * 0.006, 0.004, -0.014);
      const fingers = new THREE.Mesh(fingerGeo, gloveBlackMat);
      fingers.position.set(-side * 0.014, 0.002, 0.014);
      const thumb = new THREE.Mesh(thumbGeo, gloveWhiteMat);
      thumb.position.set(-side * 0.018, 0.032, -0.004);
      thumb.rotation.z = side * 0.45;
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.048, 12), gloveBlackMat);
      cuff.rotation.x = Math.PI * 0.52;
      cuff.position.set(side * 0.012, -0.026, -0.042);
      const cuffStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.010, 12), cuffRedMat);
      cuffStripe.rotation.x = Math.PI * 0.52;
      cuffStripe.position.set(side * 0.011, -0.022, -0.026);
      const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.030, 0.12, 6, 10), sleeveMat);
      sleeve.rotation.x = Math.PI * 0.54;
      sleeve.rotation.z = side * 0.16;
      sleeve.position.set(side * 0.032, -0.055, -0.115);
      hand.add(palm, knuckle, fingers, thumb, cuff, cuffStripe, sleeve);
      this._steerWheel.add(hand);
    }

    this.interiorGroup.visible = false;

    // 4 wheels with rounded toroidal LatheGeometry rally tires, multi-spoke alloy rims & glowing brake discs
    this.wheelSteers = [];
    this.wheelSpins = [];
    this.wheelAngles = [0, 0, 0, 0];
    const tirePts = [
      new THREE.Vector2(0.210, -0.118),
      new THREE.Vector2(0.258, -0.128),
      new THREE.Vector2(0.298, -0.130),
      new THREE.Vector2(0.320, -0.114),
      new THREE.Vector2(0.327, -0.082),
      new THREE.Vector2(0.328, 0.0),
      new THREE.Vector2(0.327, 0.082),
      new THREE.Vector2(0.320, 0.114),
      new THREE.Vector2(0.298, 0.130),
      new THREE.Vector2(0.258, 0.128),
      new THREE.Vector2(0.210, 0.118),
    ];
    const tGeo = new THREE.LatheGeometry(tirePts, 28);
    const rimBarrelGeo = new THREE.CylinderGeometry(0.214, 0.214, 0.246, 20);
    const hubCapGeo = new THREE.CylinderGeometry(0.056, 0.062, 0.254, 14);
    const spokeBarGeo = new THREE.CylinderGeometry(0.013, 0.020, 0.165, 8);
    const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.035, 18);
    const caliperGeo = new THREE.CapsuleGeometry(0.028, 0.07, 4, 8);
    tGeo.rotateZ(Math.PI * 0.5);
    rimBarrelGeo.rotateZ(Math.PI * 0.5);
    hubCapGeo.rotateZ(Math.PI * 0.5);
    discGeo.rotateZ(Math.PI * 0.5);

    const tMat = new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.86 });
    const darkRimMat = new THREE.MeshStandardMaterial({ color: 0x202736, metalness: 0.74, roughness: 0.26 });
    const rimSpokeMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.78, roughness: 0.24 });
    const caliperMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.4 });
    this._discMat = new THREE.MeshStandardMaterial({
      color: 0x475569, metalness: 0.65, roughness: 0.35, emissive: 0xff4500, emissiveIntensity: 0.35,
    });

    for (const [wx, wz] of [[0.84, 1.18], [-0.84, 1.18], [0.84, -1.38], [-0.84, -1.38]]) {
      const piv = new THREE.Group();
      piv.position.set(wx, 0.325, wz);
      const disc = new THREE.Mesh(discGeo, this._discMat);
      disc.position.x = wx > 0 ? -0.05 : 0.05;
      const caliper = new THREE.Mesh(caliperGeo, caliperMat);
      caliper.position.set(wx > 0 ? -0.04 : 0.04, 0.05, -0.13);
      piv.add(disc, caliper);

      const spin = new THREE.Group();
      const tire = new THREE.Mesh(tGeo, tMat);
      tire.castShadow = true;
      const barrel = new THREE.Mesh(rimBarrelGeo, darkRimMat);
      const hubCap = new THREE.Mesh(hubCapGeo, rimSpokeMat);
      spin.add(tire, barrel, hubCap);
      for (let s = 0; s < 6; s++) {
        const ang = (s * Math.PI) / 3;
        const sp = new THREE.Mesh(spokeBarGeo, rimSpokeMat);
        sp.rotation.x = ang;
        sp.position.set(wx > 0 ? 0.085 : -0.085, Math.cos(ang) * 0.115, Math.sin(ang) * 0.115);
        spin.add(sp);
      }
      piv.add(spin);
      this.carGroup.add(piv);
      this.wheelSteers.push(piv);
      this.wheelSpins.push(spin);
    }
    this.scene.add(this.carGroup);
  }

  applyCarStyle(styleName = 'rally1') {
    const isGroupB = styleName === 'groupb_s1';
    this._carStyle = isGroupB ? 'groupb_s1' : 'rally1';
    if (this._groupBKit) this._groupBKit.visible = isGroupB;
    if (this._modernWingGroup) this._modernWingGroup.visible = !isGroupB;
    if (this._modernSplitterGroup) this._modernSplitterGroup.visible = !isGroupB;
  }

  applyCarLivery(livery) {
    if (!livery) return;
    if (livery.primary != null && this._paintMat) this._paintMat.color.set(livery.primary);
    if (livery.secondary != null && this._secondaryMat) this._secondaryMat.color.set(livery.secondary);
    if (livery.accent != null && this._accentMat) {
      this._accentMat.color.set(livery.accent);
      if (this._sunstripAccentMat) this._sunstripAccentMat.color.set(livery.accent);
    }
    if (livery.bodyStyle) this.applyCarStyle(livery.bodyStyle);
  }

  _buildGhostCar() {
    this._ghostGroup = new THREE.Group();
    this._ghostGroup.rotation.order = 'YXZ';
    this._ghostGroup.visible = false;

    this._ghostMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: 0x00b4d8,
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      roughness: 0.25,
    });

    const addGhostPart = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, this._ghostMat);
      m.position.set(x, y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      m.castShadow = false;
      m.receiveShadow = false;
      m.renderOrder = 3;
      this._ghostGroup.add(m);
      return m;
    };

    // Sculpted holographic Rally1 lower body
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(1.94, 0.25);
    bodyShape.quadraticCurveTo(2.08, 0.38, 2.02, 0.56);
    bodyShape.quadraticCurveTo(1.92, 0.66, 1.66, 0.70);
    bodyShape.bezierCurveTo(1.26, 0.75, 0.88, 0.80, 0.56, 0.82);
    bodyShape.lineTo(-1.72, 0.84);
    bodyShape.quadraticCurveTo(-1.98, 0.80, -2.06, 0.64);
    bodyShape.quadraticCurveTo(-2.12, 0.44, -2.04, 0.28);
    bodyShape.lineTo(-1.72, 0.25);
    bodyShape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 1.60, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.07, bevelSegments: 3, curveSegments: 10,
    });
    bodyGeo.translate(0, 0, -0.80);
    bodyGeo.rotateY(-Math.PI * 0.5);
    addGhostPart(bodyGeo, 0, 0, 0);

    // Sculpted greenhouse cabin
    const cabinShape = new THREE.Shape();
    cabinShape.moveTo(0.62, 0.78);
    cabinShape.quadraticCurveTo(0.38, 1.10, 0.12, 1.29);
    cabinShape.quadraticCurveTo(-0.48, 1.36, -1.08, 1.28);
    cabinShape.quadraticCurveTo(-1.48, 1.16, -1.86, 0.82);
    cabinShape.lineTo(-1.66, 0.76);
    cabinShape.lineTo(0.56, 0.76);
    cabinShape.closePath();
    const cabinGeo = new THREE.ExtrudeGeometry(cabinShape, {
      depth: 1.30, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.045, bevelSegments: 3, curveSegments: 10,
    });
    cabinGeo.translate(0, 0, -0.65);
    cabinGeo.rotateY(-Math.PI * 0.5);
    addGhostPart(cabinGeo, 0, 0, 0);

    // Rear wing + uprights
    const wingGeo = new THREE.BoxGeometry(1.74, 0.07, 0.34);
    const wingPostGeo = new THREE.BoxGeometry(0.06, 0.52, 0.18);
    addGhostPart(wingGeo, 0, 1.36, -2.02, -0.12, 0, 0);
    addGhostPart(wingPostGeo, 0.54, 1.08, -1.96);
    addGhostPart(wingPostGeo, -0.54, 1.08, -1.96);

    // 4 holographic rally wheels
    const wheelGeo = new THREE.CylinderGeometry(0.325, 0.325, 0.24, 16);
    wheelGeo.rotateZ(Math.PI * 0.5);
    for (const [wx, wz] of [[0.84, 1.18], [-0.84, 1.18], [0.84, -1.38], [-0.84, -1.38]]) {
      addGhostPart(wheelGeo, wx, 0.325, wz);
    }

    this.scene.add(this._ghostGroup);
  }

  _buildEffects() {
    this._pCount = 220;
    this._pIdx = 0;
    this._pPos = new Float32Array(this._pCount * 3);
    this._pVel = new Float32Array(this._pCount * 3);
    this._pCol = new Float32Array(this._pCount * 3);
    this._pLife = new Float32Array(this._pCount);
    for (let i = 0; i < this._pCount; i++) {
      this._pPos[i * 3 + 1] = -999;
      this._pCol[i * 3] = 0.78;
      this._pCol[i * 3 + 1] = 0.66;
      this._pCol[i * 3 + 2] = 0.49;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this._pPos, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(this._pCol, 3));
    this._dustMat = new THREE.PointsMaterial({
      size: 1.85,
      map: this._texParticle,
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(pGeo, this._dustMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);

    // Dedicated soft puffy tire smoke particle system (drifting / hard braking)
    this._smokeCount = 160;
    this._smokeIdx = 0;
    this._smokePos = new Float32Array(this._smokeCount * 3);
    this._smokeVel = new Float32Array(this._smokeCount * 3);
    this._smokeLife = new Float32Array(this._smokeCount);
    for (let i = 0; i < this._smokeCount; i++) this._smokePos[i * 3 + 1] = -999;
    const smokeGeo = new THREE.BufferGeometry();
    smokeGeo.setAttribute('position', new THREE.BufferAttribute(this._smokePos, 3));
    this._smokeMat = new THREE.PointsMaterial({
      size: 2.25,
      map: this._texParticle,
      color: 0xe5e7eb,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this._smokePoints = new THREE.Points(smokeGeo, this._smokeMat);
    this._smokePoints.frustumCulled = false;
    this.scene.add(this._smokePoints);

    this._skidMax = 1200;
    this._skidIdx = 0;
    const sGeo = new THREE.PlaneGeometry(0.28, 0.95);
    sGeo.rotateX(-Math.PI * 0.5);
    this._skidMesh = new THREE.InstancedMesh(
      sGeo,
      new THREE.MeshBasicMaterial({
        color: 0x0c0d10,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
      this._skidMax
    );
    this._skidMesh.frustumCulled = false;
    this._skidDummy = new THREE.Object3D();
    this._skidDummy.scale.set(0, 0, 0);
    this._skidDummy.updateMatrix();
    for (let i = 0; i < this._skidMax; i++) this._skidMesh.setMatrixAt(i, this._skidDummy.matrix);
    this.scene.add(this._skidMesh);

    const shGeo = new THREE.PlaneGeometry(2.3, 4.5);
    shGeo.rotateX(-Math.PI * 0.5);
    this._shadowMat = new THREE.MeshBasicMaterial({
      map: makeShadowTexture(), transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    });
    this._shadowMesh = new THREE.Mesh(shGeo, this._shadowMat);
    this._shadowMesh.renderOrder = 1;
    this.scene.add(this._shadowMesh);

    // Camera-anchored 360-particle weather volume (48x24x48 m, zero per-frame allocations)
    this._weatherCount = 360;
    this._weatherPos = new Float32Array(this._weatherCount * 3);
    this._weatherVel = new Float32Array(this._weatherCount * 3);
    this._weatherPhase = new Float32Array(this._weatherCount);
    const wRng = mulberry32(4219);
    for (let i = 0; i < this._weatherCount; i++) {
      const idx = i * 3;
      this._weatherPos[idx] = (wRng() - 0.5) * 48;
      this._weatherPos[idx + 1] = (wRng() - 0.5) * 24 + 4;
      this._weatherPos[idx + 2] = (wRng() - 0.5) * 48;
      this._weatherPhase[i] = wRng() * Math.PI * 2;
    }
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(this._weatherPos, 3));
    this._weatherMat = new THREE.PointsMaterial({
      size: 0.26,
      map: this._texParticle,
      color: 0xffffff,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    this._weatherPoints = new THREE.Points(wGeo, this._weatherMat);
    this._weatherPoints.frustumCulled = false;
    this._weatherPoints.visible = false;
    this.scene.add(this._weatherPoints);
    this._configureWeather(this._weatherMode || 'clear');
  }

  _configureWeather(mode) {
    this._weatherMode = mode || 'clear';
    if (!this._weatherPoints || !this._weatherMat) return;
    if (this._weatherMode === 'clear') {
      this._weatherPoints.visible = false;
      return;
    }
    const rng = mulberry32(7331);
    this._weatherPoints.visible = true;
    const mat = this._weatherMat;
    if (this._weatherMode === 'snow') {
      mat.map = this._texParticle;
      mat.color.setHex(0xf8fafc);
      mat.size = 0.24;
      mat.opacity = 0.84;
      for (let i = 0; i < this._weatherCount; i++) {
        const idx = i * 3;
        this._weatherVel[idx] = (rng() - 0.5) * 1.4;
        this._weatherVel[idx + 1] = -(2.4 + rng() * 1.8);
        this._weatherVel[idx + 2] = (rng() - 0.5) * 1.4;
      }
    } else if (this._weatherMode === 'rain') {
      mat.map = this._texRainStreak || this._texParticle;
      mat.color.setHex(0xc8dcf2);
      mat.size = 0.55;
      mat.opacity = 0.65;
      for (let i = 0; i < this._weatherCount; i++) {
        const idx = i * 3;
        this._weatherVel[idx] = -2.2 + (rng() - 0.5) * 0.8;
        this._weatherVel[idx + 1] = -(18.0 + rng() * 6.5);
        this._weatherVel[idx + 2] = -1.6 + (rng() - 0.5) * 0.8;
      }
    } else if (this._weatherMode === 'dust') {
      mat.map = this._texParticle;
      mat.color.setHex(0xf5d090);
      mat.size = 0.18;
      mat.opacity = 0.34;
      for (let i = 0; i < this._weatherCount; i++) {
        const idx = i * 3;
        this._weatherVel[idx] = 0.85 + (rng() - 0.5) * 1.0;
        this._weatherVel[idx + 1] = (rng() - 0.45) * 0.45;
        this._weatherVel[idx + 2] = (rng() - 0.5) * 1.0;
      }
    } else if (this._weatherMode === 'mist') {
      mat.map = this._texParticle;
      mat.color.setHex(0xdce6f2);
      mat.size = 3.6;
      mat.opacity = 0.12;
      for (let i = 0; i < this._weatherCount; i++) {
        const idx = i * 3;
        this._weatherVel[idx] = 1.15 + (rng() - 0.5) * 0.9;
        this._weatherVel[idx + 1] = (rng() - 0.5) * 0.25;
        this._weatherVel[idx + 2] = 0.45 + (rng() - 0.5) * 0.9;
      }
    } else {
      this._weatherPoints.visible = false;
      return;
    }
    mat.needsUpdate = true;
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      if (!this.running) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyE' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.chassis.shiftUp();
        else if (e.code === 'KeyQ' || e.code === 'ControlLeft' || e.code === 'ControlRight') this.chassis.shiftDown();
        else if (e.code === 'KeyL') this.chassis.ecu.als.enabled = !this.chassis.ecu.als.enabled;
        else if (e.code === 'KeyM') this.chassis.autoShift = !this.chassis.autoShift;
        else if (e.code === 'KeyC') this.cycleCamera();
        else if (e.code === 'KeyH') this.toggleHeadlights();
        else if (e.code === 'KeyR') (this._stationIdx > 6 ? this.recoverToRoad() : this.resetStage());
        this.audio?.resume?.();
      }
      this._keys.add(e.code);
    };
    this._onKeyUp = (e) => this._keys.delete(e.code);
    this._onResize = () => this.resize();
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('resize', this._onResize);
  }

  _sampleGroundAt(x, z, yaw) {
    let best = this._stationIdx, bestD2 = Infinity;
    const lo = Math.max(0, this._stationIdx - 18);
    const hi = Math.min(this.stations.length - 1, this._stationIdx + 30);
    for (let i = lo; i <= hi; i++) {
      const s = this.stations[i];
      const d2 = (x - s.pos.x) ** 2 + (z - s.pos.z) ** 2;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    if (bestD2 > 625) {
      const cx = Math.floor(x / 20);
      const cz = Math.floor(z / 20);
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const bucket = this._stationGrid.get(`${cx + dx},${cz + dz}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const i = bucket[b];
            const s = this.stations[i];
            const d2 = (x - s.pos.x) ** 2 + (z - s.pos.z) ** 2;
            if (d2 < bestD2) { bestD2 = d2; best = i; }
          }
        }
      }
    }
    if (bestD2 > 2500) {
      for (let i = 0; i < this.stations.length; i++) {
        const s = this.stations[i];
        const d2 = (x - s.pos.x) ** 2 + (z - s.pos.z) ** 2;
        if (d2 < bestD2) { bestD2 = d2; best = i; }
      }
    }
    this._stationIdx = best;
    const st = this.stations[best];
    const prev = this.stations[Math.max(0, best - 1)];
    const next = this.stations[Math.min(this.stations.length - 1, best + 1)];
    const dx = x - st.pos.x, dz = z - st.pos.z;

    const hAt = (px, pz) => {
      const ddx = px - st.pos.x, ddz = pz - st.pos.z;
      const s = ddx * st.tx + ddz * st.tz;
      const other = s < 0 ? prev : next;
      const span = Math.max(0.5, Math.abs(other.dist - st.dist));
      const t = clamp(Math.abs(s) / span, 0, 1);
      const baseH = lerp(st.height, other.height, t);
      const camber = lerp(st.camber, other.camber, t);
      const halfW = lerp(st.halfW ?? ROAD_HALF_W, other.halfW ?? ROAD_HALF_W, t);
      const latP = ddx * st.lx + ddz * st.lz;
      const bankOffset = -clamp(latP, -halfW, halfW) * camber;
      const verge = Math.max(0, Math.abs(latP) - halfW);
      return baseH + bankOffset + Math.min(verge * 0.14, 1.1);
    };

    const eps = 0.5, fx = Math.sin(yaw), fz = Math.cos(yaw), lx = Math.cos(yaw), lz = -Math.sin(yaw);
    const out = this._groundOut;
    const lat = dx * st.lx + dz * st.lz;
    const halfW = st.halfW ?? ROAD_HALF_W;
    out.height = hAt(x, z);
    out.lat = lat;
    out.offRoad = Math.abs(lat) > halfW;
    const wor = out.wheelOffRoad;
    const fDotL = fx * st.lx + fz * st.lz;
    const lDotL = lx * st.lx + lz * st.lz;
    wor[0] = Math.abs(lat + fDotL * 1.18 + lDotL * 0.83) > halfW; // FL
    wor[1] = Math.abs(lat + fDotL * 1.18 - lDotL * 0.83) > halfW; // FR
    wor[2] = Math.abs(lat - fDotL * 1.38 + lDotL * 0.83) > halfW; // RL
    wor[3] = Math.abs(lat - fDotL * 1.38 - lDotL * 0.83) > halfW; // RR
    out.station = st;
    out.surface = this.chassis.surfaceName;
    out.slopeForward = Math.atan((hAt(x + fx * eps, z + fz * eps) - hAt(x - fx * eps, z - fz * eps)) / (2 * eps));
    out.slopeRight = Math.atan((hAt(x + lx * eps, z + lz * eps) - hAt(x - lx * eps, z - lz * eps)) / (2 * eps));
    return out;
  }

  _computePacenote(tel, nowMs) {
    const out = this._pacenoteOut;
    const curDist = this.stations[this._stationIdx].dist;

    if (this.finished || this._stationIdx >= this._finishIdx) {
      out.text = 'MÅLGÅNG!';
      out.arrow = 'finish';
      out.severity = 'green';
      out.distM = Math.max(0, Math.round(this.totalDistM - curDist));
      out.nextText = '';
      out.nextArrow = '';
      return out;
    }

    const events = this._events;
    let ev = null;
    let ev2 = null;
    for (let i = 0; i < events.length; i++) {
      if (events[i].startDist > curDist - 15) {
        ev = events[i];
        ev2 = i + 1 < events.length ? events[i + 1] : null;
        break;
      }
    }

    if (!ev) {
      out.text = 'MÅLGÅNG!';
      out.arrow = 'finish';
      out.severity = 'green';
      out.distM = Math.max(0, Math.round(this.totalDistM - curDist));
      out.nextText = '';
      out.nextArrow = '';
      return out;
    }

    const rawDist = Math.max(0, ev.startDist - curDist);
    const distM = Math.max(10, Math.round(rawDist / 10) * 10);

    if (rawDist > 150 && ev.id !== 'finish') {
      out.text = `RAK ${distM} m`;
      out.arrow = 'straight';
      out.severity = 'green';
      out.distM = distM;
      out.nextText = `SEDAN ${ev.text}`;
      out.nextArrow = ev.arrow;
    } else {
      out.text = ev.text;
      out.arrow = ev.arrow;
      out.severity = ev.severity;
      out.distM = rawDist <= 10 ? 0 : distM;
      out.nextText = ev2 ? `SEDAN ${ev2.text}` : '';
      out.nextArrow = ev2 ? ev2.arrow : '';
    }

    const timingOff = this.pacenoteTiming === 'early' ? 35 : (this.pacenoteTiming === 'late' ? -25 : 0);
    const surfName = tel?.surface || this.chassis?.surfaceName || 'gravel';
    const surfaceOff = (surfName === 'snow' || surfName === 'mud' || surfName === 'wet_tarmac') ? 22 : 0;
    const leadM = Math.max(40, clamp(65 + (tel?.speedMs ?? 0) * 2.1, 70, 145) + timingOff + surfaceOff);
    this._speakPacenote(ev, ev2, curDist, leadM, nowMs);
    return out;
  }

  _updateEffects(tel, dt, groundHeight = tel.y, offRoad = false) {
    this.carGroup.position.set(tel.x, tel.y, tel.z);
    this.carGroup.rotation.set(tel.pitch, tel.yaw, tel.roll);
    this.carBody.position.y = clamp(tel.bodyHeave ?? 0, -0.055, 0.065);
    if (this.skyDome) this.skyDome.position.set(tel.x, tel.y, tel.z);
    if (this._skyTex) this._skyTex.offset.x = (this._skyTex.offset.x + dt * 0.0022) % 1;
    if (this.mountainRing) this.mountainRing.position.set(tel.x, this._mountainBaseY, tel.z);

    if (this._steerWheel) {
      this._steerWheel.rotation.z = -this.chassis.wheelSteer * 3.8;
    }

    const groundH = groundHeight ?? tel.y;
    const clearance = Math.max(0, tel.y - groundH);
    const shScale = 1 + clamp(clearance * 0.25, 0, 0.75);
    this._shadowMesh.position.set(tel.x, groundH + 0.045, tel.z);
    this._shadowMesh.rotation.set(0, tel.yaw, 0);
    this._shadowMesh.scale.set(shScale, 1, shScale);
    this._shadowMat.opacity = clamp(0.78 * Math.exp(-clearance * 0.85), 0.06, 0.78);

    for (let i = 0; i < 4; i++) {
      if (i < 2) this.wheelSteers[i].rotation.y = this.chassis.wheelSteer;
      const wheelOff = tel.airborne ? -0.075 : clamp((tel.suspComp?.[i] ?? 0.07) - 0.07, -0.045, 0.032);
      this.wheelSteers[i].position.y = 0.325 + wheelOff;
      this.wheelAngles[i] = (this.wheelAngles[i] + tel.wheelOmega[i] * dt) % (Math.PI * 2);
      this.wheelSpins[i].rotation.x = this.wheelAngles[i];
    }
    const brakingNow = this._braking || this._keys.has('KeyS') || this._keys.has('ArrowDown') || this._keys.has('Space');
    this._brakeMat.emissiveIntensity = brakingNow ? 4.2 : 0.35;
    if (this._discMat) {
      this._discMat.emissiveIntensity = brakingNow && tel.speedMs > 4 ? 2.1 : 0.35;
    }

    const alsOn = Boolean(tel.engine?.ecu?.alsActive);
    this._alsFlame.visible = alsOn;
    if (alsOn) {
      this._alsFlame.scale.set(0.8 + Math.random() * 0.4, 0.65 + Math.random() * 0.85, 0.8 + Math.random() * 0.4);
      this._alsFlameMat.color.setHex(Math.random() > 0.35 ? 0xff7b1c : 0x38bdf8);
    }

    const drifting = !tel.airborne && Math.abs(tel.driftAngleDeg) > 9;
    const hardBraking = !tel.airborne && brakingNow && tel.speedMs > 6;
    const sliding = !tel.airborne && (tel.avgSlip > 0.14 || drifting);
    const cy = Math.cos(tel.yaw), sy = Math.sin(tel.yaw);

    // Dark crisp skidmarks from rear wheels (and front wheels under heavy braking)
    if ((sliding || hardBraking) && tel.speedMs > 2.5) {
      const skidLen = clamp(tel.speedMs * dt * 2.4, 0.65, 2.4);
      for (const side of [0.84, -0.84]) {
        this._skidDummy.position.set(tel.x + side * cy - 1.38 * sy, groundH + 0.045, tel.z - side * sy - 1.38 * cy);
        this._skidDummy.rotation.set(0, tel.yaw, 0);
        this._skidDummy.scale.set(1, 1, skidLen);
        this._skidDummy.updateMatrix();
        this._skidMesh.setMatrixAt(this._skidIdx, this._skidDummy.matrix);
        this._skidIdx = (this._skidIdx + 1) % this._skidMax;
        if (hardBraking) {
          this._skidDummy.position.set(tel.x + side * cy + 1.18 * sy, groundH + 0.045, tel.z - side * sy + 1.18 * cy);
          this._skidDummy.updateMatrix();
          this._skidMesh.setMatrixAt(this._skidIdx, this._skidDummy.matrix);
          this._skidIdx = (this._skidIdx + 1) % this._skidMax;
        }
      }
      this._skidMesh.instanceMatrix.needsUpdate = true;
    }

    // Surface & rich earthy brown off-road dust plumes (soft radial sprites with per-particle colors)
    const isOffRoadDust = Boolean(offRoad && !tel.airborne && tel.speedMs > 3);
    let dR = 0.78, dG = 0.66, dB = 0.49;
    if (isOffRoadDust) {
      dR = 0.60; dG = 0.42; dB = 0.24; // rich earthy brown off-road plume
    } else if (tel.surface === 'tarmac') {
      dR = 0.82; dG = 0.84; dB = 0.86;
    } else if (tel.surface === 'wet_tarmac') {
      dR = 0.84; dG = 0.89; dB = 0.94; // fine misty rain spray
    } else if (tel.surface === 'mud') {
      dR = 0.54; dG = 0.28; dB = 0.16; // Kenyan red laterite mud spray
    } else if (tel.surface === 'snow') {
      dR = 0.94; dG = 0.96; dB = 0.98;
    }

    const baseEmitN = (!tel.airborne && tel.speedMs > 3.5)
      ? Math.min(5, Math.floor(tel.speedMs * 0.09 + tel.avgSlip * 4 + (sliding ? 2 : 0)))
      : 0;
    const emitN = isOffRoadDust ? Math.max(baseEmitN, Math.min(8, Math.floor(tel.speedMs * 0.22 + 2))) : baseEmitN;
    const dustColors = this.dustPoints.geometry.attributes.color;
    for (let e = 0; e < emitN; e++) {
      const idx = this._pIdx * 3;
      const side = (e % 2 === 0 ? 0.84 : -0.84);
      this._pPos[idx] = tel.x + side * cy - 1.55 * sy + (Math.random() - 0.5) * 0.45;
      this._pPos[idx + 1] = tel.y + 0.22;
      this._pPos[idx + 2] = tel.z - side * sy - 1.55 * cy + (Math.random() - 0.5) * 0.45;
      this._pVel[idx] = -sy * (isOffRoadDust ? 3.0 : 2.2) + (Math.random() - 0.5) * (isOffRoadDust ? 2.8 : 1.8);
      this._pVel[idx + 1] = (isOffRoadDust ? 1.8 : 1.1) + Math.random() * (isOffRoadDust ? 2.1 : 1.4);
      this._pVel[idx + 2] = -cy * (isOffRoadDust ? 3.0 : 2.2) + (Math.random() - 0.5) * (isOffRoadDust ? 2.8 : 1.8);
      this._pCol[idx] = dR;
      this._pCol[idx + 1] = dG;
      this._pCol[idx + 2] = dB;
      this._pLife[this._pIdx] = (isOffRoadDust ? 0.95 : 0.75) + Math.random() * 0.4;
      this._pIdx = (this._pIdx + 1) % this._pCount;
    }
    for (let i = 0; i < this._pCount; i++) {
      if (this._pLife[i] > 0) {
        this._pLife[i] -= dt;
        const idx = i * 3;
        this._pPos[idx] += this._pVel[idx] * dt;
        this._pPos[idx + 1] += this._pVel[idx + 1] * dt;
        this._pPos[idx + 2] += this._pVel[idx + 2] * dt;
        if (this._pLife[i] <= 0) this._pPos[idx + 1] = -999;
      }
    }
    this.dustPoints.geometry.attributes.position.needsUpdate = true;
    dustColors.needsUpdate = true;

    // Dedicated billowing white/light-grey tire smoke on drift or hard braking
    if (this._smokePoints) {
      const smokeEmit = ((drifting && tel.speedMs > 3) || hardBraking)
        ? (drifting && hardBraking ? 6 : 4)
        : 0;
      for (let e = 0; e < smokeEmit; e++) {
        const idx = this._smokeIdx * 3;
        const side = (e % 2 === 0 ? 0.84 : -0.84);
        const axleZ = (hardBraking && e >= 2) ? 1.18 : -1.38;
        this._smokePos[idx] = tel.x + side * cy + axleZ * sy + (Math.random() - 0.5) * 0.32;
        this._smokePos[idx + 1] = groundH + 0.24;
        this._smokePos[idx + 2] = tel.z - side * sy + axleZ * cy + (Math.random() - 0.5) * 0.32;
        this._smokeVel[idx] = -sy * 1.4 + (Math.random() - 0.5) * 1.6;
        this._smokeVel[idx + 1] = 1.3 + Math.random() * 1.3;
        this._smokeVel[idx + 2] = -cy * 1.4 + (Math.random() - 0.5) * 1.6;
        this._smokeLife[this._smokeIdx] = 0.9 + Math.random() * 0.5;
        this._smokeIdx = (this._smokeIdx + 1) % this._smokeCount;
      }
      for (let i = 0; i < this._smokeCount; i++) {
        if (this._smokeLife[i] > 0) {
          this._smokeLife[i] -= dt;
          const idx = i * 3;
          this._smokePos[idx] += this._smokeVel[idx] * dt;
          this._smokePos[idx + 1] += this._smokeVel[idx + 1] * dt;
          this._smokePos[idx + 2] += this._smokeVel[idx + 2] * dt;
          this._smokeVel[idx] *= Math.max(0, 1 - 1.5 * dt);
          this._smokeVel[idx + 2] *= Math.max(0, 1 - 1.5 * dt);
          if (this._smokeLife[i] <= 0) this._smokePos[idx + 1] = -999;
        }
      }
      this._smokePoints.geometry.attributes.position.needsUpdate = true;
    }

    // Animated orange spectator smoke flare on rocky stages (zero per-frame allocations)
    if (this._flarePoints) {
      this._flarePhase += dt * 12;
      if (this._flareEmber) {
        const pulse = 0.85 + Math.sin(this._flarePhase) * 0.25;
        this._flareEmber.scale.set(pulse, pulse, pulse);
      }
      const ox = this._flareOrigin.x, oy = this._flareOrigin.y, oz = this._flareOrigin.z;
      for (let i = 0; i < this._flareCount; i++) {
        this._flareLife[i] -= dt;
        const idx = i * 3;
        if (this._flareLife[i] <= 0) {
          this._flareLife[i] = 1.8 + (i % 7) * 0.12;
          this._flarePos[idx] = ox + Math.sin(this._flarePhase + i) * 0.14;
          this._flarePos[idx + 1] = oy;
          this._flarePos[idx + 2] = oz + Math.cos(this._flarePhase + i * 1.3) * 0.14;
        } else {
          this._flarePos[idx] += (this._flareVel[idx] + Math.sin(this._flarePhase * 0.4 + i) * 0.25) * dt;
          this._flarePos[idx + 1] += this._flareVel[idx + 1] * dt;
          this._flarePos[idx + 2] += (this._flareVel[idx + 2] + Math.cos(this._flarePhase * 0.4 + i) * 0.25) * dt;
        }
      }
      this._flarePoints.geometry.attributes.position.needsUpdate = true;
    }

    // Camera-anchored weather particles (48x24x48 m wrapping volume, zero allocations)
    if (this._weatherPoints && this._weatherPoints.visible) {
      this._weatherClock += dt;
      const cx = this.camera.position.x;
      const cy = this.camera.position.y + 4;
      const cz = this.camera.position.z;
      const swayAmp = this._weatherMode === 'snow' ? 0.65 : (this._weatherMode === 'dust' ? 0.35 : 0);
      const pos = this._weatherPos;
      const vel = this._weatherVel;
      const phase = this._weatherPhase;
      for (let i = 0; i < this._weatherCount; i++) {
        const idx = i * 3;
        let px = pos[idx] + vel[idx] * dt;
        let py = pos[idx + 1] + vel[idx + 1] * dt;
        let pz = pos[idx + 2] + vel[idx + 2] * dt;
        if (swayAmp > 0) {
          const ph = phase[i] + this._weatherClock * 1.6;
          px += Math.sin(ph) * swayAmp * dt;
          pz += Math.cos(ph * 0.85) * swayAmp * dt;
        }
        let dx = px - cx;
        if (dx > 24 || dx < -24) px = cx + ((((dx + 24) % 48) + 48) % 48 - 24);
        let dy = py - cy;
        if (dy > 12 || dy < -12) py = cy + ((((dy + 12) % 24) + 24) % 24 - 12);
        let dz = pz - cz;
        if (dz > 24 || dz < -24) pz = cz + ((((dz + 24) % 48) + 48) % 48 - 24);
        pos[idx] = px;
        pos[idx + 1] = py;
        pos[idx + 2] = pz;
      }
      this._weatherPoints.geometry.attributes.position.needsUpdate = true;
    }
  }

  _updateCamera(tel, dt) {
    const mode = CAMERAS[this.cameraIdx];
    const isCockpit = mode === 'COCKPIT';
    if (this._exteriorCabin) this._exteriorCabin.visible = !isCockpit;
    if (this.interiorGroup) this.interiorGroup.visible = isCockpit;

    if ((tel.landingImpact ?? 0) > 0.08) {
      this._camThump = Math.max(this._camThump, clamp(tel.landingImpact * 0.14, 0, 0.18));
    }
    this._camThump *= Math.exp(-dt * 14);

    if (isCockpit) {
      this._dashTimer += dt;
      this._updateCockpitDash(tel, false);
    }

    const apexOff = clamp(this._steerSmooth * 1.4 + tel.vy * 0.12, -2.0, 2.0);
    const sy = Math.sin(tel.yaw), cy = Math.cos(tel.yaw), lx = cy, lz = -sy;

    const targetRoll = clamp(-(tel.ay ?? 0) * 0.0085 - this._steerSmooth * 0.032, -0.085, 0.085);
    this._camRoll = lerp(this._camRoll, targetRoll, clamp(dt * 8.5, 0, 1));

    if (isCockpit) {
      this.carGroup.updateMatrixWorld(true);
      let vibY = 0, vibX = 0;
      if (!tel.airborne && (tel.surface === 'gravel' || tel.surface === 'mud') && tel.speedMs > 3) {
        this._vibPhase += dt * (28 + tel.speedMs * 1.2);
        const amp = 0.005 * clamp(tel.speedMs / 35, 0, 1);
        vibY = Math.sin(this._vibPhase) * amp;
        vibX = Math.cos(this._vibPhase * 0.7) * amp * 0.5;
      }
      const targetGShift = clamp(-(tel.ax ?? 0) * 0.004, -0.035, 0.035);
      this._cockpitGShift = lerp(this._cockpitGShift, targetGShift, clamp(dt * 10, 0, 1));
      this._cockpitEye.set(0.28 + vibX, 1.15 + vibY - this._camThump, 0.06 + this._cockpitGShift);
      this.carBody.localToWorld(this._cockpitEye);
      this._cockpitTarget.set(0.28 + apexOff, 1.07 - this._camThump * 0.65, 14.0);
      this.carBody.localToWorld(this._cockpitTarget);
      this._cockpitUp.set(0, 1, 0).applyQuaternion(this.carGroup.quaternion).lerp(this._worldUp, 0.35).normalize();
      this.camera.up.copy(this._cockpitUp);
      this.camera.position.copy(this._cockpitEye);
      this.camera.lookAt(this._cockpitTarget);
      const targetCockpitFov = clamp(76 + (tel.speedKmh ?? 0) * 0.045, 76, 84);
      this.camera.fov = (this.camera.fov >= 75 && this.camera.fov <= 85)
        ? lerp(this.camera.fov, targetCockpitFov, clamp(dt * 8, 0, 1))
        : targetCockpitFov;
    } else if (mode === 'CHASE') {
      const lead = clamp(tel.vy * 0.14, -1.6, 1.6);
      this._tmpCamPos.set(tel.x - sy * 4.9 + lx * lead, tel.y + 1.88 - this._camThump * 0.5, tel.z - cy * 4.9 + lz * lead);
      this._tmpCamLook.set(tel.x + sy * 10.5 + lx * apexOff * 0.65, tel.y + 1.05 - this._camThump * 0.3, tel.z + cy * 10.5 + lz * apexOff * 0.65);
      this._camPos.lerp(this._tmpCamPos, clamp(dt * 9.5, 0, 1));
      this._camLook.lerp(this._tmpCamLook, clamp(dt * 12, 0, 1));
      this._camFwd.subVectors(this._camLook, this._camPos).normalize();
      this._camRight.crossVectors(this._camFwd, this._worldUp).normalize();
      this._camUpTilted.copy(this._worldUp).multiplyScalar(Math.cos(this._camRoll)).addScaledVector(this._camRight, Math.sin(this._camRoll));
      this.camera.up.copy(this._camUpTilted);
      this.camera.position.copy(this._camPos);
      this.camera.lookAt(this._camLook);
      this.camera.fov = lerp(this.camera.fov, clamp(58 + tel.speedKmh * 0.12, 58, 78), clamp(dt * 5, 0, 1));
    } else if (mode === 'BONNET') {
      this._tmpCamPos.set(tel.x + sy * 0.62, tel.y + 1.38 - this._camThump * 0.7, tel.z + cy * 0.62);
      this._tmpCamLook.set(tel.x + sy * 18, tel.y + 1.05 - tel.pitch * 8, tel.z + cy * 18);
      const bonnetRoll = this._camRoll * 0.45;
      this._camFwd.subVectors(this._tmpCamLook, this._tmpCamPos).normalize();
      this._camRight.crossVectors(this._camFwd, this._worldUp).normalize();
      this._camUpTilted.copy(this._worldUp).multiplyScalar(Math.cos(bonnetRoll)).addScaledVector(this._camRight, Math.sin(bonnetRoll));
      this.camera.up.copy(this._camUpTilted);
      this.camera.position.copy(this._tmpCamPos);
      this.camera.lookAt(this._tmpCamLook);
      this.camera.fov = 66;
    } else {
      this.camera.up.copy(this._worldUp);
      this.camera.position.set(tel.x + sy * 2.1, tel.y + 0.56 - this._camThump * 0.6, tel.z + cy * 2.1);
      this.camera.lookAt(tel.x + sy * 20, tel.y + 0.52 - tel.pitch * 8, tel.z + cy * 20);
      this.camera.fov = 72;
    }
    this.camera.updateProjectionMatrix();

    // Texel-snapped directional shadow frustum centered ahead of the car
    const aheadX = Math.round((tel.x + sy * 22) / 1.5) * 1.5;
    const aheadZ = Math.round((tel.z + cy * 22) / 1.5) * 1.5;
    const sunOff = this._sunOffset;
    this.sun.target.position.set(aheadX, tel.y, aheadZ);
    this.sun.position.set(aheadX + sunOff.x, tel.y + sunOff.y, aheadZ + sunOff.z);
    this.sun.target.updateMatrixWorld();
  }

  _pollGamepad() {
    const st = this._gpState;
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      this.gamepadConnected = false;
      st.connected = false;
      st.throttle = st.brake = st.steer = st.handbrake = 0;
      return st;
    }
    const pads = navigator.getGamepads();
    let pad = null;
    if (pads) {
      for (let i = 0; i < pads.length; i++) {
        const g = pads[i];
        if (g && g.connected) { pad = g; if (g.mapping === 'standard') break; }
      }
    }
    if (!pad) {
      this.gamepadConnected = false;
      st.connected = false;
      st.throttle = st.brake = st.steer = st.handbrake = 0;
      this._gpPrevButtons.up = this._gpPrevButtons.down = this._gpPrevButtons.als = false;
      return st;
    }
    this.gamepadConnected = true;
    st.connected = true;
    const rawX = pad.axes[0] ?? 0, ax = Math.abs(rawX);
    st.steer = ax > 0.08 ? -Math.sign(rawX) * ((ax - 0.08) / 0.92) : 0;
    const rt = pad.buttons[7]?.value ?? 0, lt = pad.buttons[6]?.value ?? 0;
    st.throttle = rt > 0.02 ? clamp(rt, 0, 1) : 0;
    st.brake = lt > 0.02 ? clamp(lt, 0, 1) : 0;
    st.handbrake = (pad.buttons[0]?.pressed || pad.buttons[1]?.pressed || (pad.buttons[0]?.value ?? 0) > 0.5 || (pad.buttons[1]?.value ?? 0) > 0.5) ? 1 : 0;

    const rb = Boolean(pad.buttons[5]?.pressed);
    const lb = Boolean(pad.buttons[4]?.pressed);
    const btnY = Boolean(pad.buttons[3]?.pressed);
    if (rb && !this._gpPrevButtons.up) { this.chassis.shiftUp(); this.audio?.resume?.(); }
    if (lb && !this._gpPrevButtons.down) { this.chassis.shiftDown(); this.audio?.resume?.(); }
    if (btnY && !this._gpPrevButtons.als) { this.chassis.ecu.als.enabled = !this.chassis.ecu.als.enabled; this.audio?.resume?.(); }
    this._gpPrevButtons.up = rb;
    this._gpPrevButtons.down = lb;
    this._gpPrevButtons.als = btnY;
    return st;
  }

  setVoiceEnabled(bool) {
    this.voiceEnabled = Boolean(bool);
    if (!this.voiceEnabled) {
      this._cancelSpeech();
    }
    return this.voiceEnabled;
  }

  setPacenoteTiming(mode) {
    if (mode === 'early' || mode === 'normal' || mode === 'late') {
      this.pacenoteTiming = mode;
    }
    return this.pacenoteTiming;
  }

  setHeadlights(on) {
    this.headlightsOn = Boolean(on);
    if (this._headlightL) this._headlightL.visible = this.headlightsOn;
    if (this._headlightR) this._headlightR.visible = this.headlightsOn;
    if (this._headLensMat) {
      this._headLensMat.emissiveIntensity = this.headlightsOn ? 3.2 : 1.1;
    }
    return this.headlightsOn;
  }

  toggleHeadlights() {
    return this.setHeadlights(!this.headlightsOn);
  }

  _cancelSpeech() {
    this._speechQueue.length = 0;
    if (this._currentUtt) {
      this._currentUtt.onend = null;
      this._currentUtt.onerror = null;
      this._currentUtt = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  _dispatchSpeech(text) {
    if (!this.voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'sv-SE';
      utt.rate = 1.22;
      const advance = () => {
        if (this._currentUtt === utt) this._currentUtt = null;
        if (!this.voiceEnabled || this._speechQueue.length === 0) return;
        const nextText = this._speechQueue.shift();
        if (nextText) this._dispatchSpeech(nextText);
      };
      utt.onend = advance;
      utt.onerror = advance;
      this._currentUtt = utt;
      window.speechSynthesis.speak(utt);
    } catch {}
  }

  _speakRaw(text, nowMs, immediate = false) {
    if (!this.voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this._lastSpeakMs = nowMs;
    if (immediate) {
      this._cancelSpeech();
      this._dispatchSpeech(text);
      return;
    }
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        if (this._speechQueue.length >= 2) this._speechQueue.shift();
        this._speechQueue.push(text);
      } else {
        this._dispatchSpeech(text);
      }
    } catch {}
  }

  _speakPacenote(ev, ev2, curDist, leadM, nowMs) {
    if (!this.voiceEnabled || !this.startedRun || this.countdown > 0 || this.finished) return;
    if (!ev || ev.id === 'finish') return;
    if (this._spokenEventIds.has(ev.id)) return;
    if (ev.startDist - curDist > leadM) return;
    if (nowMs - this._lastSpeakMs < 850) return;

    this._spokenEventIds.add(ev.id);
    let utterance = ev.spokenText;
    if (ev2 && ev2.startDist - ev.apexDist <= 70 && !this._spokenEventIds.has(ev2.id)) {
      this._spokenEventIds.add(ev2.id);
      if (ev2.id === 'finish') {
        utterance = `${ev.spokenText}, sedan målgång`;
      } else {
        utterance = `${ev.spokenText}, sedan ${ev2.spokenText.toLowerCase()}`;
      }
    }
    this._speakRaw(utterance, nowMs);
  }

  _bestKey() {
    return `${BEST_STORAGE_KEY}_${this.stageDef?.id || 'finland'}`;
  }

  _loadBest() {
    let bestTime = null;
    let bestSplits = [null, null];
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(this._bestKey());
        if (raw) {
          const data = JSON.parse(raw);
          if (typeof data.bestTime === 'number' && data.bestTime > 0) bestTime = data.bestTime;
          if (Array.isArray(data.bestSplits)) {
            bestSplits = [
              typeof data.bestSplits[0] === 'number' ? data.bestSplits[0] : null,
              typeof data.bestSplits[1] === 'number' ? data.bestSplits[1] : null,
            ];
          }
        }
        const careerRaw = window.localStorage.getItem(CAREER_STORAGE_KEY);
        if (careerRaw) {
          const cData = JSON.parse(careerRaw);
          const rec = cData?.records?.[this.stageDef?.id || 'finland'];
          if (rec && typeof rec.bestTime === 'number' && rec.bestTime > 0 && (bestTime === null || rec.bestTime <= bestTime)) {
            bestTime = rec.bestTime;
            if (Array.isArray(rec.bestSplits)) {
              bestSplits = [
                typeof rec.bestSplits[0] === 'number' ? rec.bestSplits[0] : bestSplits[0],
                typeof rec.bestSplits[1] === 'number' ? rec.bestSplits[1] : bestSplits[1],
              ];
            }
          }
        }
      }
    } catch {}
    return { bestTime, bestSplits };
  }

  _saveBest() {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem(this._bestKey(), JSON.stringify({ bestTime: this.bestTime, bestSplits: this.bestSplits }));
      }
    } catch {}
  }

  drawMinimap(canvasEl) {
    if (!canvasEl) return;
    if (this._minimapCanvas !== canvasEl) {
      this._minimapCanvas = canvasEl;
      this._minimapCtx = canvasEl.getContext('2d');
    }
    const ctx = this._minimapCtx;
    if (!ctx) return;
    const w = canvasEl.width, h = canvasEl.height;
    if (w <= 0 || h <= 0) return;

    const pad = 10, b = this._mapBounds;
    const scale = Math.min((w - pad * 2) / b.spanX, (h - pad * 2) / b.spanZ);
    const ox = (w - b.spanX * scale) * 0.5, oz = (h - b.spanZ * scale) * 0.5;
    const pts = this._minimapPts;

    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 3) {
      const cx = w - ox - (pts[i] - b.minX) * scale;
      const cy = h - oz - (pts[i + 1] - b.minZ) * scale;
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.stroke();
    ctx.lineWidth = 2.0;
    ctx.strokeStyle = '#64748b';
    ctx.stroke();

    if (this._stationIdx > 0) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < pts.length; i += 3) {
        if (pts[i + 2] > this._stationIdx) break;
        const cx = w - ox - (pts[i] - b.minX) * scale;
        const cy = h - oz - (pts[i + 1] - b.minZ) * scale;
        if (!started) { ctx.moveTo(cx, cy); started = true; }
        else ctx.lineTo(cx, cy);
      }
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#00d4ff';
      ctx.stroke();
    }

    const s1 = this.stations[this._split1Idx], s2 = this.stations[this._split2Idx];
    ctx.fillStyle = this.split1Time !== null ? '#22c55e' : '#facc15';
    ctx.beginPath();
    ctx.arc(w - ox - (s1.pos.x - b.minX) * scale, h - oz - (s1.pos.z - b.minZ) * scale, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = this.split2Time !== null ? '#22c55e' : '#facc15';
    ctx.beginPath();
    ctx.arc(w - ox - (s2.pos.x - b.minX) * scale, h - oz - (s2.pos.z - b.minZ) * scale, 2.8, 0, Math.PI * 2);
    ctx.fill();

    const st0 = this.stations[0], stF = this.stations[this._finishIdx];
    ctx.fillStyle = '#ff5a1f';
    ctx.beginPath();
    ctx.arc(w - ox - (st0.pos.x - b.minX) * scale, h - oz - (st0.pos.z - b.minZ) * scale, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(w - ox - (stF.pos.x - b.minX) * scale, h - oz - (stF.pos.z - b.minZ) * scale, 3.8, 0, Math.PI * 2);
    ctx.fill();

    // Player PB Ghost Car ("Spöke") as glowing cyan diamond on minimap (never draw AI rivals!)
    if (this._hasGhost && this._ghostPos) {
      const gx = w - ox - (this._ghostPos.x - b.minX) * scale;
      const gy = h - oz - (this._ghostPos.z - b.minZ) * scale;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(gx, gy - 4.6);
      ctx.lineTo(gx + 4.6, gy);
      ctx.lineTo(gx, gy + 4.6);
      ctx.lineTo(gx - 4.6, gy);
      ctx.closePath();
      ctx.shadowColor = '#00e5ff';
      ctx.shadowBlur = 7;
      ctx.fillStyle = '#00e5ff';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();
    }

    const carX = w - ox - (this.chassis.x - b.minX) * scale;
    const carY = h - oz - (this.chassis.z - b.minZ) * scale;
    const dfx = -Math.sin(this.chassis.yaw), dfy = -Math.cos(this.chassis.yaw);
    ctx.beginPath();
    ctx.moveTo(carX + dfx * 6.8, carY + dfy * 6.8);
    ctx.lineTo(carX - dfx * 4.4 + dfy * 4.2, carY - dfy * 4.4 - dfx * 4.2);
    ctx.lineTo(carX - dfx * 4.4 - dfy * 4.2, carY - dfy * 4.4 + dfx * 4.2);
    ctx.closePath();
    ctx.fillStyle = '#ff5a1f';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  setMenuMode(active) {
    this.menuMode = Boolean(active);
    if (this._ghostGroup) {
      this._ghostGroup.visible = !this.menuMode && this._hasGhost;
    }
    if (this.menuMode) {
      if (!this.running) this.start();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      if (this.audio?.initialized && this.audio.ctx && this.audio.busGain) {
        this.audio.busGain.gain.setTargetAtTime(0, this.audio.ctx.currentTime, 0.03);
      }
    } else {
      this._camRoll = 0;
      if (this.audio?.initialized && this.audio.ctx && this.audio.busGain) {
        this.audio.busGain.gain.setTargetAtTime(this.finished ? 0.32 : 1.0, this.audio.ctx.currentTime, 0.05);
      }
    }
    return this.menuMode;
  }

  // Harmless no-op kept for backward compatibility (AI opponent cars removed in favor of Player PB Ghost Car)
  setRivals() {}

  _loadGhostForStage() {
    const loaded = loadStageGhost(this.stageDef?.id);
    if (loaded && Array.isArray(loaded.samples) && loaded.samples.length >= 14) {
      this._ghostData = loaded;
      this._hasGhost = true;
    } else {
      this._ghostData = null;
      this._hasGhost = false;
    }
    this._ghostCursor = 0;
    this._ghostStationHint = 0;
    this._ghostDeltaSec = this._hasGhost ? 0 : null;
    if (this._ghostGroup) {
      this._ghostGroup.visible = !this.menuMode && this._hasGhost;
    }
  }

  _recordGhostSample(tel, timeSec = this.stageTime) {
    this._ghostRec.push(timeSec, tel.x, tel.y, tel.z, tel.yaw, tel.pitch, tel.roll);
  }

  _findStationDistAt(x, z, hintIdx = 0) {
    const sts = this.stations;
    if (!sts || !sts.length) return 0;
    const maxIdx = sts.length - 1;
    let best = clamp(hintIdx, 0, maxIdx);
    let bestD2 = Infinity;
    const lo = Math.max(0, best - 14);
    const hi = Math.min(maxIdx, best + 24);
    for (let i = lo; i <= hi; i++) {
      const s = sts[i];
      const d2 = (x - s.pos.x) ** 2 + (z - s.pos.z) ** 2;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    if (bestD2 > 625) {
      const cx = Math.floor(x / 20);
      const cz = Math.floor(z / 20);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = this._stationGrid.get(`${cx + dx},${cz + dz}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const i = bucket[b];
            const s = sts[i];
            const d2 = (x - s.pos.x) ** 2 + (z - s.pos.z) ** 2;
            if (d2 < bestD2) { bestD2 = d2; best = i; }
          }
        }
      }
    }
    this._ghostStationHint = best;
    const st = sts[best];
    const along = (x - st.pos.x) * st.tx + (z - st.pos.z) * st.tz;
    return clamp(st.dist + along, 0, this.totalDistM);
  }

  _updateGhost(tel, playerDistM) {
    if (!this._hasGhost || !this._ghostData?.samples || this._ghostData.samples.length < 14) {
      if (this._ghostGroup) this._ghostGroup.visible = false;
      this._ghostDeltaSec = null;
      return;
    }
    if (this._ghostGroup) this._ghostGroup.visible = !this.menuMode;

    const samples = this._ghostData.samples;
    const numSamples = Math.floor(samples.length / 7);
    const t = this.stageTime;
    const lastBase = (numSamples - 1) * 7;

    let gx, gy, gz, gyaw, gpitch, groll;
    if (t <= samples[0]) {
      gx = samples[1];
      gy = samples[2];
      gz = samples[3];
      gyaw = samples[4];
      gpitch = samples[5];
      groll = samples[6];
      this._ghostCursor = 0;
    } else if (t >= samples[lastBase]) {
      gx = samples[lastBase + 1];
      gy = samples[lastBase + 2];
      gz = samples[lastBase + 3];
      gyaw = samples[lastBase + 4];
      gpitch = samples[lastBase + 5];
      groll = samples[lastBase + 6];
      this._ghostCursor = Math.max(0, numSamples - 2);
    } else {
      if (this._ghostCursor > numSamples - 2 || t < samples[this._ghostCursor * 7]) {
        // Binary search to locate bracket [lo, lo + 1]
        let lo = 0;
        let hi = numSamples - 2;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (samples[mid * 7] <= t) lo = mid;
          else hi = mid - 1;
        }
        this._ghostCursor = lo;
      } else {
        while (this._ghostCursor < numSamples - 2 && samples[(this._ghostCursor + 1) * 7] <= t) {
          this._ghostCursor++;
        }
      }
      const i0 = this._ghostCursor * 7;
      const i1 = i0 + 7;
      const spanT = Math.max(1e-4, samples[i1] - samples[i0]);
      const alpha = clamp((t - samples[i0]) / spanT, 0, 1);
      gx = lerp(samples[i0 + 1], samples[i1 + 1], alpha);
      gy = lerp(samples[i0 + 2], samples[i1 + 2], alpha);
      gz = lerp(samples[i0 + 3], samples[i1 + 3], alpha);
      let dYaw = samples[i1 + 4] - samples[i0 + 4];
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      gyaw = samples[i0 + 4] + dYaw * alpha;
      gpitch = lerp(samples[i0 + 5], samples[i1 + 5], alpha);
      groll = lerp(samples[i0 + 6], samples[i1 + 6], alpha);
    }

    if (this._ghostGroup) {
      this._ghostGroup.position.set(gx, gy, gz);
      this._ghostGroup.rotation.set(gpitch, gyaw, groll);
    }

    const ghostDistM = this._findStationDistAt(gx, gz, this._ghostStationHint);
    this._ghostPos.x = gx;
    this._ghostPos.y = gy;
    this._ghostPos.z = gz;
    this._ghostPos.yaw = gyaw;
    this._ghostPos.distM = ghostDistM;
    this._ghostDeltaSec = this.startedRun
      ? clamp((ghostDistM - playerDistM) / Math.max(tel?.speedMs ?? 0, 14), -99, 99)
      : 0;
  }

  _spawnCrashDust(x, y, z, severity = 0.5) {
    if (!this.dustPoints) return;
    const count = Math.max(6, Math.round(6 + severity * 14));
    const dustColors = this.dustPoints.geometry.attributes.color;
    for (let e = 0; e < count; e++) {
      const idx = this._pIdx * 3;
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * (3.5 + severity * 4.5);
      this._pPos[idx] = x + (Math.random() - 0.5) * 0.6;
      this._pPos[idx + 1] = y + 0.15 + Math.random() * 0.5;
      this._pPos[idx + 2] = z + (Math.random() - 0.5) * 0.6;
      this._pVel[idx] = Math.cos(ang) * spd;
      this._pVel[idx + 1] = 1.6 + Math.random() * (2.4 + severity * 2.5);
      this._pVel[idx + 2] = Math.sin(ang) * spd;
      this._pCol[idx] = 0.64;
      this._pCol[idx + 1] = 0.50;
      this._pCol[idx + 2] = 0.34;
      this._pLife[this._pIdx] = 0.65 + Math.random() * 0.45;
      this._pIdx = (this._pIdx + 1) % this._pCount;
    }
    this.dustPoints.geometry.attributes.position.needsUpdate = true;
    dustColors.needsUpdate = true;
  }

  _resolveHitboxCollisions() {
    if (!this._hitboxes.length) return;
    const cellSize = 12;
    const carRadius = 0.98;
    const cx = Math.floor(this.chassis.x / cellSize);
    const cz = Math.floor(this.chassis.z / cellSize);
    const sy = Math.sin(this.chassis.yaw);
    const cy = Math.cos(this.chassis.yaw);
    const stamp = ++this._hitboxStampId;

    for (let dxCell = -1; dxCell <= 1; dxCell++) {
      for (let dzCell = -1; dzCell <= 1; dzCell++) {
        const cell = this._hitboxGrid.get(`${cx + dxCell},${cz + dzCell}`);
        if (!cell) continue;
        for (let b = 0; b < cell.length; b++) {
          const obsIdx = cell[b];
          if (this._hitboxStamp[obsIdx] === stamp) continue;
          this._hitboxStamp[obsIdx] = stamp;

          const obs = this._hitboxes[obsIdx];
          const sumR = carRadius + obs.r;
          const sumR2 = sumR * sumR;

          // Test car center + front/rear bumper offsets (±1.15 m along forward vector)
          const px = this.chassis.x;
          const pz = this.chassis.z;
          let bestPen = 0;
          let bestDx = 0;
          let bestDz = 0;
          let bestDist = 0;

          for (let h = -1; h <= 1; h++) {
            const off = h * 1.15;
            const ddx = (px + sy * off) - obs.x;
            const ddz = (pz + cy * off) - obs.z;
            const d2 = ddx * ddx + ddz * ddz;
            if (d2 < sumR2) {
              const dist = Math.sqrt(d2);
              const pen = sumR - dist;
              if (pen > bestPen) {
                bestPen = pen;
                bestDx = ddx;
                bestDz = ddz;
                bestDist = dist;
              }
            }
          }

          if (bestPen > 0) {
            const nx = bestDist > 1e-4 ? bestDx / bestDist : -sy;
            const nz = bestDist > 1e-4 ? bestDz / bestDist : -cy;
            const col = this.chassis.applyObstacleCollision(nx, nz, bestPen, obs.stiffness);
            if (col.hit && col.impactSpeed > 1.8 && this._crashCooldown <= 0) {
              this._crashCooldown = 0.14;
              this._camThump = Math.max(this._camThump, clamp(col.severity * 0.24, 0.05, 0.24));
              this.audio?.playCrashThud?.(col.severity);
              this._spawnCrashDust(obs.x + nx * obs.r, this.chassis.y + 0.35, obs.z + nz * obs.r, col.severity);
            }
          }
        }
      }
    }
  }

  _computeRaceStanding() {
    return { position: 1, totalRacers: 1, rivalsSummary: this._rivalsSummary };
  }

  _tick = (nowMs) => {
    if (!this.running) return;
    const dt = this._lastTime ? clamp((nowMs - this._lastTime) / 1000, 1 / 120, 0.04) : 1 / 60;
    this._lastTime = nowMs;

    if (this.menuMode) {
      this._menuOrbitAngle += dt * 0.24;
      const tel = this.chassis.getTelemetry();
      const st0 = this.stations[0];
      const baseH = st0?.height ?? tel.y;
      const rad = 6.2 + Math.sin(this._menuOrbitAngle * 0.7) * 1.5;
      const elev = 1.95 + Math.sin(this._menuOrbitAngle * 0.45) * 0.65;
      const camX = tel.x + Math.sin(this._menuOrbitAngle) * rad;
      const camZ = tel.z + Math.cos(this._menuOrbitAngle) * rad;
      this.camera.up.copy(this._worldUp);
      this.camera.position.set(camX, baseH + elev, camZ);
      this.camera.lookAt(tel.x, baseH + 0.78, tel.z + 0.4);
      this.camera.fov = 56;
      this.camera.updateProjectionMatrix();

      if (this._exteriorCabin) this._exteriorCabin.visible = true;
      if (this.interiorGroup) this.interiorGroup.visible = false;
      this._updateEffects(tel, dt, baseH, false);

      const sunOff = this._sunOffset;
      this.sun.target.position.set(tel.x, baseH, tel.z + 10);
      this.sun.position.set(tel.x + sunOff.x, baseH + sunOff.y, tel.z + 10 + sunOff.z);
      this.sun.target.updateMatrixWorld();

      this._renderFrame();
      this._rafId = requestAnimationFrame(this._tick);
      return;
    }

    const k = this._keys, gp = this._pollGamepad();
    const keyThrottle = (k.has('KeyW') || k.has('ArrowUp')) ? 1 : 0;
    const keyBrake = (k.has('KeyS') || k.has('ArrowDown')) ? 1 : 0;
    const keySteer = ((k.has('KeyA') || k.has('ArrowLeft')) ? 1 : 0) - ((k.has('KeyD') || k.has('ArrowRight')) ? 1 : 0);
    const keyHb = k.has('Space') ? 1 : 0;

    let throttle = 0;
    let handbrake = 0;
    let steerOut = 0;

    if (this.finished) {
      // Smooth automatic stop past finish gantry
      this._steerSmooth = 0;
      this._brakeSmooth = 0.55;
      const curSpeedMs = Math.hypot(this.chassis.vx, this.chassis.vy);
      handbrake = curSpeedMs < 3 ? 1 : 0;
      throttle = 0;
      steerOut = 0;
    } else {
      throttle = keyThrottle > 0 ? keyThrottle : gp.throttle;
      handbrake = keyHb > 0 ? keyHb : gp.handbrake;
      if (keyBrake > 0) {
        this._brakeSmooth = Math.min(1, this._brakeSmooth + dt / 0.16);
      } else if (gp.brake > 0) {
        this._brakeSmooth = gp.brake;
      } else {
        this._brakeSmooth = Math.max(0, this._brakeSmooth - dt / 0.10);
      }
      const rawSteer = keySteer !== 0 ? keySteer : gp.steer;
      const slideDir = Math.abs(this.chassis.vy) > 0.6 ? Math.sign(this.chassis.vy) : 0;
      const fastCounter = keySteer !== 0 && (
        (Math.abs(this._steerSmooth) > 0.02 && Math.sign(keySteer) !== Math.sign(this._steerSmooth)) ||
        (slideDir !== 0 && Math.sign(keySteer) === slideDir)
      );
      const steerRate = keySteer !== 0 ? (fastCounter ? 10.5 : 3.8) : (gp.steer !== 0 ? 18.0 : 9.8);
      this._steerSmooth += (rawSteer - this._steerSmooth) * clamp(dt * steerRate, 0, 1);
      steerOut = Math.sign(this._steerSmooth) * Math.pow(Math.abs(this._steerSmooth), 1.45);
    }

    if (this.countdown > 0) {
      const preCeil = Math.ceil(this.countdown);
      if (preCeil !== this._lastCountdownSpoken && preCeil >= 1 && preCeil <= 3) {
        this._lastCountdownSpoken = preCeil;
        this.audio?.playCountdownBeep?.(false);
        this._speakRaw(preCeil === 3 ? 'Tre' : (preCeil === 2 ? 'Två' : 'Ett'), nowMs, true);
      }
      this.countdown = Math.max(0, this.countdown - dt);
      if (this.countdown <= 0 && !this._goSpoken) {
        this._goSpoken = true;
        this.startedRun = true;
        this.audio?.playCountdownBeep?.(true);
        this._speakRaw('Kör!', nowMs, true);
      }
    }
    const holdingLaunch = this.countdown > 0;
    this._braking = !holdingLaunch && (this._brakeSmooth > 0.05 || handbrake > 0.5);

    const ground = this._sampleGroundAt(this.chassis.x, this.chassis.z, this.chassis.yaw);
    const si = this._stepInput;
    if (holdingLaunch) {
      si.throttle = throttle;
      si.brake = 0;
      si.steer = 0;
      si.handbrake = 0;
      si.clutchPedal = 1;
      si.launchHold = true;
    } else if (this.finished) {
      si.throttle = 0;
      si.brake = 0.55;
      si.steer = 0;
      si.handbrake = handbrake;
      si.clutchPedal = 0;
      si.launchHold = false;
    } else {
      si.throttle = throttle;
      si.brake = this._brakeSmooth;
      si.steer = steerOut;
      si.handbrake = handbrake;
      si.clutchPedal = 0;
      si.launchHold = false;
    }

    const tel = this.chassis.step(si, dt, ground);

    this._crashCooldown = Math.max(0, this._crashCooldown - dt);

    const halfW = ground.station?.halfW ?? ROAD_HALF_W;
    const barrierW = ground.station?.barrierW ?? BARRIER_W;
    const offRoad = Math.abs(ground.lat) > halfW;
    if (offRoad && !holdingLaunch) {
      // Smooth soft-verge rolling drag (no sudden teleport or vertical launch!)
      const vergeFrac = clamp((Math.abs(ground.lat) - halfW) / Math.max(0.5, barrierW - halfW), 0, 1);
      const dragFactor = Math.max(0, 1 - (0.45 + 1.15 * vergeFrac) * dt);
      this.chassis.vx *= dragFactor;
      this.chassis.vy *= Math.max(0, 1 - 1.2 * dt);
      if (Math.abs(ground.lat) > barrierW) {
        const sign = Math.sign(ground.lat), st = ground.station;
        const excess = Math.abs(ground.lat) - barrierW;
        // Smooth physical glancing deflection along outer barrier/guardrail (zero vertical launch!)
        const col = this.chassis.applyObstacleCollision(-sign * st.lx, -sign * st.lz, excess, 0.62);
        const along = (this.chassis.x - st.pos.x) * st.tx + (this.chassis.z - st.pos.z) * st.tz;
        const latAfter = (this.chassis.x - st.pos.x) * st.lx + (this.chassis.z - st.pos.z) * st.lz;
        if (Math.abs(latAfter) > barrierW) {
          this.chassis.x = st.pos.x + st.tx * along + st.lx * sign * barrierW;
          this.chassis.z = st.pos.z + st.tz * along + st.lz * sign * barrierW;
        }
        if (col.hit && col.impactSpeed > 2.4 && this._crashCooldown <= 0) {
          this._crashCooldown = 0.14;
          const scrapeSev = clamp(col.severity * 0.72, 0.05, 0.85);
          this._camThump = Math.max(this._camThump, clamp(scrapeSev * 0.22, 0.04, 0.20));
          this.audio?.playCrashThud?.(scrapeSev);
          this._spawnCrashDust(this.chassis.x, this.chassis.y + 0.35, this.chassis.z, scrapeSev * 0.8);
        }
      }
    }

    if (!holdingLaunch && !this.menuMode && !this.finished) {
      this._resolveHitboxCollisions();
    }

    if (tel.speedKmh > this.topSpeedKmh) this.topSpeedKmh = tel.speedKmh;

    const distM = ground.station.dist;
    const progress = clamp(distM / this.totalDistM, 0, 1);
    if (!holdingLaunch && !this.startedRun && (tel.speedMs > 1.0 || distM > 2)) this.startedRun = true;
    if (this.startedRun && !this.finished) {
      if (this._ghostRec.length === 0) {
        this._recordGhostSample(tel, 0);
      }
      this.stageTime += dt;
      this._ghostRecTimer += dt;
      while (this._ghostRecTimer >= 0.25) {
        this._ghostRecTimer -= 0.25;
        this._recordGhostSample(tel, this.stageTime);
      }
      if (this.split1Time === null && progress >= 0.33) {
        this.split1Time = this.stageTime;
        if (this.bestSplits[0] !== null) this.splitDelta = this.split1Time - this.bestSplits[0];
      }
      if (this.split2Time === null && progress >= 0.66) {
        this.split2Time = this.stageTime;
        if (this.bestSplits[1] !== null) this.splitDelta = this.split2Time - this.bestSplits[1];
      }
    }

    this._updateGhost(tel, distM);

    if (!this.finished && this._stationIdx >= this._finishIdx) {
      this.finished = true;
      this._spokenEventIds.add('finish');
      this._speakRaw('Målgång!', nowMs, true);
      this._recordGhostSample(tel, this.stageTime);
      const ghostSave = saveStageGhost(this.stageDef.id, this.stageTime, this._ghostRec, '');
      this._ghostSaved = Boolean(ghostSave?.saved);
      if (ghostSave?.saved && ghostSave.ghost) {
        this._ghostData = ghostSave.ghost;
        this._hasGhost = true;
      }

      if (this.split1Time === null) this.split1Time = this.stageTime;
      if (this.split2Time === null) this.split2Time = this.stageTime;
      if (this.bestTime !== null) this.splitDelta = this.stageTime - this.bestTime;
      if (this.bestTime === null || this.stageTime < this.bestTime) {
        this.bestTime = this.stageTime;
        this.bestSplits[0] = this.split1Time;
        this.bestSplits[1] = this.split2Time;
        this._saveBest();
      }
      if (!this._finishReported) {
        this._finishReported = true;
        const finStanding = this._computeRaceStanding(distM);
        this.hud.onFinish?.({
          stageId: this.stageDef.id,
          timeSec: this.stageTime,
          splits: [this.split1Time, this.split2Time],
          topSpeedKmh: this.topSpeedKmh,
          position: finStanding.position,
          totalRacers: finStanding.totalRacers,
          rivalsSummary: finStanding.rivalsSummary.map((r) => ({ ...r })),
          hasGhost: this._hasGhost,
          ghostDeltaSec: this._ghostDeltaSec,
          ghostBestTime: this._ghostData?.timeSec ?? null,
          ghostSaved: this._ghostSaved,
          tel,
        });
      }
    }

    if (this.finished && this.audio?.initialized && this.audio.ctx && this.audio.busGain) {
      this.audio.busGain.gain.setTargetAtTime(0.32, this.audio.ctx.currentTime, 0.30);
    }

    tel.offRoad = offRoad;
    tel.inCockpit = (CAMERAS[this.cameraIdx] === 'COCKPIT');
    const pacenote = this._computePacenote(tel, nowMs);
    this.audio?.update?.(tel, dt);
    this._updateEffects(tel, dt, ground.height, offRoad);
    this._updateCamera(tel, dt);
    this._renderFrame();

    const standing = this._computeRaceStanding(distM);
    const goldSec = this.stageDef?.medals?.gold;
    const medalPaceDelta = (progress > 0.03 && Number.isFinite(goldSec))
      ? (this.stageTime - goldSec * progress)
      : null;

    if (this._sectorPopup) {
      this._sectorPopup.timer -= dt;
      if (this._sectorPopup.timer <= 0) this._sectorPopup = null;
    }
    if (this.startedRun && !this.finished && distM >= this._nextSectorKm * 1000) {
      const sectorKm = this._nextSectorKm;
      const deltaSec = (this._hasGhost && Number.isFinite(this._ghostDeltaSec))
        ? this._ghostDeltaSec
        : (Number.isFinite(medalPaceDelta) ? medalPaceDelta : null);
      this.audio?.playSectorChime?.(deltaSec === null || deltaSec <= 0);
      this._sectorPopup = { km: sectorKm, timeSec: this.stageTime, deltaSec, timer: 3.4 };
      this._nextSectorKm += 2;
    }

    const f = this._frameOut;
    f.tel = tel;
    f.pacenote = pacenote;
    f.stageTime = this.stageTime;
    f.progress = progress;
    f.distM = distM;
    f.totalDistM = this.totalDistM;
    f.cameraName = CAMERAS[this.cameraIdx];
    f.offRoad = offRoad;
    f.finished = this.finished;
    f.countdown = Math.ceil(this.countdown);
    f.split1 = this.split1Time;
    f.split2 = this.split2Time;
    f.splitDelta = this.splitDelta;
    f.bestTime = this.bestTime;
    f.medalPaceDelta = medalPaceDelta;
    f.sectorPopup = (this._sectorPopup && this._sectorPopup.timer > 0) ? this._sectorPopup : null;
    f.throttleIn = throttle;
    f.brakeIn = this._brakeSmooth;
    f.steerIn = this._steerSmooth;
    f.gamepadConnected = this.gamepadConnected;
    f.voiceEnabled = this.voiceEnabled;
    f.position = standing.position;
    f.totalRacers = standing.totalRacers;
    f.rivalsSummary = standing.rivalsSummary;
    f.hasGhost = this._hasGhost;
    f.ghostDeltaSec = this._ghostDeltaSec;
    f.ghostBestTime = this._ghostData?.timeSec ?? null;
    f.ghostSaved = this._ghostSaved;
    this.hud.onFrame?.(f);

    this._rafId = requestAnimationFrame(this._tick);
  };

  start() {
    if (this.running) return;
    this.running = true;
    this._lastTime = 0;
    this.resize();
    this.audio?.setMuted?.(this.audio.muted);
    if (this.audio?.initialized && this.audio.ctx && this.audio.busGain) {
      this.audio.busGain.gain.setTargetAtTime(1.0, this.audio.ctx.currentTime, 0.05);
    }
    this._rafId = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = 0;
    this._keys.clear();
    this._braking = false;
    this._cancelSpeech();
    if (this.audio?.initialized && this.audio.ctx && this.audio.masterGain) {
      this.audio.masterGain.gain.setTargetAtTime(0, this.audio.ctx.currentTime, 0.02);
    }
  }

  resetStage() {
    this._stationIdx = 0;
    this.stageTime = 0;
    this.startedRun = false;
    this.finished = false;
    this.countdown = 3.0;
    this.topSpeedKmh = 0;
    this._finishReported = false;
    this._lastCountdownSpoken = null;
    this._goSpoken = false;
    this._steerSmooth = 0;
    this._brakeSmooth = 0;
    this._camThump = 0;
    this._camRoll = 0;
    this._cockpitGShift = 0;
    this._vibPhase = 0;
    this._dashTimer = 0;
    this._braking = false;
    this.split1Time = null;
    this.split2Time = null;
    this.splitDelta = null;
    this._nextSectorKm = 2;
    this._sectorPopup = null;
    this._spokenEventIds.clear();
    this._cancelSpeech();
    if (this.audio?.initialized && this.audio.ctx && this.audio.busGain) {
      this.audio.busGain.gain.setTargetAtTime(this.menuMode ? 0 : 1.0, this.audio.ctx.currentTime, 0.05);
    }

    // Clear residual dust/smoke particles & skidmarks without allocations
    if (this._pLife) {
      this._pLife.fill(0);
      for (let i = 0; i < this._pCount; i++) this._pPos[i * 3 + 1] = -999;
      this.dustPoints.geometry.attributes.position.needsUpdate = true;
    }
    if (this._smokeLife && this._smokePoints) {
      this._smokeLife.fill(0);
      for (let i = 0; i < this._smokeCount; i++) this._smokePos[i * 3 + 1] = -999;
      this._smokePoints.geometry.attributes.position.needsUpdate = true;
    }
    if (this._skidMesh) {
      this._skidDummy.scale.set(0, 0, 0);
      this._skidDummy.updateMatrix();
      for (let i = 0; i < this._skidMax; i++) this._skidMesh.setMatrixAt(i, this._skidDummy.matrix);
      this._skidMesh.instanceMatrix.needsUpdate = true;
      this._skidIdx = 0;
    }

    this._crashCooldown = 0;
    this._ghostRec = [];
    this._ghostRecTimer = 0;
    this._ghostSaved = false;
    this._loadGhostForStage();

    const st = this.stations[0];
    this.chassis.repair?.();
    this.chassis.reset({ x: st.pos.x, y: st.height, z: st.pos.z, yaw: Math.atan2(st.tx, st.tz) });
    this._camPos.set(st.pos.x - st.tx * 4.9, st.height + 1.88, st.pos.z - st.tz * 4.9);
    const tel = this.chassis.getTelemetry();
    this._updateGhost(tel, 0);
    this._updateCockpitDash(tel, true);
    this._updateEffects(tel, 1 / 60, st.height, false);
    this._updateCamera(tel, 1);
    this._renderFrame();
  }

  recoverToRoad() {
    const st = this.stations[this._stationIdx];
    this.chassis.x = st.pos.x;
    this.chassis.y = st.height;
    this.chassis.z = st.pos.z;
    this.chassis.yaw = Math.atan2(st.tx, st.tz);
    this.chassis.vx = this.chassis.vy = this.chassis.vz = this.chassis.vyaw = 0;
    this.chassis.wheelOmega.fill(0);
  }

  setSurface(name) {
    this.chassis.setSurface(name);
    if (this.roadMat) {
      this.roadMat.map = this._surfaceTex(name);
      this.roadMat.roughness = this._surfaceRoughness(name);
      this.roadMat.metalness = this._surfaceMetalness(name);
      this.roadMat.envMapIntensity = name === 'wet_tarmac' ? 1.45 : (name === 'mud' ? 0.65 : 0.85);
      this.roadMat.needsUpdate = true;
    }
  }

  cycleCamera() {
    this.cameraIdx = (this.cameraIdx + 1) % CAMERAS.length;
    return CAMERAS[this.cameraIdx];
  }

  setCamera(modeName) {
    const idx = CAMERAS.indexOf(modeName);
    if (idx >= 0) this.cameraIdx = idx;
    return CAMERAS[this.cameraIdx];
  }

  resize() {
    const w = this.container.clientWidth || 960;
    const h = this.container.clientHeight || 540;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio?.(Math.min(window.devicePixelRatio || 1, 2));
    this.composer?.setSize(w, h);
  }

  dispose() {
    this.stop();
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('resize', this._onResize);
    this._clearStageGroup();
    if (this._ghostGroup) {
      this._ghostGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
      this._ghostGroup.clear();
    }
    this._ghostMat?.dispose();
    this._texGravel?.dispose();
    this._texTarmac?.dispose();
    this._texWetTarmac?.dispose();
    this._texSnow?.dispose();
    this._texMud?.dispose();
    this._texTape?.dispose();
    this._texRedFence?.dispose();
    this._texStartArch?.dispose();
    this._texTargetBoard?.dispose();
    this._texCarbon?.dispose();
    this._texPlate?.dispose();
    this._texFinish?.dispose();
    this._texBoard100?.dispose();
    this._texBoard50?.dispose();
    this._texParticle?.dispose();
    this._texRainStreak?.dispose();
    this._dashTex?.dispose();
    this._centerTex?.dispose();
    this._shadowMat?.map?.dispose();
    this.composer?.dispose?.();
    this.scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m) => { if (m && m !== this._shadowMat) m.dispose(); });
        else if (obj.material !== this._shadowMat) obj.material.dispose();
      }
    });
    this.renderer.dispose();
  }
}
