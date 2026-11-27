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
import { STAGES } from './career.js';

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
  const rng = mulberry32(surface === 'tarmac' ? 101 : surface === 'snow' ? 202 : 303);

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
  const rng = mulberry32(surf === 'snow' ? 701 : surf === 'tarmac' ? 702 : 703);

  // Neutral-bright detail texture multiplied with terrain vertex colors
  g.fillStyle = '#e5e7eb';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 4800; i++) {
    const shade = surf === 'snow' ? (212 + rng() * 43) : (180 + rng() * 70);
    const sz = rng() > 0.8 ? 3 : 2;
    g.fillStyle = `rgb(${shade | 0},${(shade * (surf === 'gravel' ? 1.01 : 0.99)) | 0},${(shade * (surf === 'snow' ? 1.02 : 0.95)) | 0})`;
    g.fillRect(rng() * S, rng() * S, sz, sz);
  }
  // Organic patches (moss/grass/dirt/snow drifts)
  for (let i = 0; i < 240; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const rx = 4 + rng() * 14;
    const ry = 3 + rng() * 10;
    if (surf === 'snow') {
      g.fillStyle = rng() > 0.3 ? 'rgba(255,255,255,0.28)' : 'rgba(175,198,220,0.25)';
    } else {
      g.fillStyle = rng() > 0.45 ? 'rgba(155,175,125,0.24)' : 'rgba(120,104,84,0.22)';
    }
    g.beginPath();
    g.ellipse(x, y, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // Fine grass/pine speckles
  const speckCol = hexToRgbCss(biome?.treeColor ?? 0x2a4530, 1.35, 0.28);
  g.fillStyle = speckCol;
  for (let i = 0; i < 700; i++) {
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

  // Enrich zenith & mid-sky saturation so the dome is never flat white
  const zenithHex = skyTopCol.clone().multiplyScalar(0.76).getHex();
  const upperHex = skyTopCol.clone().lerp(skyMidCol, 0.25).getHex();
  const midHex = skyMidCol.getHex();
  const warmHorizonHex = skyHorCol.clone().lerp(new THREE.Color(0xf6c992), 0.22).getHex();
  const hazeHex = fogCol.clone().lerp(new THREE.Color(0x9fb4c8), 0.14).getHex();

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
    this._rivalsInput = [];
    this._rivalsSummary = [];
    this._rivalsGroup = null;
    this._rivalGeos = null;
    this._aiCurvAvg = 1.0;
    this._stageTextures = [];
    this._envRT = null;
    this.mountainRing = null;
    this._mountainBaseY = -12;

    this.voiceEnabled = true;
    this._lastSpeakMs = -2000;
    this._spokenEventIds = new Set();
    this._events = [];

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
    this._groundOut = { height: 0, lat: 0, station: null, surface: 'gravel', slopeForward: 0, slopeRight: 0 };
    this._pacenoteOut = { text: 'RAK 100', arrow: 'straight', severity: 'green', distM: 100, nextText: '', nextArrow: '' };
    this._stepInput = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutchPedal: 0 };
    this._frameOut = {
      tel: null, pacenote: this._pacenoteOut, stageTime: 0, progress: 0, distM: 0, totalDistM: 0,
      cameraName: 'CHASE', offRoad: false, finished: false, countdown: 3,
      split1: null, split2: null, splitDelta: null, bestTime: null,
      medalPaceDelta: null, throttleIn: 0, brakeIn: 0, steerIn: 0,
      gamepadConnected: false, voiceEnabled: true,
      position: 1, totalRacers: 1, rivalsSummary: this._rivalsSummary,
    };

    this._initRenderer();
    this.chassis.setSurface(this.stageDef.surface || 'gravel');
    this._buildStage();
    this._buildCar();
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
    this.scene.fog = new THREE.FogExp2(0x9cb3c9, 0.00135);
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.12, 4200);

    this.scene.add(new THREE.HemisphereLight(0xffe9d0, 0x2f3b28, 0.88));
    this.sun = new THREE.DirectionalLight(0xffe8c8, 2.35);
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
    this._texSnow = makeSurfaceTexture('snow', maxAniso);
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
    if (name === 'snow') return this._texSnow;
    return this._texGravel;
  }

  _surfaceRoughness(name) {
    if (name === 'tarmac') return 0.78;
    if (name === 'snow') return 0.62;
    return 0.94;
  }

  _clearStageGroup() {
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

    // Update sky/fog colors to match biome atmospheric horizon haze
    const rawFogCol = new THREE.Color(biome.fog ?? biome.skyHor ?? 0x9cb3c9);
    const horWarm = new THREE.Color(biome.skyHor ?? 0xc8d7e4).lerp(new THREE.Color(0xd8c3a5), 0.10);
    const fogColor = rawFogCol.clone().lerp(horWarm, 0.25);
    this.scene.background.copy(fogColor);
    this.scene.fog.color.copy(fogColor);
    this.scene.fog.density = 0.00135;

    // Equirectangular sky dome (1800 m radius) with vibrant gradient, sunlit clouds & low sun glow
    this._skyTex = makeSkyTexture(biome);
    const skyGeo = new THREE.SphereGeometry(1800, 40, 24);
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
    const N = 960;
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
        u, dist: u * this.totalDistM, pos, tx, tz, lx: tz, lz: -tx,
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

    // Pre-sample 2D minimap bounds, polyline & split indices
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const step = 4;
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

    // Precompute average curvature speed factor so AI rivals maintain target pacing while braking for corners
    let curvFactorSum = 0;
    for (let i = 0; i <= this._finishIdx; i++) {
      let peakC = 0;
      const hi = Math.min(N, i + 10);
      for (let k = i; k <= hi; k++) {
        const ac = Math.abs(this.stations[k].curvature);
        if (ac > peakC) peakC = ac;
      }
      curvFactorSum += clamp(1.0 - peakC * 16.5, 0.44, 1.18);
    }
    this._aiCurvAvg = curvFactorSum / Math.max(1, this._finishIdx + 1);

    this._buildEvents(N);

    const terrRGB = biome.terrainRGB || [0.24, 0.36, 0.19];
    const roadPos = [], roadUv = [], roadIdx = [], terrPos = [], terrCol = [], terrUv = [], terrIdx = [];
    const skRel = [-54, -24, -9.0, -2.6, 0.1, -0.1, 2.6, 9.0, 24, 54];
    const skH = [11.4, 5.4, 1.95, 0.26, -0.05, -0.05, 0.26, 1.95, 5.6, 11.8];
    const embankmentY = (baseH, absLat, halfW = baseHalfW) => {
      const d = absLat - halfW;
      if (d <= 0) return baseH - 0.05;
      if (d <= 2.6) return baseH + lerp(-0.05, 0.26, d / 2.6);
      if (d <= 9.0) return baseH + lerp(0.26, 1.95, (d - 2.6) / 6.4);
      if (d <= 24.0) return baseH + lerp(1.95, 5.5, (d - 9.0) / 15.0);
      return baseH + lerp(5.5, 11.6, clamp((d - 24.0) / 30.0, 0, 1));
    };
    for (let i = 0; i <= N; i++) {
      const st = this.stations[i];
      const hw = st.halfW;
      const rx = -st.lx, rz = -st.lz;
      const bankH = hw * st.camber;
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
          ? Math.sin(i * 0.14 + j * 1.7) * 2.4 + Math.cos(i * 0.062 - j * 1.1) * (dOut > 16 ? 4.2 : 1.55) + Math.sin(i * 0.31 + j * 2.3) * (dOut > 12 ? 0.95 : 0.32)
          : 0;
        const bankTerr = dOut < 6.0
          ? clamp(off, -hw, hw) * st.camber * (1 - dOut / 6.0)
          : 0;
        terrPos.push(st.pos.x + rx * off, st.height + skH[j] + hill + bankTerr, st.pos.z + rz * off);
        terrUv.push(off * 0.14, st.dist * 0.14);

        // Vertex-color depth shading: ditch AO, tree-line shadow, sunlit outer ridge highlights, mottled organic patches
        const mottle = Math.sin(i * 0.27 + j * 2.1) * 0.06 + Math.cos(i * 0.11 - j * 1.4) * 0.05;
        let ao = 1.0;
        if (dOut >= 1.8 && dOut <= 11.0) ao = 0.78 + (j % 2) * 0.07; // darkened AO near ditches & tree-line
        else if (dOut > 11.0) ao = 0.84 + clamp((hill + 2.0) * 0.045, -0.08, 0.24);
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
    const instCol = new THREE.Color();
    const baseTreeCol = new THREE.Color(biome.treeColor ?? 0x1e3c28);
    const snowCapCol = new THREE.Color(0xdce8f2);
    const isSweden = def.id === 'sweden' || surf === 'snow';
    const isFinland = def.id === 'finland';
    const isMonte = def.id === 'montecarlo';
    const isAcropolis = def.id === 'acropolis';
    const isRocky = isAcropolis || isMonte;
    const treeRng = mulberry32(411);

    // Cross-check clearance against every station's dynamic halfW so nothing spawns on widened road or hairpin apexes
    const findNearestIfClear = (px, pz, margin) => {
      let bestDist2 = Infinity;
      let bestSt = null;
      for (let k = 0; k <= N; k++) {
        const os = this.stations[k];
        const minR = os.halfW + margin;
        const d2 = (px - os.pos.x) ** 2 + (pz - os.pos.z) ** 2;
        if (d2 < minR * minR) return null;
        if (d2 < bestDist2) { bestDist2 = d2; bestSt = os; }
      }
      return bestSt ? { st: bestSt, latDist: Math.sqrt(bestDist2) } : null;
    };

    // 750 Organic Multi-Tier Conifers (curved tapered trunk + 3 scalloped, vertex-perturbed drooping foliage tiers)
    const makeConiferTier = (rad, height, yCenter, radSeg, hSeg, lobes, seed) => {
      const geo = new THREE.ConeGeometry(rad, height, radSeg, hSeg);
      geo.translate(0, height * 0.5, 0);
      const pos = geo.attributes.position;
      for (let vi = 0; vi < pos.count; vi++) {
        const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
        const hNorm = clamp(y / height, 0, 1);
        const ang = Math.atan2(z, x);
        const flare = 1 + (1 - hNorm) * 0.18 * Math.sin(ang * lobes + hNorm * 3.2);
        const droop = (1 - hNorm) * -0.24 * (0.5 + 0.5 * Math.cos(ang * lobes + seed));
        pos.setXYZ(vi, x * flare, y + droop, z * flare);
      }
      geo.translate(0, yCenter - height * 0.5, 0);
      return perturbGeometry(geo, rad * 0.11, 2.3, seed);
    };
    const treeN = 750;
    const tGeo = new THREE.CylinderGeometry(0.13, 0.30, 3.2, 8, 4);
    tGeo.translate(0, 1.6, 0);
    perturbGeometry(tGeo, 0.045, 1.9, 11);
    const cBotGeo = makeConiferTier(2.42, 4.0, 3.9, 14, 5, 6, 21);
    const cMidGeo = makeConiferTier(1.84, 3.6, 6.1, 13, 5, 5, 22);
    const cTopGeo = makeConiferTier(1.18, 3.2, 8.2, 11, 4, 5, 23);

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

    const coniferOlive = new THREE.Color(0x3a5228);
    const coniferDeep = new THREE.Color(0x132b1c);
    for (let i = 0; i < treeN; i++) {
      const st = this.stations[Math.floor((i / treeN) * (N - 6)) + 3];
      const lat = (i % 2 ? 1 : -1) * (st.halfW + 3.0 + Math.pow(treeRng(), 1.32) * 28);
      const tx = st.pos.x - st.lx * lat;
      const tz = st.pos.z - st.lz * lat;
      const clear = findNearestIfClear(tx, tz, 2.5);
      if (!clear) {
        dummy.scale.set(0, 0, 0);
      } else {
        const s = 0.72 + treeRng() * 0.82;
        const baseTreeY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW) - 0.38;
        dummy.position.set(tx, baseTreeY, tz);
        dummy.rotation.set((treeRng() - 0.5) * 0.06, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.06);
        dummy.scale.set(s, s * (0.88 + treeRng() * 0.42), s);
      }
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      tierBot.setMatrixAt(i, dummy.matrix);
      tierMid.setMatrixAt(i, dummy.matrix);
      tierTop.setMatrixAt(i, dummy.matrix);

      const shade = 0.74 + treeRng() * 0.44;
      const tint = treeRng();
      instCol.copy(baseTreeCol).lerp(tint > 0.55 ? coniferOlive : coniferDeep, 0.24 * Math.abs(tint - 0.5) * 2).multiplyScalar(shade);
      tierBot.setColorAt(i, instCol);
      instCol.multiplyScalar(1.09);
      tierMid.setColorAt(i, instCol);
      if (isSweden) {
        instCol.copy(snowCapCol).multiplyScalar(0.93 + treeRng() * 0.09);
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

    // 260 Organic Broadleaf / Birch / Olive Trees (tapered forked trunk + merged 3-lobe perturbed puffy canopy)
    const broadN = 260;
    const btMain = new THREE.CylinderGeometry(0.11, 0.26, 3.5, 8, 4);
    btMain.translate(0, 1.75, 0);
    const btFork = new THREE.CylinderGeometry(0.06, 0.12, 1.9, 7, 3);
    btFork.rotateZ(0.46);
    btFork.translate(-0.42, 3.3, 0.12);
    const broadTrunkGeo = perturbGeometry(mergeGeometries([btMain, btFork]), 0.04, 2.0, 31);
    btMain.dispose();
    btFork.dispose();

    const bl1 = perturbGeometry(new THREE.IcosahedronGeometry(1.70, 2), 0.25, 1.85, 41);
    bl1.translate(0, 4.75, 0);
    const bl2 = perturbGeometry(new THREE.IcosahedronGeometry(1.32, 2), 0.22, 2.05, 42);
    bl2.translate(-0.88, 4.15, 0.52);
    const bl3 = perturbGeometry(new THREE.IcosahedronGeometry(1.26, 2), 0.22, 2.15, 43);
    bl3.translate(0.84, 4.25, -0.46);
    const broadCanopyGeo = mergeGeometries([bl1, bl2, bl3]);
    bl1.dispose();
    bl2.dispose();
    bl3.dispose();

    const broadTrunkColor = (isFinland || isSweden) ? 0xd6d3cd : (biome.trunkColor ?? 0x4f3a28);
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
      : isSweden
        ? [new THREE.Color(0xc8d8e4), new THREE.Color(0x9fb8c9), new THREE.Color(0x788e88)]
        : isAcropolis
          ? [new THREE.Color(0x6b7b44), new THREE.Color(0x818f58), new THREE.Color(0x556436)]
          : [new THREE.Color(0x3d5c2a), new THREE.Color(0x5b6e2c), new THREE.Color(0x7a6a2e)];

    for (let i = 0; i < broadN; i++) {
      const st = this.stations[Math.floor((i / broadN) * (N - 8)) + 4];
      const lat = (i % 2 ? -1 : 1) * (st.halfW + 3.4 + Math.pow(treeRng(), 1.25) * 26);
      const bx = st.pos.x - st.lx * lat;
      const bz = st.pos.z - st.lz * lat;
      const clear = findNearestIfClear(bx, bz, 2.5);
      if (!clear) {
        dummy.scale.set(0, 0, 0);
      } else {
        const s = (isSweden ? 0.65 : 0.78) + treeRng() * 0.68;
        const baseY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW) - 0.30;
        dummy.position.set(bx, baseY, bz);
        dummy.rotation.set((treeRng() - 0.5) * 0.08, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.08);
        dummy.scale.set(s, s * (0.9 + treeRng() * 0.35), s);
      }
      dummy.updateMatrix();
      broadTrunks.setMatrixAt(i, dummy.matrix);
      broadCanopies.setMatrixAt(i, dummy.matrix);
      const basePal = broadPalette[i % broadPalette.length];
      instCol.copy(basePal).multiplyScalar(0.80 + treeRng() * 0.38);
      broadCanopies.setColorAt(i, instCol);
    }
    broadTrunks.instanceMatrix.needsUpdate = true;
    broadCanopies.instanceMatrix.needsUpdate = true;
    if (broadCanopies.instanceColor) broadCanopies.instanceColor.needsUpdate = true;
    this.stageGroup.add(broadTrunks, broadCanopies);

    // 380 Organic Multi-Lobe Bushes along verges
    const bushN = 380;
    const bu1 = perturbGeometry(new THREE.IcosahedronGeometry(0.56, 2), 0.11, 3.1, 51);
    bu1.translate(0, 0.25, 0);
    const bu2 = perturbGeometry(new THREE.IcosahedronGeometry(0.42, 2), 0.09, 3.4, 52);
    bu2.translate(0.36, 0.15, 0.24);
    const bu3 = perturbGeometry(new THREE.IcosahedronGeometry(0.40, 2), 0.09, 3.6, 53);
    bu3.translate(-0.32, 0.16, -0.22);
    const bushGeo = mergeGeometries([bu1, bu2, bu3]);
    bu1.dispose();
    bu2.dispose();
    bu3.dispose();

    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 });
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, bushN);
    bushes.castShadow = true;
    bushes.receiveShadow = true;
    const bushPalette = isSweden
      ? [new THREE.Color(0xcbd9e6), new THREE.Color(0x9fb6ca), new THREE.Color(0x526b60)]
      : [
          new THREE.Color(biome.treeColor ?? 0x264b2e).lerp(new THREE.Color(0x557538), 0.35),
          new THREE.Color(0x4f682f),
          new THREE.Color(0x746b2b),
        ];
    for (let i = 0; i < bushN; i++) {
      const st = this.stations[Math.floor((i / bushN) * (N - 8)) + 4];
      const lat = (i % 2 ? 1 : -1) * (st.halfW + 1.55 + treeRng() * 7.8);
      const bx = st.pos.x - st.lx * lat;
      const bz = st.pos.z - st.lz * lat;
      const clear = findNearestIfClear(bx, bz, 1.5);
      if (!clear) {
        dummy.scale.set(0, 0, 0);
      } else {
        const sx = 0.65 + treeRng() * 0.85;
        const sy = 0.48 + treeRng() * 0.56;
        const sz = 0.65 + treeRng() * 0.85;
        const bankY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW);
        dummy.position.set(bx, bankY + sy * 0.08, bz);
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

    // 140 purple lupine wildflower clusters along forest verges on Finland/Sweden
    if (isFinland || isSweden) {
      const lupineN = 140;
      const spikesPerCluster = 3;
      const tuftGeo = perturbGeometry(new THREE.IcosahedronGeometry(0.24, 1), 0.05, 4.0, 58);
      const spikeGeo = new THREE.ConeGeometry(0.068, 0.54, 7, 2);
      spikeGeo.translate(0, 0.32, 0);
      const tufts = new THREE.InstancedMesh(
        tuftGeo,
        new THREE.MeshStandardMaterial({ color: 0x2f5a2e, roughness: 0.92 }),
        lupineN
      );
      const spikes = new THREE.InstancedMesh(
        spikeGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
        lupineN * spikesPerCluster
      );
      const lupCols = [new THREE.Color(0x6366f1), new THREE.Color(0x7c3aed), new THREE.Color(0x8b5cf6)];
      for (let i = 0; i < lupineN; i++) {
        const st = this.stations[Math.floor((i / lupineN) * (N - 10)) + 5];
        const lat = (i % 2 ? 1 : -1) * (st.halfW + 1.55 + treeRng() * 4.5);
        const fx = st.pos.x - st.lx * lat;
        const fz = st.pos.z - st.lz * lat;
        const clear = findNearestIfClear(fx, fz, 1.5);
        if (!clear) {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          tufts.setMatrixAt(i, dummy.matrix);
          for (let s = 0; s < spikesPerCluster; s++) {
            spikes.setMatrixAt(i * spikesPerCluster + s, dummy.matrix);
          }
        } else {
          const fy = embankmentY(clear.st.height, clear.latDist, clear.st.halfW);
          const ts = 0.8 + treeRng() * 0.6;
          dummy.position.set(fx, fy + 0.08, fz);
          dummy.rotation.set(0, treeRng() * Math.PI * 2, 0);
          dummy.scale.set(ts, ts * 0.65, ts);
          dummy.updateMatrix();
          tufts.setMatrixAt(i, dummy.matrix);

          for (let s = 0; s < spikesPerCluster; s++) {
            const ang = (s / spikesPerCluster) * Math.PI * 2 + treeRng() * 0.7;
            const rad = 0.08 + treeRng() * 0.14;
            const ss = 0.85 + treeRng() * 0.55;
            dummy.position.set(fx + Math.cos(ang) * rad, fy + 0.06, fz + Math.sin(ang) * rad);
            dummy.rotation.set((treeRng() - 0.5) * 0.18, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.18);
            dummy.scale.set(ss, ss * (0.9 + treeRng() * 0.4), ss);
            dummy.updateMatrix();
            const idxS = i * spikesPerCluster + s;
            spikes.setMatrixAt(idxS, dummy.matrix);
            instCol.copy(lupCols[(i + s) % lupCols.length]).multiplyScalar(0.88 + treeRng() * 0.24);
            spikes.setColorAt(idxS, instCol);
          }
        }
      }
      tufts.instanceMatrix.needsUpdate = true;
      spikes.instanceMatrix.needsUpdate = true;
      if (spikes.instanceColor) spikes.instanceColor.needsUpdate = true;
      this.stageGroup.add(tufts, spikes);
    }

    // 350-430 Weathered Irregular Rocks & Craggy Outcrops (subdivided Icosahedron with stratified rock noise)
    const rockN = isRocky ? 430 : 350;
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
      const lat = (i % 2 ? 1 : -1) * (st.halfW + 1.6 + treeRng() * 8.6);
      const bx = st.pos.x - st.lx * lat;
      const bz = st.pos.z - st.lz * lat;
      const clear = findNearestIfClear(bx, bz, 1.5);
      if (!clear) {
        dummy.scale.set(0, 0, 0);
      } else {
        const sx = (isRocky ? 0.68 : 0.45) + treeRng() * (isRocky ? 1.55 : 0.95);
        const sy = (isRocky ? 0.52 : 0.34) + treeRng() * (isRocky ? 1.15 : 0.65);
        const sz = (isRocky ? 0.68 : 0.45) + treeRng() * (isRocky ? 1.55 : 0.95);
        const bankY = embankmentY(clear.st.height, clear.latDist, clear.st.halfW);
        dummy.position.set(bx, bankY - sy * 0.24, bz);
        dummy.rotation.set(treeRng() * 0.6, treeRng() * Math.PI * 2, treeRng() * 0.6);
        dummy.scale.set(sx, sy, sz);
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

    // Red WRC Safety Mesh Fencing along start area (~120 m) & outer sides of sharp corners at st.halfW + 0.55
    const fencePostCoords = [];
    const fencePos = [], fenceUv = [], fenceIdx = [];
    let fenceVert = 0;
    for (const side of [-1, 1]) {
      let prevPt = null;
      let prevI = -99;
      for (let i = 1; i <= this._finishIdx; i += 2) {
        const st = this.stations[i];
        const inStart = st.dist <= 120;
        const isOuterSharp = Math.abs(st.curvature) > 0.014 && ((st.curvature > 0 ? -1 : 1) === side);
        if (!inStart && !isOuterSharp) continue;
        const offW = st.halfW + 0.55;
        const px = st.pos.x + st.lx * side * offW;
        const pz = st.pos.z + st.lz * side * offW;
        const py = st.height - side * st.halfW * st.camber + 0.02;
        fencePostCoords.push(px, py, pz);
        if (prevPt && prevI === i - 2) {
          const segLen = Math.hypot(px - prevPt.x, py - prevPt.y, pz - prevPt.z);
          if (segLen > 0.4 && segLen < 16) {
            const uEnd = segLen * 0.85;
            fencePos.push(
              prevPt.x, prevPt.y + 0.05, prevPt.z,
              px, py + 0.05, pz,
              prevPt.x, prevPt.y + 0.98, prevPt.z,
              px, py + 0.98, pz
            );
            fenceUv.push(0, 0, uEnd, 0, 0, 1, uEnd, 1);
            fenceIdx.push(
              fenceVert, fenceVert + 1, fenceVert + 2,
              fenceVert + 1, fenceVert + 3, fenceVert + 2
            );
            fenceVert += 4;
          }
        }
        prevPt = { x: px, y: py, z: pz };
        prevI = i;
      }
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

    // Corner chevrons (adapting to st.halfW)
    const chevMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x330505 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0 });
    const chevPostGeo = new THREE.BoxGeometry(0.12, 1.5, 0.12);
    const chevSignGeo = new THREE.BoxGeometry(1.1, 0.7, 0.1);
    const chevTriGeo = new THREE.BoxGeometry(0.42, 0.42, 0.12);
    for (let i = 16; i < this._finishIdx; i += 4) {
      const st = this.stations[i];
      if (Math.abs(st.curvature) < 0.013) continue;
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
    const findStationAtDist = (targetD) => {
      for (let s = 4; s < this._finishIdx; s++) {
        if (this.stations[s].dist >= targetD) return s;
      }
      return -1;
    };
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

    // Red/white rally tape marker stakes along tight corners (adapting to st.halfW)
    const stakeGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.1, 6);
    const capGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.22, 6);
    const tapeMat = new THREE.MeshStandardMaterial({ map: this._texTape, side: THREE.DoubleSide, roughness: 0.7 });
    let prevStakePos = null, prevStakeIdx = -99, prevStakeOut = 0;
    for (let i = 14; i < this._finishIdx; i += 3) {
      const st = this.stations[i];
      if (Math.abs(st.curvature) < 0.015) continue;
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

    // Animated orange spectator smoke flare on rocky stages (Acropolis / Monte-Carlo) near the start hillside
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
    // MODULE 1B: Endless 3600x3600 m Surrounding Landscape & 360° Mountain Ring
    // -------------------------------------------------------------------------
    let minStageY = Infinity;
    for (let i = 0; i <= N; i++) {
      if (this.stations[i].height < minStageY) minStageY = this.stations[i].height;
    }
    const stageCx = (minX + maxX) * 0.5;
    const stageCz = (minZ + maxZ) * 0.5;
    this._mountainBaseY = minStageY - 12;

    const sampleStations = [];
    for (let i = 0; i <= N; i += 8) sampleStations.push(this.stations[i]);
    if (sampleStations[sampleStations.length - 1] !== this.stations[N]) sampleStations.push(this.stations[N]);

    const bgGeo = new THREE.PlaneGeometry(3600, 3600, 112, 112);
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
      const vy = lerp(innerY, outerY, smoothT);
      bgPos.setY(vi, vy);
      bgUv.setXY(vi, vx * 0.045, vz * 0.045);

      const elevNorm = clamp((vy - minStageY) / 85, 0, 1);
      const nPatch = 0.5 + 0.5 * Math.sin(vx * 0.012 - vz * 0.011);
      tmpBgCol.copy(forestCol).lerp(meadowCol, nPatch * 0.65);
      if (isSweden) {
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

    // 360° Continuous Procedural Distant Mountain Silhouette Ring (1250–1550 m, 90–240 m tall)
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
          const rCur = rad + (1 - rf) * 65;
          const yCur = r === 0 ? -42 : peakH * Math.pow(rf, 1.15);
          mPos.push(cosA * rCur, yCur, sinA * rCur);
          cTmp.copy(colLow).lerp(colHigh, clamp(rf * 1.1, 0, 1));
          if (rf > 0.62) cTmp.lerp(colSnow, clamp((rf - 0.62) / 0.38, 0, 1) * (isSweden ? 0.95 : 0.65));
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
      buildMountainLayer(1250, 1360, 90, 175, 180, 1.4, mBaseLow, mMidRidge, mSnow),
      buildMountainLayer(1430, 1550, 145, 240, 180, 4.9, mBaseLow.clone().multiplyScalar(0.95), mMidRidge.clone().lerp(mSnow, 0.22), mSnow)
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

    // 1. Overhead Bridges / Sponsor Portals at ~25%, ~52%, ~78% of stage (5.2 m clear above road)
    const bridgeConfigs = [
      { frac: 0.25, label: 'WRC // HEYWOOD', bg: '#0f2966', fg: '#ffffff', accent: '#00d4ff' },
      { frac: 0.52, label: 'PIRELLI', bg: '#facc15', fg: '#0f172a', accent: '#dc2626' },
      { frac: 0.78, label: 'BOSCH', bg: '#f8fafc', fg: '#dc2626', accent: '#1e3a8a' },
    ];
    const trussSteelMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.42 });
    const bridgeLegGeo = new THREE.BoxGeometry(0.44, 6.4, 0.44);
    for (const bc of bridgeConfigs) {
      let bIdx = Math.round(N * bc.frac);
      // Shift slightly if right on top of a hairpin for cleaner span
      for (let off = 0; off <= 12; off++) {
        const cand = clamp(bIdx + off, 12, this._finishIdx - 12);
        if (Math.abs(this.stations[cand].curvature) < 0.014) { bIdx = cand; break; }
      }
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
      // Bottom of bridge at y = 5.25 m clear above road height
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
    }

    // 2. Spectator Grandstands with Tiered Steps, Canopy & Instanced Colorful Crowds
    const standCandidates = [];
    standCandidates.push({ idx: 18, side: 1 });
    for (let k = 0; k < this._events.length && standCandidates.length < 4; k++) {
      const ev = this._events[k];
      if ((ev.isHairpin || ev.grade <= 3) && ev.apexIdx > 45 && ev.apexIdx < this._finishIdx - 45) {
        const tooClose = standCandidates.some((c) => Math.abs(c.idx - ev.apexIdx) < 90);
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

    for (let gIdx = 0; gIdx < standCandidates.length; gIdx++) {
      const cand = standCandidates[gIdx];
      const gst = this.stations[cand.idx];
      const lat = cand.side * (gst.halfW + 4.9);
      const gx = gst.pos.x + gst.lx * lat;
      const gz = gst.pos.z + gst.lz * lat;
      const clear = findNearestIfClear(gx, gz, 3.8);
      if (!clear) continue;

      const gy = embankmentY(clear.st.height, clear.latDist, clear.st.halfW) - 0.25;
      const gsGroup = new THREE.Group();
      const basePlat = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.7, 5.0), standDeckMat);
      basePlat.position.y = 0.35;
      basePlat.receiveShadow = true;
      gsGroup.add(basePlat);

      // 4 tiered seating steps rising away from the road
      for (let tier = 0; tier < 4; tier++) {
        const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.55, 1.05), standStepMat);
        const stepZ = -1.6 + tier * 1.05;
        const stepY = 0.85 + tier * 0.55;
        stepMesh.position.set(0, stepY, stepZ);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        gsGroup.add(stepMesh);

        // Place spectators along each tier
        for (let sx = -4.8; sx <= 4.8; sx += 1.2) {
          if (propRng() < 0.18) continue;
          const localPt = new THREE.Vector3(sx + (propRng() - 0.5) * 0.3, stepY + 0.28, stepZ + (propRng() - 0.5) * 0.2);
          crowdPositions.push({ gsGroup, localPt, scale: 0.88 + propRng() * 0.22 });
        }
      }

      // Canopy pillars & angled roof + sponsor fascia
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
      if (Math.abs(st.curvature) <= 0.017) continue;
      const out = st.curvature > 0 ? -1 : 1;
      const offW = st.halfW + 0.90;
      const tx = st.pos.x + st.lx * out * offW;
      const tz = st.pos.z + st.lz * out * offW;
      const clear = findNearestIfClear(tx, tz, 0.72);
      if (!clear) continue;
      const ty = embankmentY(clear.st.height, clear.latDist, clear.st.halfW);
      const stackH = (i % 4 === 0) ? 3 : 2;
      const isRed = ((i / 2) | 0) % 2 === 0;
      for (let s = 0; s < stackH; s++) {
        tireBarrierCoords.push({ x: tx, y: ty + 0.14 + s * 0.27, z: tz, isRed: s % 2 === 0 ? isRed : !isRed });
      }
    }
    if (tireBarrierCoords.length > 0) {
      const barrierTireGeo = new THREE.TorusGeometry(0.32, 0.14, 10, 16);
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

    // 4. 48–56 Crisp Trackside Sponsor Ad Boards along straights & arena zones at st.halfW + 0.75 m
    const adLegGeo = new THREE.BoxGeometry(0.08, 0.95, 0.08);
    const adPanelGeo = new THREE.BoxGeometry(2.6, 0.85, 0.10);
    let adCount = 0;
    for (let i = 8; i < this._finishIdx - 8 && adCount < 56; i += 14) {
      const st = this.stations[i];
      if (Math.abs(st.curvature) > 0.015 && i > 30 && i < this._finishIdx - 30) continue;
      const side = (adCount % 2 === 0) ? 1 : -1;
      const offW = st.halfW + 0.75;
      const ax = st.pos.x + st.lx * side * offW;
      const az = st.pos.z + st.lz * side * offW;
      const clear = findNearestIfClear(ax, az, 0.65);
      if (!clear) continue;
      const ay = embankmentY(clear.st.height, clear.latDist, clear.st.halfW);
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
  }

  loadStage(stageDef, bestRecord = null) {
    this.stageDef = stageDef || STAGES[0];
    this._clearStageGroup();
    this.chassis.setSurface(this.stageDef.surface || 'gravel');
    this._buildStage();
    if (this._rivalsInput?.length) this._rebuildRivals();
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

    const splitGeo = new THREE.ExtrudeGeometry((() => {
      const s = new THREE.Shape();
      s.moveTo(0.24, 0); s.quadraticCurveTo(0.28, 0.04, 0.20, 0.075);
      s.lineTo(-0.24, 0.075); s.lineTo(-0.24, 0); s.closePath();
      return s;
    })(), { depth: 1.88, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 4, curveSegments: 10 });
    splitGeo.translate(0, 0, -0.94);
    splitGeo.rotateY(-Math.PI * 0.5);
    addPart(splitGeo, carbon, 0, 0.20, 1.93);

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
    addPart(new THREE.BoxGeometry(1.90, 0.030, 0.06), this._accentMat, 0, 0.25, 2.16);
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
    addPart(mainWingGeo, this._secondaryMat, 0, 1.34, -2.02, true).rotation.x = -0.10;

    const flapWingGeo = new THREE.ExtrudeGeometry(airfoilShape(0.19, 0.034), {
      depth: 1.72, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.010, bevelSegments: 3, curveSegments: 12,
    });
    flapWingGeo.translate(0, 0, -0.86);
    flapWingGeo.rotateY(-Math.PI * 0.5);
    addPart(flapWingGeo, this._secondaryMat, 0, 1.43, -2.14, true).rotation.x = -0.25;
    addPart(new THREE.CapsuleGeometry(0.014, 1.74, 4, 8), this._accentMat, 0, 1.45, -2.22).rotation.z = Math.PI * 0.5;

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
      addPart(neckGeo, carbon, sx, 1.12, -1.96, true);
      addPart(endplateGeo, this._paintMat, sx * 1.59, 1.36, -2.06, true);
      addPart(new THREE.CapsuleGeometry(0.015, 0.42, 4, 8), this._accentMat, sx * 1.61, 1.48, -2.06).rotation.x = Math.PI * 0.5;
    }

    // Sculpted wrap-around headlights, rally bumper LED pods, taillights & ALS exhaust flame
    const headHousingMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.4 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 2.4 });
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
      addPart(podBezelGeo, carbon, px, 0.43, 2.09);
      addPart(podBulbGeo, headMat, px, 0.43, 2.11);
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

  applyCarLivery(livery) {
    if (!livery) return;
    if (livery.primary != null && this._paintMat) this._paintMat.color.set(livery.primary);
    if (livery.secondary != null && this._secondaryMat) this._secondaryMat.color.set(livery.secondary);
    if (livery.accent != null && this._accentMat) {
      this._accentMat.color.set(livery.accent);
      if (this._sunstripAccentMat) this._sunstripAccentMat.color.set(livery.accent);
    }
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

    const leadM = clamp(65 + (tel?.speedMs ?? 0) * 2.1, 70, 145);
    this._speakPacenote(ev, ev2, curDist, leadM, nowMs);
    return out;
  }

  _updateEffects(tel, dt, groundHeight = tel.y, offRoad = false) {
    this.carGroup.position.set(tel.x, tel.y, tel.z);
    this.carGroup.rotation.set(tel.pitch, tel.yaw, tel.roll);
    this.carBody.position.y = tel.bodyHeave ?? 0;
    if (this.skyDome) this.skyDome.position.set(tel.x, tel.y, tel.z);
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
      this.wheelSteers[i].position.y = 0.325 + clamp((tel.suspComp?.[i] ?? 0.07) - 0.07, -0.10, 0.14);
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
      if (!tel.airborne && tel.surface === 'gravel' && tel.speedMs > 3) {
        this._vibPhase += dt * (28 + tel.speedMs * 1.2);
        const amp = 0.005 * clamp(tel.speedMs / 35, 0, 1);
        vibY = Math.sin(this._vibPhase) * amp;
        vibX = Math.cos(this._vibPhase * 0.7) * amp * 0.5;
      }
      this._cockpitEye.set(0.28 + vibX, 1.15 + vibY - this._camThump, 0.06);
      this.carBody.localToWorld(this._cockpitEye);
      this._cockpitTarget.set(0.28 + apexOff, 1.07 - this._camThump * 0.65, 14.0);
      this.carBody.localToWorld(this._cockpitTarget);
      this._cockpitUp.set(0, 1, 0).applyQuaternion(this.carGroup.quaternion).lerp(this._worldUp, 0.35).normalize();
      this.camera.up.copy(this._cockpitUp);
      this.camera.position.copy(this._cockpitEye);
      this.camera.lookAt(this._cockpitTarget);
      this.camera.fov = 78;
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

    // Golden-hour shadow frustum centered ahead of the car
    const aheadX = tel.x + sy * 22;
    const aheadZ = tel.z + cy * 22;
    this.sun.target.position.set(aheadX, tel.y, aheadZ);
    this.sun.position.set(aheadX + 65, tel.y + 52, aheadZ + 40);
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
    if (!this.voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
    return this.voiceEnabled;
  }

  _speakRaw(text, nowMs) {
    if (!this.voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    this._lastSpeakMs = nowMs;
    try {
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'sv-SE';
      utt.rate = 1.22;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utt);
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

    // AI rival cars as crisp cyan/white dots
    if (this.rivals && this.rivals.length > 0) {
      for (let i = 0; i < this.rivals.length; i++) {
        const r = this.rivals[i];
        const rx = w - ox - (r.x - b.minX) * scale;
        const ry = h - oz - (r.z - b.minZ) * scale;
        ctx.beginPath();
        ctx.arc(rx, ry, 2.7, 0, Math.PI * 2);
        ctx.fillStyle = '#22d3ee';
        ctx.fill();
        ctx.lineWidth = 1.0;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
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

  _ensureRivalGeos() {
    if (this._rivalGeos) return this._rivalGeos;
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

    const wingGeo = new THREE.BoxGeometry(1.74, 0.07, 0.34);
    const wingPostGeo = new THREE.BoxGeometry(0.06, 0.52, 0.18);
    const stripeGeo = new THREE.BoxGeometry(1.78, 0.07, 2.15);
    const wheelGeo = new THREE.CylinderGeometry(0.325, 0.325, 0.24, 16);
    wheelGeo.rotateZ(Math.PI * 0.5);
    const rimGeo = new THREE.CylinderGeometry(0.20, 0.20, 0.25, 12);
    rimGeo.rotateZ(Math.PI * 0.5);
    const headGeo = new THREE.BoxGeometry(0.28, 0.09, 0.06);
    const tailGeo = new THREE.BoxGeometry(0.32, 0.10, 0.06);
    const shadowGeo = new THREE.PlaneGeometry(2.2, 4.3);
    shadowGeo.rotateX(-Math.PI * 0.5);

    this._rivalGeos = { bodyGeo, cabinGeo, wingGeo, wingPostGeo, stripeGeo, wheelGeo, rimGeo, headGeo, tailGeo, shadowGeo };
    return this._rivalGeos;
  }

  _clearRivalMeshes() {
    if (!this._rivalsGroup) return;
    const geos = this._rivalGeos ? new Set(Object.values(this._rivalGeos)) : null;
    this._rivalsGroup.traverse((obj) => {
      if (obj.geometry && (!geos || !geos.has(obj.geometry))) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m) => { if (m && m !== this._shadowMat) m.dispose(); });
        else if (obj.material !== this._shadowMat) obj.material.dispose();
      }
    });
    this._rivalsGroup.clear();
  }

  setRivals(rivals = []) {
    this._rivalsInput = Array.isArray(rivals) ? rivals : [];
    this._rebuildRivals();
    this._resetRivals();
  }

  _rebuildRivals() {
    this._clearRivalMeshes();
    this.rivals = [];
    this._rivalsSummary.length = 0;
    const list = this._rivalsInput || [];
    if (!list.length) return;

    const geos = this._ensureRivalGeos();
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1320, roughness: 0.12, metalness: 0.68, clearcoat: 0.85, envMapIntensity: 1.4 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.88 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.72, roughness: 0.28 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 2.2 });
    const tailMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xff1e1e, emissiveIntensity: 1.4 });
    const shadowMat = this._shadowMat || new THREE.MeshBasicMaterial({ color: 0x05070a, transparent: true, opacity: 0.55, depthWrite: false });

    const goldSec = this.stageDef?.medals?.gold ?? 120;
    const n = list.length;

    for (let i = 0; i < n; i++) {
      const src = list[i] || {};
      const primary = src.primaryColor ?? 0x3b82f6;
      const accent = src.accentColor ?? 0xfacc15;
      const paintMat = new THREE.MeshPhysicalMaterial({
        color: primary,
        metalness: 0.36,
        roughness: 0.26,
        clearcoat: 0.8,
        clearcoatRoughness: 0.16,
        envMapIntensity: 1.2,
      });
      const accentMat = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.35, metalness: 0.25 });

      const group = new THREE.Group();
      group.rotation.order = 'YXZ';

      const body = new THREE.Mesh(geos.bodyGeo, paintMat);
      body.castShadow = true;
      const cabin = new THREE.Mesh(geos.cabinGeo, glassMat);
      cabin.castShadow = true;
      const stripe = new THREE.Mesh(geos.stripeGeo, accentMat);
      stripe.position.set(0, 0.42, -0.10);
      const wing = new THREE.Mesh(geos.wingGeo, accentMat);
      wing.position.set(0, 1.36, -2.02);
      wing.rotation.x = -0.12;
      wing.castShadow = true;
      const postL = new THREE.Mesh(geos.wingPostGeo, glassMat);
      postL.position.set(0.54, 1.08, -1.96);
      const postR = new THREE.Mesh(geos.wingPostGeo, glassMat);
      postR.position.set(-0.54, 1.08, -1.96);
      group.add(body, cabin, stripe, wing, postL, postR);

      for (const lx of [0.62, -0.62]) {
        const hl = new THREE.Mesh(geos.headGeo, headMat);
        hl.position.set(lx, 0.58, 2.04);
        const tl = new THREE.Mesh(geos.tailGeo, tailMat);
        tl.position.set(lx, 0.68, -2.08);
        group.add(hl, tl);
      }

      const shadow = new THREE.Mesh(geos.shadowGeo, shadowMat);
      shadow.position.y = 0.04;
      group.add(shadow);

      const wheels = [];
      for (const [wx, wz] of [[0.84, 1.18], [-0.84, 1.18], [0.84, -1.38], [-0.84, -1.38]]) {
        const wGrp = new THREE.Group();
        wGrp.position.set(wx, 0.325, wz);
        const tire = new THREE.Mesh(geos.wheelGeo, tireMat);
        tire.castShadow = true;
        const rim = new THREE.Mesh(geos.rimGeo, rimMat);
        wGrp.add(tire, rim);
        group.add(wGrp);
        wheels.push(wGrp);
      }
      this._rivalsGroup.add(group);

      const frac = n > 1 ? i / (n - 1) : 0;
      const startOffsetM = Number.isFinite(src.startOffsetM) ? src.startOffsetM : (10 + frac * 45);
      const targetTimeSec = Number.isFinite(src.targetTimeSec) ? src.targetTimeSec : (goldSec * (0.98 + frac * 0.24));
      const laneBias = (i % 2 === 0 ? 1 : -1) * (0.9 + (i % 3) * 0.45);

      const rival = {
        id: src.id ?? `rival_${i}`,
        name: src.name ?? `Rival ${i + 1}`,
        startDistM: startOffsetM,
        targetTimeSec,
        laneSeed: i * 1.37 + 0.5,
        laneBias,
        distM: startOffsetM,
        lat: laneBias,
        stationIdx: 0,
        wheelAngle: 0,
        lastSpeedMs: 0,
        finished: false,
        finishTimeSec: null,
        x: 0,
        y: 0,
        z: 0,
        group,
        wheels,
      };
      this.rivals.push(rival);
      this._rivalsSummary.push({ id: rival.id, name: rival.name, distM: rival.distM, finishTimeSec: null });
    }
  }

  _sampleStationAtDist(distM, hintIdx = 0) {
    const sts = this.stations;
    const maxIdx = sts.length - 1;
    let idx = clamp(hintIdx, 0, maxIdx - 1);
    while (idx < maxIdx - 1 && sts[idx + 1].dist < distM) idx++;
    while (idx > 0 && sts[idx].dist > distM) idx--;
    const a = sts[idx];
    const b = sts[idx + 1];
    const span = Math.max(0.01, b.dist - a.dist);
    const t = clamp((distM - a.dist) / span, 0, 1);
    const tx = lerp(a.tx, b.tx, t);
    const tz = lerp(a.tz, b.tz, t);
    const hLen = Math.hypot(tx, tz) || 1;
    const ntx = tx / hLen;
    const ntz = tz / hLen;
    return {
      idx,
      x: lerp(a.pos.x, b.pos.x, t),
      z: lerp(a.pos.z, b.pos.z, t),
      height: lerp(a.height, b.height, t),
      tx: ntx,
      tz: ntz,
      lx: ntz,
      lz: -ntx,
      slope: lerp(a.slope, b.slope, t),
      curvature: lerp(a.curvature, b.curvature, t),
      camber: lerp(a.camber, b.camber, t),
      halfW: lerp(a.halfW, b.halfW, t),
    };
  }

  _placeRivalMesh(r, dt = 0, speedMs = 0) {
    const st = this._sampleStationAtDist(r.distM, r.stationIdx);
    r.stationIdx = st.idx;
    const maxLat = Math.max(0.6, st.halfW - 1.3);
    const apexLine = clamp(-st.curvature * 58, -maxLat * 0.65, maxLat * 0.65);
    const weave = Math.sin(r.distM * 0.014 + r.laneSeed) * (maxLat * 0.45) + r.laneBias * 0.35;
    const targetLat = clamp(apexLine + weave, -maxLat, maxLat);
    r.lat = dt > 0 ? lerp(r.lat, targetLat, clamp(dt * 3.2, 0, 1)) : targetLat;

    const bankY = -clamp(r.lat, -st.halfW, st.halfW) * st.camber;
    r.x = st.x + st.lx * r.lat;
    r.y = st.height + bankY;
    r.z = st.z + st.lz * r.lat;

    const slip = clamp(st.curvature * 5.2, -0.20, 0.20) * clamp(speedMs / 25, 0, 1);
    const bodyRoll = clamp(-st.curvature * speedMs * 0.08, -0.08, 0.08);
    r.group.position.set(r.x, r.y, r.z);
    r.group.rotation.set(-st.slope, Math.atan2(st.tx, st.tz) + slip, -st.camber + bodyRoll);

    if (dt > 0 && speedMs > 0.1) {
      r.wheelAngle = (r.wheelAngle + (speedMs / 0.325) * dt) % (Math.PI * 2);
      for (let w = 0; w < r.wheels.length; w++) r.wheels[w].rotation.x = r.wheelAngle;
    }
  }

  _resetRivals() {
    if (!this.rivals || !this.rivals.length || !this.stations?.length) return;
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      r.distM = r.startDistM;
      r.stationIdx = 0;
      r.lat = r.laneBias;
      r.wheelAngle = 0;
      r.lastSpeedMs = 0;
      r.finished = false;
      r.finishTimeSec = null;
      this._placeRivalMesh(r, 0, 0);
      this._rivalsSummary[i].distM = r.distM;
      this._rivalsSummary[i].finishTimeSec = null;
    }
  }

  _updateRivals(dt) {
    if (!this.rivals || !this.rivals.length || !this.stations?.length) return;
    const N = this.stations.length - 1;
    const finishDist = this.stations[this._finishIdx].dist;
    const maxCoastDist = this.totalDistM - 6;

    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      let speed = 0;
      if (!r.finished) {
        let peakC = 0;
        const hi = Math.min(N, r.stationIdx + 10);
        for (let k = r.stationIdx; k <= hi; k++) {
          const ac = Math.abs(this.stations[k].curvature);
          if (ac > peakC) peakC = ac;
        }
        const cornerFactor = clamp(1.0 - peakC * 16.5, 0.44, 1.18);
        const baseSpeed = (finishDist - r.startDistM) / Math.max(15, r.targetTimeSec);
        const paceWave = 1 + 0.04 * Math.sin(this.stageTime * 0.65 + r.laneSeed * 2.1);
        speed = clamp(baseSpeed * (cornerFactor / Math.max(0.45, this._aiCurvAvg)) * paceWave, 10, 58);

        // Gentle side-by-side lane offset if catching another rival closely
        for (let j = 0; j < this.rivals.length; j++) {
          if (i === j) continue;
          const o = this.rivals[j];
          const gap = o.distM - r.distM;
          if (gap > 0 && gap < 6.5 && Math.abs(o.lat - r.lat) < 1.8) {
            r.laneBias = r.lat >= o.lat ? 1.4 : -1.4;
          }
        }

        const prevDist = r.distM;
        r.distM += speed * dt;
        if (r.distM >= finishDist) {
          const fracOver = (r.distM - finishDist) / Math.max(0.01, r.distM - prevDist);
          r.finished = true;
          r.finishTimeSec = Math.max(0.1, this.stageTime - dt * (1 - clamp(fracOver, 0, 1)));
        }
      } else if (r.distM < maxCoastDist) {
        speed = Math.max(0, r.lastSpeedMs * Math.max(0, 1 - dt * 1.4));
        r.distM = Math.min(maxCoastDist, r.distM + speed * dt);
      }
      r.lastSpeedMs = speed;
      this._placeRivalMesh(r, dt, speed);

      const s = this._rivalsSummary[i];
      s.distM = r.distM;
      s.finishTimeSec = r.finishTimeSec;
    }
  }

  _computeRaceStanding(playerDistM) {
    const total = (this.rivals?.length || 0) + 1;
    let ahead = 0;
    for (let i = 0; i < (this.rivals?.length || 0); i++) {
      const r = this.rivals[i];
      if (this.finished) {
        if (r.finishTimeSec !== null && r.finishTimeSec < this.stageTime) ahead++;
      } else if (r.finished || r.distM > playerDistM) {
        ahead++;
      }
    }
    return { position: 1 + ahead, totalRacers: total, rivalsSummary: this._rivalsSummary };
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

      this.sun.target.position.set(tel.x, baseH, tel.z + 10);
      this.sun.position.set(tel.x + 65, baseH + 52, tel.z + 50);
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
      const steerRate = keySteer !== 0 ? 3.8 : (gp.steer !== 0 ? 18.0 : 9.8);
      this._steerSmooth += (rawSteer - this._steerSmooth) * clamp(dt * steerRate, 0, 1);
      steerOut = Math.sign(this._steerSmooth) * Math.pow(Math.abs(this._steerSmooth), 1.45);
    }

    if (this.countdown > 0) {
      const preCeil = Math.ceil(this.countdown);
      if (preCeil !== this._lastCountdownSpoken && preCeil >= 1 && preCeil <= 3) {
        this._lastCountdownSpoken = preCeil;
        this.audio?.playCountdownBeep?.(false);
        this._speakRaw(preCeil === 3 ? 'Tre' : (preCeil === 2 ? 'Två' : 'Ett'), nowMs);
      }
      this.countdown = Math.max(0, this.countdown - dt);
      if (this.countdown <= 0 && !this._goSpoken) {
        this._goSpoken = true;
        this.startedRun = true;
        this.audio?.playCountdownBeep?.(true);
        this._speakRaw('Kör!', nowMs);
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
        const along = (this.chassis.x - st.pos.x) * st.tx + (this.chassis.z - st.pos.z) * st.tz;
        const excess = Math.abs(ground.lat) - barrierW;
        // Soft elastic pushback along bank without teleport-jittering vertical velocity
        this.chassis.x = st.pos.x + st.tx * along + st.lx * sign * barrierW;
        this.chassis.z = st.pos.z + st.tz * along + st.lz * sign * barrierW;
        this.chassis.vz = 0;
        this.chassis.vx *= Math.max(0.55, 1 - excess * 0.25);
        this.chassis.vy *= -0.15;
        this.chassis.vyaw *= 0.6;
      }
    }

    if (tel.speedKmh > this.topSpeedKmh) this.topSpeedKmh = tel.speedKmh;

    const distM = ground.station.dist;
    const progress = clamp(distM / this.totalDistM, 0, 1);
    if (!holdingLaunch && !this.startedRun && (tel.speedMs > 1.0 || distM > 2)) this.startedRun = true;
    if (this.startedRun && !this.finished) {
      this.stageTime += dt;
      if (this.split1Time === null && progress >= 0.33) {
        this.split1Time = this.stageTime;
        if (this.bestSplits[0] !== null) this.splitDelta = this.split1Time - this.bestSplits[0];
      }
      if (this.split2Time === null && progress >= 0.66) {
        this.split2Time = this.stageTime;
        if (this.bestSplits[1] !== null) this.splitDelta = this.split2Time - this.bestSplits[1];
      }
    }

    if (!this.menuMode && this.countdown <= 0) {
      this._updateRivals(dt);
    }

    if (!this.finished && this._stationIdx >= this._finishIdx) {
      this.finished = true;
      this._spokenEventIds.add('finish');
      this._speakRaw('Målgång!', nowMs);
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
          tel,
        });
      }
    }

    if (this.finished && this.audio?.initialized && this.audio.ctx && this.audio.busGain) {
      this.audio.busGain.gain.setTargetAtTime(0.32, this.audio.ctx.currentTime, 0.30);
    }

    tel.offRoad = offRoad;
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
    f.throttleIn = throttle;
    f.brakeIn = this._brakeSmooth;
    f.steerIn = this._steerSmooth;
    f.gamepadConnected = this.gamepadConnected;
    f.voiceEnabled = this.voiceEnabled;
    f.position = standing.position;
    f.totalRacers = standing.totalRacers;
    f.rivalsSummary = standing.rivalsSummary;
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
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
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
    this._vibPhase = 0;
    this._dashTimer = 0;
    this._braking = false;
    this.split1Time = null;
    this.split2Time = null;
    this.splitDelta = null;
    this._spokenEventIds.clear();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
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

    if (this._rivalsInput?.length && !this.rivals.length) {
      this._rebuildRivals();
    }
    this._resetRivals();

    const st = this.stations[0];
    this.chassis.repair?.();
    this.chassis.reset({ x: st.pos.x, y: st.height, z: st.pos.z, yaw: Math.atan2(st.tx, st.tz) });
    this._camPos.set(st.pos.x - st.tx * 4.9, st.height + 1.88, st.pos.z - st.tz * 4.9);
    const tel = this.chassis.getTelemetry();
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
    this._clearRivalMeshes();
    if (this._rivalGeos) {
      Object.values(this._rivalGeos).forEach((g) => g?.dispose());
      this._rivalGeos = null;
    }
    this._texGravel?.dispose();
    this._texTarmac?.dispose();
    this._texSnow?.dispose();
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
