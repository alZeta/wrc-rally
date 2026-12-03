/**
 * WRC Career, Stage Catalog, Buyable Cars, Swappable Heywood Engines & Upgrade Shop
 * Zero DOM dependencies — 100% Node-testable and directly coupled to Heywood & Chassis physics.
 */

import { clamp } from '../engine/constants.js';
import { solveSteadyState } from '../engine/ecu.js';

/**
 * Deterministic Curated 12 km (~10-minute) World Rally Stage Blueprint Builder.
 * Builds highly curvy, non-self-intersecting marathon stages (~11.5-12.8 km) packed with
 * tight hairpins, switchbacks, rapid S-bends, double-apex sweepers, chicanes & blind crests.
 */
function buildMarathonStageWaypoints({
  seed = 1,
  targetKm = 12.2,
  climbProfile = 'rolling', // 'rolling' | 'alpine' | 'canyon' | 'touge' | 'savanna' | 'coastal'
  hairpinRate = 0.24,
  sBendRate = 0.34,
  crestAmp = 5.5,
  maxClimb = 42,
}) {
  // Deterministic PRNG
  let s = seed >>> 0;
  const rng = () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const wps = [[0, 0, 0], [0, 0.3, 75]];
  let x = 0;
  let y = 0.3;
  let z = 75;
  let distAcc = 75;
  let lastSide = 1;
  const targetM = targetKm * 1000;

  const pushPt = (nx, ny, nz) => {
    const prev = wps[wps.length - 1];
    distAcc += Math.hypot(nx - prev[0], ny - prev[1], nz - prev[2]);
    x = nx;
    y = ny;
    z = nz;
    wps.push([Number(x.toFixed(1)), Number(y.toFixed(1)), Number(z.toFixed(1))]);
  };

  const targetElevAt = (frac) => {
    if (climbProfile === 'alpine') {
      // Steady dramatic mountain climb up to summit at 70%, technical descent
      return frac < 0.72 ? maxClimb * Math.pow(frac / 0.72, 1.05) : maxClimb * (1 - 0.32 * ((frac - 0.72) / 0.28));
    }
    if (climbProfile === 'touge') {
      // Twin mountain pass crests
      return maxClimb * (0.55 * Math.sin(frac * Math.PI) + 0.45 * Math.sin(frac * Math.PI * 2.5) * 0.5 + 0.45 * frac);
    }
    if (climbProfile === 'canyon') {
      return maxClimb * (0.65 * Math.sin(frac * Math.PI * 1.3) + 0.35 * frac);
    }
    if (climbProfile === 'savanna') {
      return maxClimb * (0.4 * Math.sin(frac * Math.PI * 3.0) + 0.3 * Math.cos(frac * Math.PI * 5.0));
    }
    if (climbProfile === 'coastal') {
      return maxClimb * (0.5 + 0.45 * Math.sin(frac * Math.PI * 4.2));
    }
    // Rolling Nordic forest crests
    return maxClimb * (0.45 * Math.sin(frac * Math.PI * 2.2) + 0.35 * Math.sin(frac * Math.PI * 5.5) + 0.2 * frac);
  };

  let segIdx = 0;
  while (distAcc < targetM - 220) {
    segIdx++;
    const frac = clamp(distAcc / targetM, 0, 1);
    const baseY = targetElevAt(frac);
    const roll = rng();
    const x0 = x;
    const z0 = z;

    // Keep lateral ribbon bounded within [-420, +420] while advancing Z cleanly (guarantees zero self-intersection!)
    let dir = lastSide * -1;
    if (x0 > 240) dir = -1;
    else if (x0 < -240) dir = 1;
    else if (rng() < 0.18) dir = lastSide;
    lastSide = dir;

    if (roll < hairpinRate) {
      // Tight WRC Switchback Hairpin (min radius ~19-24m -> zero road ribbon pinching, huge rally feel!)
      const reachX = (112 + rng() * 34) * dir;
      const climbStep = (climbProfile === 'alpine' || climbProfile === 'touge') ? 3.2 : 1.4;
      pushPt(x0 + reachX * 0.48, baseY + climbStep * 0.3, z0 + 44);
      pushPt(x0 + reachX * 0.92, baseY + climbStep * 0.7, z0 + 84);
      pushPt(x0 + reachX * 1.04, baseY + climbStep * 1.1, z0 + 124);
      pushPt(x0 + reachX * 0.78, baseY + climbStep * 1.5, z0 + 158);
      pushPt(x0 + reachX * 0.24, baseY + climbStep * 1.8, z0 + 186);
      pushPt(x0 - reachX * 0.16, baseY + climbStep * 2.0, z0 + 236);
    } else if (roll < hairpinRate + sBendRate) {
      // Rapid Linked Technical S-Bends (crisp alternating rhythm turns!)
      const amp = 44 + rng() * 22;
      const stepZ = 58 + rng() * 14;
      const crest = (rng() - 0.35) * crestAmp;
      pushPt(x0 + dir * amp * 0.85, baseY + crest * 0.6, z0 + stepZ);
      pushPt(x0 + dir * amp * 0.12, baseY + crest * 1.1, z0 + stepZ * 1.95);
      pushPt(x0 - dir * amp * 0.85, baseY - crest * 0.4, z0 + stepZ * 2.90);
      pushPt(x0 - dir * amp * 0.10, baseY + crest * 0.4, z0 + stepZ * 3.85);
      pushPt(x0 + dir * amp * 0.60, baseY, z0 + stepZ * 4.80);
    } else if (roll < hairpinRate + sBendRate + 0.24) {
      // Double-Apex Tightening 2/3 Corner + Blind Crest
      const spanX = (86 + rng() * 32) * dir;
      const stepZ = 62 + rng() * 14;
      const crestH = crestAmp * (0.8 + rng() * 0.75);
      pushPt(x0 + spanX * 0.38, baseY + crestH, z0 + stepZ);
      pushPt(x0 + spanX * 0.88, baseY + crestH * 0.3, z0 + stepZ * 1.95);
      pushPt(x0 + spanX * 0.98, baseY - crestH * 0.3, z0 + stepZ * 2.80);
      pushPt(x0 + spanX * 0.48, baseY + crestH * 0.2, z0 + stepZ * 3.65);
    } else {
      // Flowing High-Speed Sweeper with Undulating Crests & Technical Chicane
      const swingX = (76 + rng() * 34) * dir;
      const stepZ = 70 + rng() * 16;
      const bump = crestAmp * (0.9 + rng() * 0.85);
      pushPt(x0 + swingX * 0.54, baseY + bump, z0 + stepZ);
      pushPt(x0 + swingX * 0.94, baseY - bump * 0.45, z0 + stepZ * 2.0);
      pushPt(x0 + swingX * 0.38, baseY + bump * 0.7, z0 + stepZ * 2.95);
      pushPt(x0 - swingX * 0.18, baseY, z0 + stepZ * 3.90);
    }
  }

  // Crisp fast finish straight
  const endY = targetElevAt(1.0);
  pushPt(x, endY, z + 95);
  pushPt(x, endY, z + 190);
  return wps;
}

export const STAGES = [
  {
    id: 'finland',
    name: 'Rally Finland — Ouninpohja Marathon',
    country: '🇫🇮 FINLAND',
    surface: 'gravel',
    surfaceLabel: 'GRUS',
    difficulty: 'Medel',
    roadHalfW: 4.35,
    description: 'Klassisk finsk ~12.3 km skogsmaraton (~10 min) med täta barrskogsportaler, blinda krönhopp och oändliga S-kurvor.',
    medals: { gold: 560, silver: 650, bronze: 770 },
    prizes: { finish: 14000, bronze: 10000, silver: 22000, gold: 45000 },
    biome: {
      skyTop: 0x1d4f8a, skyMid: 0x7fb0dc, skyHor: 0xd4e2ee, fog: 0x9eb8ce,
      treeColor: 0x1a3a24, trunkColor: 0x4a3525, terrainRGB: [0.22, 0.35, 0.17], rockColor: 0x6b7280,
      treeStyle: 'nordic', weather: 'clear',
      lighting: { sunColor: 0xfff0d4, sunIntensity: 2.35, sunPos: [68, 50, 42], hemiSky: 0xdceeff, hemiGround: 0x2d3f26, fogDensity: 0.00068, headlightsOn: false },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 1041, targetKm: 12.3, climbProfile: 'rolling', hairpinRate: 0.20, sBendRate: 0.38, crestAmp: 6.8, maxClimb: 36 }),
  },
  {
    id: 'sweden',
    name: 'Rally Sweden — Värmland Winter',
    country: '🇸🇪 SVERIGE',
    surface: 'snow',
    surfaceLabel: 'SNÖ & IS',
    difficulty: 'Medel',
    roadHalfW: 4.45,
    description: 'Djupa snövallar och trånga vintertunnlar genom ~12.2 km värmländsk granskog — perfekta skandinaviska retursladdar!',
    medals: { gold: 590, silver: 685, bronze: 810 },
    prizes: { finish: 15000, bronze: 11000, silver: 24000, gold: 48000 },
    biome: {
      skyTop: 0x2b5482, skyMid: 0x9bbcd9, skyHor: 0xe2ecf6, fog: 0xc4d7e8,
      treeColor: 0x234136, trunkColor: 0x4b3a2c, terrainRGB: [0.82, 0.88, 0.94], rockColor: 0x94a3b8,
      treeStyle: 'winter', weather: 'snow',
      lighting: { sunColor: 0xffe4c4, sunIntensity: 1.95, sunPos: [82, 26, 36], hemiSky: 0xd8ecff, hemiGround: 0x7f93a8, fogDensity: 0.00095, headlightsOn: true },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 2077, targetKm: 12.2, climbProfile: 'rolling', hairpinRate: 0.24, sBendRate: 0.36, crestAmp: 4.8, maxClimb: 28 }),
  },
  {
    id: 'montecarlo',
    name: 'Rallye Monte-Carlo — Col de Turini',
    country: '🇲🇨 MONACO',
    surface: 'tarmac',
    surfaceLabel: 'ASFALT',
    difficulty: 'Svår',
    roadHalfW: 4.10,
    description: 'Ikonisk ~11.9 km alpasfalt upp mot bergspasset med tätt liggande serpentinhårnålar, räcken och skarpa chikaner.',
    medals: { gold: 550, silver: 640, bronze: 760 },
    prizes: { finish: 16000, bronze: 12000, silver: 26000, gold: 52000 },
    biome: {
      skyTop: 0x162b63, skyMid: 0x4c6fa8, skyHor: 0xd9a78b, fog: 0x98a6bd,
      treeColor: 0x213e2c, trunkColor: 0x524134, terrainRGB: [0.34, 0.38, 0.33], rockColor: 0x78716c,
      treeStyle: 'alpine', weather: 'mist',
      lighting: { sunColor: 0xffc694, sunIntensity: 1.75, sunPos: [-74, 24, 52], hemiSky: 0xaec4e8, hemiGround: 0x2b3038, fogDensity: 0.00092, headlightsOn: true },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 3099, targetKm: 11.9, climbProfile: 'alpine', hairpinRate: 0.34, sBendRate: 0.34, crestAmp: 3.4, maxClimb: 135 }),
  },
  {
    id: 'acropolis',
    name: 'Acropolis Rally — Lamia Mountain',
    country: '🇬🇷 GREKLAND',
    surface: 'gravel',
    surfaceLabel: 'BERG-GRUS',
    difficulty: 'Svår',
    roadHalfW: 4.15,
    description: 'Brant ~12.1 km grekisk bergsklättring omgiven av klippblock, olivlundar och krävande dubbelhårnålar.',
    medals: { gold: 585, silver: 680, bronze: 805 },
    prizes: { finish: 17000, bronze: 13000, silver: 28000, gold: 56000 },
    biome: {
      skyTop: 0x1b4ec8, skyMid: 0x6ec3f0, skyHor: 0xfbe8b8, fog: 0xdccbb0,
      treeColor: 0x3b4d2b, trunkColor: 0x5c4033, terrainRGB: [0.56, 0.43, 0.28], rockColor: 0xa89276,
      treeStyle: 'mediterranean', weather: 'dust',
      lighting: { sunColor: 0xfff1cc, sunIntensity: 2.65, sunPos: [55, 68, 35], hemiSky: 0xfff4d9, hemiGround: 0x5c4730, fogDensity: 0.00066, headlightsOn: false },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 4123, targetKm: 12.1, climbProfile: 'alpine', hairpinRate: 0.32, sBendRate: 0.34, crestAmp: 4.2, maxClimb: 148 }),
  },
  {
    id: 'kenya',
    name: 'Safari Rally Kenya — Naivasha Savanna',
    country: '🇰🇪 KENYA',
    surface: 'mud',
    surfaceLabel: 'LERA & SAVANN',
    difficulty: 'Svår',
    roadHalfW: 4.40,
    description: 'Vild ~12.5 km rödjord- och lerspecial över kenyansk savann bland akaciaträd, stenblock och snabba S-sektioner.',
    medals: { gold: 610, silver: 710, bronze: 835 },
    prizes: { finish: 18000, bronze: 14000, silver: 30000, gold: 60000 },
    biome: {
      skyTop: 0x265999, skyMid: 0x89b8d4, skyHor: 0xf7d79d, fog: 0xd8bd92,
      treeColor: 0x445728, trunkColor: 0x5a3e28, terrainRGB: [0.58, 0.36, 0.20], rockColor: 0x8c6d53,
      treeStyle: 'savanna', weather: 'dust',
      lighting: { sunColor: 0xffdf9e, sunIntensity: 2.75, sunPos: [62, 60, -34], hemiSky: 0xffebc2, hemiGround: 0x663f22, fogDensity: 0.00075, headlightsOn: false },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 5189, targetKm: 12.5, climbProfile: 'savanna', hairpinRate: 0.22, sBendRate: 0.38, crestAmp: 4.5, maxClimb: 46 }),
  },
  {
    id: 'japan',
    name: 'Rally Japan — Mount Fuji Touge',
    country: '🇯🇵 JAPAN',
    surface: 'wet_tarmac',
    surfaceLabel: 'VÅT ASFALT',
    difficulty: 'Expert',
    roadHalfW: 4.05,
    description: 'Dimhöljd ~11.8 km japansk bergstouge genom tät cypresstunnel med tätast möjliga hårnålar och blöt asfalt!',
    medals: { gold: 575, silver: 668, bronze: 790 },
    prizes: { finish: 19000, bronze: 15000, silver: 32000, gold: 64000 },
    biome: {
      skyTop: 0x1c314e, skyMid: 0x56718f, skyHor: 0xaab9c7, fog: 0x8094a8,
      treeColor: 0x163826, trunkColor: 0x3f2e22, terrainRGB: [0.19, 0.33, 0.20], rockColor: 0x525866,
      treeStyle: 'cypress', weather: 'rain',
      lighting: { sunColor: 0xdbeafe, sunIntensity: 1.45, sunPos: [-58, 34, 48], hemiSky: 0x9cb4cc, hemiGround: 0x1e2c22, fogDensity: 0.00125, headlightsOn: true },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 6251, targetKm: 11.8, climbProfile: 'touge', hairpinRate: 0.38, sBendRate: 0.36, crestAmp: 3.6, maxClimb: 128 }),
  },
  {
    id: 'argentina',
    name: 'Rally Argentina — El Cóndor Canyon',
    country: '🇦🇷 ARGENTINA',
    surface: 'gravel',
    surfaceLabel: 'KANJON-GRUS',
    difficulty: 'Expert',
    roadHalfW: 4.25,
    description: 'Höghöjdssträcka (~12.4 km) i Anderna med trånga klippkanjoner, svepande krön och dramatiska hårnålskombinationer.',
    medals: { gold: 595, silver: 690, bronze: 815 },
    prizes: { finish: 20000, bronze: 16000, silver: 34000, gold: 68000 },
    biome: {
      skyTop: 0x16428c, skyMid: 0x679fd4, skyHor: 0xf2dfc4, fog: 0xd2c4ae,
      treeColor: 0x35482b, trunkColor: 0x594232, terrainRGB: [0.48, 0.41, 0.31], rockColor: 0x8a7968,
      treeStyle: 'canyon', weather: 'clear',
      lighting: { sunColor: 0xffe8bf, sunIntensity: 2.55, sunPos: [-64, 56, -32], hemiSky: 0xf7e7cf, hemiGround: 0x524535, fogDensity: 0.00062, headlightsOn: false },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 7319, targetKm: 12.4, climbProfile: 'canyon', hairpinRate: 0.28, sBendRate: 0.36, crestAmp: 5.8, maxClimb: 118 }),
  },
  {
    id: 'newzealand',
    name: 'Rally New Zealand — Whaanga Coast',
    country: '🇳🇿 NYA ZEELAND',
    surface: 'gravel',
    surfaceLabel: 'KUST-GRUS',
    difficulty: 'Medel',
    roadHalfW: 4.30,
    description: 'Världens kanske bästa rallyväg (~12.3 km): oändliga doserade S-kurvor genom tät regnskog och ormbunkskorridorer.',
    medals: { gold: 570, silver: 660, bronze: 785 },
    prizes: { finish: 17000, bronze: 13000, silver: 28000, gold: 56000 },
    biome: {
      skyTop: 0x17568a, skyMid: 0x6ab4d8, skyHor: 0xd3ebf5, fog: 0xa4cad9,
      treeColor: 0x194828, trunkColor: 0x463626, terrainRGB: [0.20, 0.40, 0.19], rockColor: 0x64748b,
      treeStyle: 'rainforest', weather: 'mist',
      lighting: { sunColor: 0xfff3d6, sunIntensity: 2.25, sunPos: [72, 46, -45], hemiSky: 0xcbe9f5, hemiGround: 0x244225, fogDensity: 0.00078, headlightsOn: false },
    },
    waypoints: buildMarathonStageWaypoints({ seed: 8429, targetKm: 12.3, climbProfile: 'coastal', hairpinRate: 0.22, sBendRate: 0.44, crestAmp: 5.0, maxClimb: 76 }),
  },
];

export const CARS = [
  {
    id: 'rally5',
    name: 'Clubman R5 1.4 Rally5',
    classLabel: 'Clubman Rally5',
    price: 0,
    mass: 1210,
    aeroCl: 0.28,
    aeroCd: 0.44,
    brakeMult: 0.96,
    suspMult: 0.90,
    finalDrive: 3.45, // Calm, progressive clubman gearing (~9.2s 0-100)
    defaultEngine: 'eng_r5_14',
    livery: { primary: 0x3b82f6, secondary: 0xf8fafc, accent: 0xef4444 },
    desc: 'Lugn, superkontrollerad instegs-rallybil (~108 hk). Perfekt för att bemästra bromspunkter och rallysladd!',
  },
  {
    id: 'rally3',
    name: 'Nordic R3 Turbo AWD',
    classLabel: 'Rally3',
    price: 22000,
    mass: 1255,
    aeroCl: 0.58,
    aeroCd: 0.44,
    brakeMult: 1.00,
    suspMult: 0.96,
    finalDrive: 3.85,
    defaultEngine: 'eng_r3_15',
    livery: { primary: 0x2563eb, secondary: 0xf8fafc, accent: 0x38bdf8 },
    desc: 'Steget upp till äkta rallyturbo (~265 hk) med bra balans på grus och snö.',
  },
  {
    id: 'rally2',
    name: 'Škoda-Spec R2 Evo',
    classLabel: 'Rally2',
    price: 48000,
    mass: 1230,
    aeroCl: 0.76,
    aeroCd: 0.43,
    brakeMult: 1.05,
    suspMult: 1.02,
    finalDrive: 4.05,
    defaultEngine: 'eng_r2_16',
    livery: { primary: 0x22c55e, secondary: 0x111827, accent: 0xa3e635 },
    desc: 'Balanserad Rally2-klassiker med vassa bromsar och högt chassigrepp.',
  },
  {
    id: 'groupa',
    name: '95 Impreza-Spec Grp A',
    classLabel: 'Group A Legend',
    price: 85000,
    mass: 1205,
    aeroCl: 0.80,
    aeroCd: 0.41,
    brakeMult: 1.08,
    suspMult: 1.06,
    finalDrive: 4.05,
    defaultEngine: 'eng_grpa_20',
    livery: { primary: 0x1d4ed8, secondary: 0xfacc15, accent: 0xfde047 },
    desc: 'Ikonisk 90-tals rallylegend i blått & guld med 2.0-liters vridmoment!',
  },
  {
    id: 'wrc1',
    name: 'WRC Rally1 GRE Works',
    classLabel: 'WRC Rally1',
    price: 145000,
    mass: 1190,
    aeroCl: 1.08,
    aeroCd: 0.42,
    brakeMult: 1.14,
    suspMult: 1.12,
    finalDrive: 4.10,
    defaultEngine: 'eng_wrc_16',
    livery: { primary: 0x8bb0e8, secondary: 0x161b24, accent: 0xef4444 },
    desc: 'Fabriksbyggd WRC-värsting i Hyundai/WRC-livery med maximalt downforce & 36 mm GRE-motor.',
  },
  {
    id: 'quattro_s1',
    name: 'Audi Sport quattro S1 E2',
    classLabel: 'Group B Legend',
    bodyStyle: 'groupb_s1',
    price: 185000,
    mass: 1090,
    aeroCl: 1.24,
    aeroCd: 0.46,
    brakeMult: 1.12,
    suspMult: 1.14,
    finalDrive: 4.22,
    defaultEngine: 'eng_audi_i5',
    livery: { primary: 0xf8fafc, secondary: 0xfacc15, accent: 0xdc2626 },
    desc: '1985 års ikoniska Group B-monster! 1090 kg, enorm snöplogsfront & bakvinge samt vrålande 2.1L rak 5-cylindrig turbo (~530+ hk)!',
  },
];

// Real Heywood thermodynamic engine swaps!
export const ENGINES = [
  {
    id: 'eng_r5_14',
    name: '1.4L Clubman Rally5 (21mm)',
    price: 0,
    spec: { bore: 0.075, stroke: 0.078, rc: 10.6, restrictorDiameter: 0.021, boostScale: 0.14, redlineRpm: 6800, revLimitRpm: 7100 },
    desc: '1378 cc, r_c 10.6, lugn lågtrycks-instegsmotor (~108 hk). Full kontroll & mjuk acceleration!',
  },
  {
    id: 'eng_r3_15',
    name: '1.5L Rally3 Turbo (31mm)',
    price: 16000,
    spec: { bore: 0.0805, stroke: 0.0736, rc: 11.2, restrictorDiameter: 0.031, boostScale: 0.88, redlineRpm: 7400, revLimitRpm: 7700 },
    desc: '1498 cc, r_c 11.2, 31 mm restriktor (~270 hk). Stabil och pigg mellanklass.',
  },
  {
    id: 'eng_r2_16',
    name: '1.6L Rally2 GRE (32mm)',
    price: 32000,
    spec: { bore: 0.083, stroke: 0.0738, rc: 11.8, restrictorDiameter: 0.032, boostScale: 0.94, redlineRpm: 7700, revLimitRpm: 8000 },
    desc: '1597 cc, r_c 11.8, 32 mm FIA-restriktor (~295 hk). Riktig Rally2-karaktär.',
  },
  {
    id: 'eng_wrc_16',
    name: '1.6L WRC GRE Factory (36mm)',
    price: 56000,
    spec: { bore: 0.083, stroke: 0.0738, rc: 12.5, restrictorDiameter: 0.036, boostScale: 1.00, redlineRpm: 7800, revLimitRpm: 8200 },
    desc: 'Äkta 1.6L WRC GRE: 1597 cc, r_c 12.5, 36 mm restriktor (~378 hk / 446 Nm).',
  },
  {
    id: 'eng_grpa_20',
    name: '2.0L Group A Legend (38mm)',
    price: 78000,
    spec: { bore: 0.086, stroke: 0.086, rc: 11.0, restrictorDiameter: 0.038, boostScale: 0.96, turbArea: 6.6e-4, redlineRpm: 7500, revLimitRpm: 7900 },
    desc: '1998 cc långslagig 2.0T med 38 mm restriktor (~420+ hk & brutalt mellanregister!).',
  },
  {
    id: 'eng_open_16',
    name: '1.6L Hillclimb Open (44mm)',
    price: 118000,
    spec: { bore: 0.083, stroke: 0.0738, rc: 12.8, restrictorDiameter: 0.044, boostScale: 1.15, turbArea: 6.8e-4, redlineRpm: 8400, revLimitRpm: 8800 },
    desc: 'Obegränsat monster med 44 mm insug & 8800 rpm (~460+ hk!). Kräver 108 RON mot knack!',
  },
  {
    id: 'eng_audi_i5',
    name: '2.1L Audi S1 E2 5-Cyl Group B',
    price: 138000,
    spec: { cylinders: 5, bore: 0.0795, stroke: 0.0864, rc: 8.6, restrictorDiameter: 0.046, boostScale: 1.25, turbArea: 7.5e-4, redlineRpm: 8000, revLimitRpm: 8400 },
    desc: 'Äkta 2144 cc rak 5-cylindrig 20V Group B-turbo med klassiskt 5-cyl-vrål, massivt laddtryck och ~530+ hk!',
  },
];

// Real Heywood & Chassis Upgrade Parts Shop
export const UPGRADE_PARTS = [
  // Restrictor / Intake
  { id: 'rest_stock', cat: 'restrictor', name: 'Standard Restriktor', price: 0, mod: { restrictorDeltaMm: 0 }, desc: 'Motorns originalrestriktor.' },
  { id: 'rest_36', cat: 'restrictor', name: 'FIA 36 mm WRC Venturi', price: 14000, mod: { minRestrictorMm: 36 }, desc: 'Höjer strypgränsen till 0.229 kg/s (WRC-spec).' },
  { id: 'rest_42', cat: 'restrictor', name: 'Öppen 42 mm Race-Venturi', price: 32000, mod: { minRestrictorMm: 42 }, desc: 'Nästan fri andning (0.31 kg/s) — gigantisk toppeffekt!' },

  // Turbocharger
  { id: 'turbo_stock', cat: 'turbo', name: 'Standard Turbo', price: 0, mod: { turboInertiaMult: 1.0, compEtaBonus: 0 }, desc: 'Original turborotor.' },
  { id: 'turbo_bb', cat: 'turbo', name: 'Kullagrad Twin-Scroll', price: 16000, mod: { turboInertiaMult: 0.65, compEtaBonus: 0.02 }, desc: '-35% rotor-tröghet J_tc → blixtsnabb laddtrycksrespons!' },
  { id: 'turbo_ti', cat: 'turbo', name: 'Titan WRC Billet Turbo', price: 36000, mod: { turboInertiaMult: 0.50, compEtaBonus: 0.04, boostBonus: 0.08 }, desc: 'Halverad turbolagg + högre kompressorverkningsgrad & boost.' },

  // Intercooler
  { id: 'ic_stock', cat: 'intercooler', name: 'Standard Intercooler', price: 0, mod: { icEffBonus: 0 }, desc: 'Original luft-luft-kylare.' },
  { id: 'ic_wrc', cat: 'intercooler', name: 'Stor WRC Front-Mount IC', price: 11000, mod: { icEffBonus: 0.06 }, desc: '+6% kylverkningsgrad → kallare insugsluft & lägre knackrisk.' },
  { id: 'ic_water', cat: 'intercooler', name: 'Vattensprayad Pro IC', price: 24000, mod: { icEffBonus: 0.12 }, desc: '+12% kylning även i långsamma hårnålar (motverkar heat soak).' },

  // Fuel / Octane (Douaud-Eyzat ON)
  { id: 'fuel_98', cat: 'fuel', name: '98 RON Mackbensin', price: 0, mod: { octane: 98 }, desc: 'Lägre knackningsgräns (ON=98) i Douaud–Eyzat.' },
  { id: 'fuel_102', cat: 'fuel', name: '102 RON FIA WRC-Bränsle', price: 8000, mod: { octane: 102 }, desc: 'Officiellt WRC-bränsle (ON=102) — knackfritt vid högt laddtryck.' },
  { id: 'fuel_108', cat: 'fuel', name: '108 RON Bio-Race Fuel', price: 19000, mod: { octane: 108 }, desc: 'Extrem knacktålighet (ON=108) för aggresiv tändning & 42mm!' },

  // Anti-Lag System (ALS)
  { id: 'als_none', cat: 'als', name: 'Ingen ALS', price: 0, mod: { alsUnlocked: false, alsMaxMode: 0 }, desc: 'Standard motorbroms utan avgassmällar.' },
  { id: 'als_stage', cat: 'als', name: 'WRC Stage ALS (Läge 1–2)', price: 12000, mod: { alsUnlocked: true, alsMaxMode: 2 }, desc: 'Håller turbon laddad i kurvor med avgassmällar & flammor!' },
  { id: 'als_pro', cat: 'als', name: 'Pro Bang-Bang ALS (Läge 3)', price: 26000, mod: { alsUnlocked: true, alsMaxMode: 3 }, desc: 'Full WRC-aggressivitet — maximal turborespons (vakta EGT!).' },

  // Tires & Chassis
  { id: 'tires_std', cat: 'tires', name: 'Standard Rallydäck', price: 0, mod: { tireGripMult: 1.0 }, desc: 'Hållbara allround-rallydäck.' },
  { id: 'tires_soft', cat: 'tires', name: 'Mjuka WRC-Tävlingsdäck', price: 15000, mod: { tireGripMult: 1.08 }, desc: '+8% däckfriktion (Pacejka μ) i kurvor & acceleration.' },

  // Weight & Brakes
  { id: 'body_std', cat: 'chassis', name: 'Standard Kaross & Broms', price: 0, mod: { weightDelta: 0, brakeBonus: 0 }, desc: 'Originalvikt & stålbromsar.' },
  { id: 'body_carbon', cat: 'chassis', name: 'Kolfiber + Keramiska Broms', price: 29000, mod: { weightDelta: -65, brakeBonus: 0.16 }, desc: '-65 kg bilvikt & +16% bromskraft — märks i varje kurva!' },
];

export const PART_CATEGORIES = [
  { key: 'restrictor', label: 'Restriktor / Insug' },
  { key: 'turbo', label: 'Turboladdare' },
  { key: 'intercooler', label: 'Intercooler' },
  { key: 'fuel', label: 'Bränsle (Oktan)' },
  { key: 'als', label: 'Anti-Lag (ALS)' },
  { key: 'tires', label: 'Rallydäck' },
  { key: 'chassis', label: 'Vikt & Bromsar' },
];

export const DIVISIONS = [
  {
    id: 'div3',
    rank: 3,
    name: 'Division 3: ROOKIE',
    shortName: 'DIV 3 · ROOKIE',
    badge: 'ROOKIE',
    color: '#22c55e',
    unlockPoints: 0,
    aiPace: 0.74,
    cupStages: ['finland', 'newzealand', 'sweden'],
    cupPrize: 25000,
    unlockReqDesc: 'Öppen från start',
    desc: 'Instegsdivisionen! Kör 3-sträckors rallymästerskap mot klockan & ditt eget spöke för att låsa upp Division 2.',
  },
  {
    id: 'div2',
    rank: 2,
    name: 'Division 2: CLUB',
    shortName: 'DIV 2 · CLUB',
    badge: 'CLUB',
    color: '#00d4ff',
    unlockPoints: 30,
    aiPace: 0.88,
    cupStages: ['kenya', 'montecarlo', 'acropolis'],
    cupPrize: 55000,
    unlockReqDesc: 'Kräver 30 mästerskapspoäng eller pallplats i Div 3',
    desc: 'Världsrally i Rally3/Rally2-tempo: Kenya, Monte-Carlo & Grekland. Uppgradera bilen och slå sträcktiderna!',
  },
  {
    id: 'div1',
    rank: 1,
    name: 'Division 1: PRO WRC',
    shortName: 'DIV 1 · PRO',
    badge: 'PRO WRC',
    color: '#ff5a1f',
    unlockPoints: 75,
    aiPace: 1.02,
    cupStages: ['japan', 'argentina', 'finland'],
    cupPrize: 120000,
    unlockReqDesc: 'Kräver 75 mästerskapspoäng eller pallplats i Div 2',
    desc: 'Elitdivisionen i WRC-tempo! Bemästra Mount Fuji Touge, Anderna och Ouninpohja mot klockan & ditt PB-spöke.',
  },
];

export const AI_DRIVERS = [
  { id: 'ai_solberg', name: 'O. Solberg', team: 'Nordic Rally Team', number: 11, primaryColor: '#ef4444', accentColor: '#f8fafc', skill: 1.06 },
  { id: 'ai_rovanpera', name: 'K. Mäkinen', team: 'Suomi Gazoo Works', number: 69, primaryColor: '#f8fafc', accentColor: '#dc2626', skill: 1.03 },
  { id: 'ai_neuville', name: 'T. Neuville', team: 'Alpen Motorsport', number: 7, primaryColor: '#38bdf8', accentColor: '#f97316', skill: 1.00 },
  { id: 'ai_tanak', name: 'O. Tänak', team: 'Baltic Works WRT', number: 8, primaryColor: '#2563eb', accentColor: '#facc15', skill: 0.98 },
  { id: 'ai_evans', name: 'E. Evans', team: 'Cambrian Rally', number: 33, primaryColor: '#22c55e', accentColor: '#111827', skill: 0.95 },
  { id: 'ai_katsuta', name: 'T. Katsuta', team: 'Fuji Rally Academy', number: 18, primaryColor: '#a855f7', accentColor: '#fde047', skill: 0.92 },
  { id: 'ai_lindholm', name: 'E. Lindholm', team: 'Värmland Racing', number: 24, primaryColor: '#eab308', accentColor: '#1e293b', skill: 0.90 },
];

export const CUP_POINTS = [25, 18, 15, 12, 10, 8, 6, 4];

export const SIMPLE_UPGRADES = [
  {
    key: 'topSpeed',
    label: 'Toppfart & Laddtryck',
    shortLabel: 'TOPPFART',
    desc: 'Ökar restriktorflöde (+1.2 mm/nivå) & laddtryck (+3%/nivå) för högre toppfart.',
    maxLevel: 5,
    prices: [4500, 9000, 16000, 26000, 40000],
  },
  {
    key: 'grip',
    label: 'Däckgrepp & Fäste',
    shortLabel: 'GREPP',
    desc: 'Förstärkt rallygummi (+3.5% Pacejka-grepp per nivå) i kurvor & acceleration.',
    maxLevel: 5,
    prices: [4500, 9000, 16000, 26000, 40000],
  },
  {
    key: 'brakes',
    label: 'Bromskraft & Skivor',
    shortLabel: 'BROMSAR',
    desc: 'Ventilerade skivor & flerkolvsok (+7% bromskraft per nivå) för sena inbromsningar.',
    maxLevel: 5,
    prices: [4500, 9000, 16000, 26000, 40000],
  },
];

export const PROMO_CODES = Object.freeze({
  HEYWOOD: { money: 100000, repeatable: false, label: 'Heywood Ingenjörsbonus (+€ 100 000)' },
  GROUPB: { money: 350000, repeatable: false, label: 'Group B Legendar-budget (+€ 350 000)' },
  TURBO50: { money: 50000, repeatable: true, label: 'Snabb trim-boost (+€ 50 000)' },
  WRCMASTER: { money: 1000000, unlockDivisions: true, repeatable: false, label: 'WRC Master (+€ 1 000 000 & alla divisioner!)' },
  FULLGARAGE: { money: 500000, unlockAll: true, unlockDivisions: true, repeatable: false, label: 'Fullt Garage (alla bilar, motorer, delar + € 500 000!)' },
});

const SAVE_KEY = 'wrc_heywood_career_v4';
const GHOST_STORAGE_PREFIX = 'wrc_ghost_pb_v1_';

/**
 * Compact PB Ghost Replay persistence (per stage in localStorage, zero DOM dependency).
 * First time driving a stage -> loadStageGhost returns null (no ghost car on track!).
 * Only overwrites an existing ghost when the new run is strictly faster (new personal best).
 */
export function loadStageGhost(stageId) {
  try {
    if (typeof localStorage === 'undefined' || !stageId) return null;
    const raw = localStorage.getItem(`${GHOST_STORAGE_PREFIX}${stageId}`);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !Number.isFinite(data.timeSec) || !Array.isArray(data.samples) || data.samples.length < 14) {
      return null;
    }
    return data;
  } catch (_) {
    return null;
  }
}

export function hasStageGhost(stageId) {
  return loadStageGhost(stageId) !== null;
}

export function saveStageGhost(stageId, timeSec, flatSamples, carName = '') {
  if (!stageId || !Number.isFinite(timeSec) || timeSec <= 0 || !Array.isArray(flatSamples) || flatSamples.length < 14) {
    return { saved: false, reason: 'invalid' };
  }
  const existing = loadStageGhost(stageId);
  if (existing && Number.isFinite(existing.timeSec) && timeSec >= existing.timeSec) {
    return { saved: false, reason: 'slower_than_pb', bestTime: existing.timeSec };
  }
  // Quantize samples [t, x, y, z, yaw, pitch, roll] for compact storage (~55-75 KB for a 10-min run)
  const quantized = new Array(flatSamples.length);
  for (let i = 0; i < flatSamples.length; i += 7) {
    quantized[i] = Math.round(flatSamples[i] * 100) / 100;
    quantized[i + 1] = Math.round(flatSamples[i + 1] * 100) / 100;
    quantized[i + 2] = Math.round(flatSamples[i + 2] * 100) / 100;
    quantized[i + 3] = Math.round(flatSamples[i + 3] * 100) / 100;
    quantized[i + 4] = Math.round(flatSamples[i + 4] * 1000) / 1000;
    quantized[i + 5] = Math.round(flatSamples[i + 5] * 1000) / 1000;
    quantized[i + 6] = Math.round(flatSamples[i + 6] * 1000) / 1000;
  }
  const payload = { stageId, timeSec: Number(timeSec.toFixed(3)), carName, stride: 7, samples: quantized };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${GHOST_STORAGE_PREFIX}${stageId}`, JSON.stringify(payload));
    }
    return { saved: true, bestTime: payload.timeSec, ghost: payload };
  } catch (_) {
    return { saved: false, reason: 'quota' };
  }
}

export function clearStageGhost(stageId) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (stageId) localStorage.removeItem(`${GHOST_STORAGE_PREFIX}${stageId}`);
    else {
      for (const st of STAGES) localStorage.removeItem(`${GHOST_STORAGE_PREFIX}${st.id}`);
    }
  } catch (_) { /* ignore */ }
}

export class CareerProfile {
  constructor() {
    this.resetDefaults();
    this.load();
  }

  resetDefaults() {
    this.money = 18000; // Starting budget
    this.ownedCars = ['rally5'];
    this.ownedEngines = ['eng_r5_14']; // Calm ~108 hk Clubman Rally5 starter!
    this.ownedParts = ['rest_stock', 'turbo_stock', 'ic_stock', 'fuel_98', 'fuel_102', 'als_none', 'tires_std', 'body_std'];
    this.equippedCar = 'rally5';
    this.equippedEngine = 'eng_r5_14';
    this.equippedParts = {
      restrictor: 'rest_stock',
      turbo: 'turbo_stock',
      intercooler: 'ic_stock',
      fuel: 'fuel_102',
      als: 'als_none',
      tires: 'tires_std',
      chassis: 'body_std',
    };
    this.selectedStageId = 'finland';
    this.records = {}; // stageId -> { bestTime, medal, bestSplits }
    this.unlockedDivisions = ['div3'];
    this.selectedDivisionId = 'div3';
    this.careerPoints = 0;
    this.cupTrophies = [];
    this.upgrades = { topSpeed: 0, grip: 0, brakes: 0 };
    this.activeCup = null;
    this.redeemedCodes = [];
  }

  save() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        money: this.money,
        ownedCars: this.ownedCars,
        ownedEngines: this.ownedEngines,
        ownedParts: this.ownedParts,
        equippedCar: this.equippedCar,
        equippedEngine: this.equippedEngine,
        equippedParts: this.equippedParts,
        selectedStageId: this.selectedStageId,
        records: this.records,
        unlockedDivisions: this.unlockedDivisions,
        selectedDivisionId: this.selectedDivisionId,
        careerPoints: this.careerPoints,
        cupTrophies: this.cupTrophies,
        upgrades: this.upgrades,
        activeCup: this.activeCup,
        redeemedCodes: this.redeemedCodes,
      }));
    } catch (_) { /* ignore */ }
  }

  load() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (Number.isFinite(d.money)) this.money = d.money;
      if (Array.isArray(d.ownedCars) && d.ownedCars.length) this.ownedCars = d.ownedCars;
      if (Array.isArray(d.ownedEngines) && d.ownedEngines.length) this.ownedEngines = d.ownedEngines;
      if (Array.isArray(d.ownedParts) && d.ownedParts.length) this.ownedParts = d.ownedParts;
      if (d.equippedCar) this.equippedCar = d.equippedCar;
      if (d.equippedEngine) this.equippedEngine = d.equippedEngine;
      if (d.equippedParts) this.equippedParts = { ...this.equippedParts, ...d.equippedParts };
      if (d.selectedStageId) this.selectedStageId = d.selectedStageId;
      if (d.records) this.records = d.records;
      if (Array.isArray(d.unlockedDivisions) && d.unlockedDivisions.length) {
        this.unlockedDivisions = d.unlockedDivisions;
      }
      if (d.selectedDivisionId) this.selectedDivisionId = d.selectedDivisionId;
      if (Number.isFinite(d.careerPoints)) this.careerPoints = d.careerPoints;
      if (Array.isArray(d.cupTrophies)) this.cupTrophies = d.cupTrophies;
      if (d.upgrades && typeof d.upgrades === 'object') {
        this.upgrades = {
          topSpeed: clamp(Number(d.upgrades.topSpeed) || 0, 0, 5),
          grip: clamp(Number(d.upgrades.grip) || 0, 0, 5),
          brakes: clamp(Number(d.upgrades.brakes) || 0, 0, 5),
        };
      }
      if (d.activeCup !== undefined) this.activeCup = d.activeCup;
      if (Array.isArray(d.redeemedCodes)) this.redeemedCodes = d.redeemedCodes;
    } catch (_) { /* ignore */ }
  }

  /**
   * Redeems a bonus / cheat code for extra money, divisions, or full garage unlock.
   */
  redeemCode(rawCode) {
    const code = String(rawCode ?? '').trim().toUpperCase();
    if (!code) return { ok: false, msg: 'Skriv in en kod först!' };
    const entry = PROMO_CODES[code];
    if (!entry) return { ok: false, msg: `Okänd kod: "${code}"` };
    if (!Array.isArray(this.redeemedCodes)) this.redeemedCodes = [];
    if (!entry.repeatable && this.redeemedCodes.includes(code)) {
      return { ok: false, msg: `Koden "${code}" är redan använd! (Tips: TURBO50 kan användas flera gånger)` };
    }
    if (entry.money) this.money += entry.money;
    if (entry.unlockDivisions) {
      for (const d of DIVISIONS) {
        if (!this.unlockedDivisions.includes(d.id)) this.unlockedDivisions.push(d.id);
      }
    }
    if (entry.unlockAll) {
      for (const c of CARS) if (!this.ownedCars.includes(c.id)) this.ownedCars.push(c.id);
      for (const e of ENGINES) if (!this.ownedEngines.includes(e.id)) this.ownedEngines.push(e.id);
      for (const p of UPGRADE_PARTS) if (!this.ownedParts.includes(p.id)) this.ownedParts.push(p.id);
    }
    if (!this.redeemedCodes.includes(code)) this.redeemedCodes.push(code);
    this.save();
    return { ok: true, code, msg: `Kod inlöst: ${entry.label}`, moneyAdded: entry.money ?? 0, unlockedAll: Boolean(entry.unlockAll) };
  }

  getCar() { return CARS.find((c) => c.id === this.equippedCar) ?? CARS[0]; }
  getEngine() { return ENGINES.find((e) => e.id === this.equippedEngine) ?? ENGINES[0]; }
  getStage(id = this.selectedStageId) { return STAGES.find((s) => s.id === id) ?? STAGES[0]; }
  getPart(cat) { return UPGRADE_PARTS.find((p) => p.id === this.equippedParts[cat]) ?? UPGRADE_PARTS.find((p) => p.cat === cat); }

  buyOrEquipCar(carId) {
    const car = CARS.find((c) => c.id === carId);
    if (!car) return { ok: false, msg: 'Okänd bil' };
    if (!this.ownedCars.includes(carId)) {
      if (this.money < car.price) return { ok: false, msg: `Behöver € ${car.price.toLocaleString('sv-SE')}` };
      this.money -= car.price;
      this.ownedCars.push(carId);
      if (!this.ownedEngines.includes(car.defaultEngine)) this.ownedEngines.push(car.defaultEngine);
    }
    this.equippedCar = carId;
    this.save();
    return { ok: true, msg: `Valde ${car.name}` };
  }

  buyOrEquipEngine(engId) {
    const eng = ENGINES.find((e) => e.id === engId);
    if (!eng) return { ok: false, msg: 'Okänd motor' };
    if (!this.ownedEngines.includes(engId)) {
      if (this.money < eng.price) return { ok: false, msg: `Behöver € ${eng.price.toLocaleString('sv-SE')}` };
      this.money -= eng.price;
      this.ownedEngines.push(engId);
    }
    this.equippedEngine = engId;
    this.save();
    return { ok: true, msg: `Monterade ${eng.name}` };
  }

  buyOrEquipPart(partId) {
    const part = UPGRADE_PARTS.find((p) => p.id === partId);
    if (!part) return { ok: false, msg: 'Okänd del' };
    if (!this.ownedParts.includes(partId)) {
      if (this.money < part.price) return { ok: false, msg: `Behöver € ${part.price.toLocaleString('sv-SE')}` };
      this.money -= part.price;
      this.ownedParts.push(partId);
    }
    this.equippedParts[part.cat] = partId;
    this.save();
    return { ok: true, msg: `Installerade ${part.name}` };
  }

  /**
   * Applies equipped Car, Heywood Engine & Upgrade Parts directly to live ECU & Chassis physics!
   */
  applyToSimulation(ecu, chassis) {
    const car = this.getCar();
    const eng = this.getEngine();
    const pRest = this.getPart('restrictor');
    const pTurbo = this.getPart('turbo');
    const pIc = this.getPart('intercooler');
    const pFuel = this.getPart('fuel');
    const pAls = this.getPart('als');
    const pTires = this.getPart('tires');
    const pBody = this.getPart('chassis');

    const baseRestMm = (eng.spec.restrictorDiameter ?? 0.036) * 1000;
    const baseEffRestMm = Math.max(baseRestMm, pRest?.mod.minRestrictorMm ?? baseRestMm);
    const topLvl = clamp(this.upgrades?.topSpeed ?? 0, 0, 5);
    const gripLvl = clamp(this.upgrades?.grip ?? 0, 0, 5);
    const brakeLvl = clamp(this.upgrades?.brakes ?? 0, 0, 5);

    const effRestMm = topLvl > 0 ? baseEffRestMm + 1.2 * topLvl : baseEffRestMm;
    const baseBoostScale = (eng.spec.boostScale ?? 1.0) + (pTurbo?.mod.boostBonus ?? 0);
    const boostScale = topLvl > 0 ? baseBoostScale + 0.03 * topLvl : baseBoostScale;

    ecu.setEngineSpec({
      ...eng.spec,
      restrictorDiameter: effRestMm / 1000,
      turboInertia: 2.2e-5 * (pTurbo?.mod.turboInertiaMult ?? 1.0),
      compMaxEta: 0.76 + (pTurbo?.mod.compEtaBonus ?? 0),
      boostScale,
      icEffBonus: pIc?.mod.icEffBonus ?? 0,
    });
    ecu.octane = pFuel?.mod.octane ?? 102;

    const alsUnlocked = Boolean(pAls?.mod.alsUnlocked);
    if (!alsUnlocked) {
      ecu.als.enabled = false;
      ecu.als.mode = 1;
    } else {
      ecu.als.mode = clamp(pAls.mod.alsMaxMode ?? 2, 1, 3);
    }

    const baseBrakeMult = car.brakeMult + (pBody?.mod.brakeBonus ?? 0);
    const baseGripMult = pTires?.mod.tireGripMult ?? 1.0;

    chassis.applyVehicleConfig({
      mass: Math.max(1050, car.mass + (pBody?.mod.weightDelta ?? 0)),
      aeroCl: car.aeroCl,
      aeroCd: car.aeroCd,
      brakeMult: brakeLvl > 0 ? baseBrakeMult + 0.07 * brakeLvl : baseBrakeMult,
      suspMult: car.suspMult,
      tireGripMult: gripLvl > 0 ? baseGripMult + 0.035 * gripLvl : baseGripMult,
      finalDrive: car.finalDrive ?? 4.10,
    });

    return { car, eng, effRestMm, alsUnlocked };
  }

  /**
   * Computes peak HP & Torque of current build using real Heywood solver.
   */
  measureBuildPower(ecu) {
    let peakHp = 0, peakTq = 0, peakHpRpm = 6000;
    for (let rpm = 3000; rpm <= 7500; rpm += 500) {
      const r = solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true });
      if (r.powerHp > peakHp) { peakHp = r.powerHp; peakHpRpm = rpm; }
      if (r.torqueNm > peakTq) peakTq = r.torqueNm;
    }
    return { peakHp, peakTq, peakHpRpm };
  }

  awardStageFinish(stageId, timeSec, splits = []) {
    const st = this.getStage(stageId);
    const prev = this.records[stageId] ?? { bestTime: Infinity, medal: 'none', bestSplits: [] };
    let medal = 'none';
    if (timeSec <= st.medals.gold) medal = 'gold';
    else if (timeSec <= st.medals.silver) medal = 'silver';
    else if (timeSec <= st.medals.bronze) medal = 'bronze';

    const rank = { none: 0, bronze: 1, silver: 2, gold: 3 };
    let prize = st.prizes.finish;
    let bonusMsg = 'Målgångsbonus';
    if (rank[medal] > rank[prev.medal]) {
      prize += st.prizes[medal];
      bonusMsg = `NY ${medal.toUpperCase()}-MEDALJ!`;
    } else if (medal !== 'none') {
      prize += Math.round(st.prizes[medal] * 0.25);
      bonusMsg = `${medal.toUpperCase()}-tempo`;
    }

    const isNewBest = timeSec < prev.bestTime;
    if (isNewBest) {
      this.records[stageId] = {
        bestTime: timeSec,
        medal: rank[medal] >= rank[prev.medal] ? medal : prev.medal,
        bestSplits: splits.length ? splits : prev.bestSplits,
      };
    } else if (rank[medal] > rank[prev.medal]) {
      this.records[stageId] = { ...prev, medal };
    }

    this.money += prize;
    this.save();
    return { timeSec, medal, prize, bonusMsg, isNewBest, bestTime: this.records[stageId]?.bestTime ?? timeSec };
  }

  getDivision(id = this.selectedDivisionId) {
    return DIVISIONS.find((d) => d.id === id) ?? DIVISIONS[0];
  }

  isDivisionUnlocked(divId) {
    const div = DIVISIONS.find((d) => d.id === divId);
    if (!div) return false;
    return this.unlockedDivisions.includes(divId) || this.careerPoints >= div.unlockPoints;
  }

  buySimpleUpgrade(key) {
    const track = SIMPLE_UPGRADES.find((u) => u.key === key);
    if (!track) return { ok: false, msg: 'Okänd uppgradering', level: 0 };
    const current = clamp(this.upgrades?.[key] ?? 0, 0, track.maxLevel);
    if (current >= track.maxLevel) {
      return { ok: false, msg: `${track.label} är redan maxad (Nivå ${current})`, level: current };
    }
    const price = track.prices[current];
    if (this.money < price) {
      return { ok: false, msg: `Behöver € ${price.toLocaleString('sv-SE')}`, level: current };
    }
    this.money -= price;
    if (!this.upgrades || typeof this.upgrades !== 'object') {
      this.upgrades = { topSpeed: 0, grip: 0, brakes: 0 };
    }
    const nextLevel = current + 1;
    this.upgrades[key] = nextLevel;
    this.save();
    return { ok: true, msg: `${track.label} uppgraderad till Nivå ${nextLevel}`, level: nextLevel, price };
  }

  getRivalsForDivision(divId = this.selectedDivisionId, stageId = this.selectedStageId) {
    const div = this.getDivision(divId);
    const stage = this.getStage(stageId);
    return AI_DRIVERS.map((driver) => {
      const paceFactor = div.aiPace * driver.skill;
      const targetTimeSec = Number((stage.medals.gold / paceFactor).toFixed(2));
      return {
        id: driver.id,
        name: driver.name,
        team: driver.team,
        number: driver.number,
        primaryColor: driver.primaryColor,
        accentColor: driver.accentColor,
        skill: driver.skill,
        paceFactor,
        targetTimeSec,
      };
    });
  }

  startCup(divId = this.selectedDivisionId) {
    const div = this.getDivision(divId);
    const standings = { player: 0 };
    for (const driver of AI_DRIVERS) {
      standings[driver.id] = 0;
    }
    this.activeCup = {
      divId: div.id,
      roundIdx: 0,
      totalRounds: div.cupStages.length,
      stages: [...div.cupStages],
      standings,
      roundResults: [],
      finished: false,
    };
    this.selectedDivisionId = div.id;
    this.selectedStageId = div.cupStages[0];
    this.save();
    return this.activeCup;
  }

  recordCupRaceResult(stageId, timeSec, playerRank, rivalTimes = []) {
    if (!this.activeCup || this.activeCup.finished) {
      this.startCup(this.selectedDivisionId);
    }
    const cup = this.activeCup;
    const div = this.getDivision(cup.divId);
    const stageRes = this.awardStageFinish(stageId, timeSec);

    const baseRivals = this.getRivalsForDivision(cup.divId, stageId);
    const rivalMap = new Map(
      (Array.isArray(rivalTimes) ? rivalTimes : []).map((r) => [r?.id, r?.timeSec])
    );
    const resolvedRivals = baseRivals.map((r) => {
      const overrideTime = rivalMap.get(r.id);
      return {
        ...r,
        timeSec: Number.isFinite(overrideTime) ? overrideTime : r.targetTimeSec,
      };
    });

    const computedRank = 1 + resolvedRivals.filter((r) => r.timeSec < timeSec).length;
    const raceRank = clamp(Number.isFinite(playerRank) ? Math.round(playerRank) : computedRank, 1, 8);

    const podiumBonuses = [6000, 3500, 1500];
    const podiumBonus = raceRank <= 3 ? podiumBonuses[raceRank - 1] : 0;
    if (podiumBonus > 0) {
      this.money += podiumBonus;
    }

    const pointsEarned = CUP_POINTS[raceRank - 1] ?? 0;
    cup.standings.player = (cup.standings.player ?? 0) + pointsEarned;

    const sortedRivals = [...resolvedRivals].sort((a, b) => a.timeSec - b.timeSec);
    let rRank = 1;
    for (const rival of sortedRivals) {
      if (rRank === raceRank) rRank += 1;
      rival.rank = rRank;
      rival.points = CUP_POINTS[rRank - 1] ?? 0;
      cup.standings[rival.id] = (cup.standings[rival.id] ?? 0) + rival.points;
      rRank += 1;
    }

    cup.roundResults.push({
      round: cup.roundIdx + 1,
      stageId,
      playerTime: timeSec,
      playerRank: raceRank,
      pointsEarned,
      podiumBonus,
    });
    cup.roundIdx += 1;

    const playerRow = {
      id: 'player',
      name: 'DU (Spelare)',
      team: this.getCar().name,
      number: 1,
      color: '#ff5a1f',
      isPlayer: true,
      points: cup.standings.player ?? 0,
      lastRank: raceRank,
    };
    const aiRows = AI_DRIVERS.map((d) => {
      const rr = sortedRivals.find((r) => r.id === d.id);
      return {
        id: d.id,
        name: d.name,
        team: d.team,
        number: d.number,
        color: d.primaryColor,
        isPlayer: false,
        points: cup.standings[d.id] ?? 0,
        lastRank: rr?.rank ?? 8,
      };
    });
    const standingsTable = [playerRow, ...aiRows]
      .sort((a, b) => (b.points - a.points) || (a.lastRank - b.lastRank))
      .map((entry, idx) => ({ ...entry, standing: idx + 1 }));

    let cupFinished = false;
    let cupStanding = standingsTable.find((e) => e.isPlayer)?.standing ?? raceRank;
    let cupPrizeAwarded = 0;
    let unlockedNewDivision = null;
    let nextStageId = null;

    if (cup.roundIdx >= cup.totalRounds) {
      cupFinished = true;
      cup.finished = true;
      this.careerPoints += cup.standings.player ?? 0;

      if (cupStanding <= 3) {
        cupPrizeAwarded = div.cupPrize;
        this.money += cupPrizeAwarded;
        this.cupTrophies.push({
          divId: div.id,
          standing: cupStanding,
          points: cup.standings.player ?? 0,
          date: Date.now(),
        });
      }

      if (div.id === 'div3' && (cupStanding <= 3 || this.careerPoints >= 30) && !this.unlockedDivisions.includes('div2')) {
        this.unlockedDivisions.push('div2');
        unlockedNewDivision = 'div2';
      } else if (div.id === 'div2' && (cupStanding <= 3 || this.careerPoints >= 75) && !this.unlockedDivisions.includes('div1')) {
        this.unlockedDivisions.push('div1');
        unlockedNewDivision = 'div1';
      }

      for (const d of DIVISIONS) {
        if (this.careerPoints >= d.unlockPoints && !this.unlockedDivisions.includes(d.id)) {
          this.unlockedDivisions.push(d.id);
          if (!unlockedNewDivision) unlockedNewDivision = d.id;
        }
      }
    } else {
      nextStageId = cup.stages[cup.roundIdx];
      this.selectedStageId = nextStageId;
    }

    this.save();
    return {
      raceRank,
      pointsEarned,
      podiumBonus,
      cupFinished,
      cupStanding,
      cupPrizeAwarded,
      unlockedNewDivision,
      nextStageId,
      stageRes,
      standingsTable,
    };
  }
}
