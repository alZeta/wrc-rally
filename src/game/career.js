/**
 * WRC Career, Stage Catalog, Buyable Cars, Swappable Heywood Engines & Upgrade Shop
 * Zero DOM dependencies — 100% Node-testable and directly coupled to Heywood & Chassis physics.
 */

import { clamp } from '../engine/constants.js';
import { solveSteadyState } from '../engine/ecu.js';

export const STAGES = [
  {
    id: 'finland',
    name: 'Rally Finland — Ouninpohja Sprint',
    country: '🇫🇮 FINLAND',
    surface: 'gravel',
    surfaceLabel: 'GRUS',
    difficulty: 'Medel',
    roadHalfW: 4.1,
    description: 'Lång, teknisk skogssträcka (~3.9 km) med snabba svepande krön, rytmiska S-kurvor och dubbla hårnålar.',
    medals: { gold: 118, silver: 138, bronze: 165 },
    prizes: { finish: 8000, bronze: 6000, silver: 14000, gold: 28000 },
    biome: {
      skyTop: 0x25548a, skyMid: 0x8eb6d9, skyHor: 0xc8d7e4, fog: 0xa7bfd4,
      treeColor: 0x1e3c28, trunkColor: 0x4a3525, terrainRGB: [0.24, 0.36, 0.19], rockColor: 0x6b7280,
    },
    waypoints: [
      [0, 0, 0], [0, 0.4, 85], [14, 3.0, 175], [56, 8.2, 260], [118, 2.2, 332],
      [172, 4.4, 415], [186, 8.0, 505], [142, 5.2, 595], [88, 6.8, 682], [95, 11.8, 778],
      [154, 5.8, 862], [238, 5.0, 922], [332, 7.2, 958], [412, 10.2, 1015], [442, 12.2, 1092],
      [446, 13.4, 1168], [476, 14.0, 1218], [530, 14.2, 1215], [562, 13.4, 1162], [575, 11.8, 1085],
      [622, 9.6, 1008], [705, 11.4, 962], [754, 13.6, 882], [774, 10.2, 795],
      [836, 8.2, 725], [924, 7.8, 692], [1010, 9.4, 650], [1072, 11.2, 582], [1135, 10.4, 515],
      [1218, 9.8, 495], [1295, 11.5, 532], [1342, 13.2, 602], [1325, 14.2, 654], [1274, 14.4, 658],
      [1246, 13.6, 704], [1282, 12.0, 774], [1364, 14.6, 826], [1454, 9.0, 862], [1542, 6.8, 922],
      [1612, 6.0, 1002], [1668, 4.8, 1090], [1710, 4.0, 1185], [1740, 3.8, 1280],
    ],
  },
  {
    id: 'sweden',
    name: 'Rally Sweden — Värmland Ridge',
    country: '🇸🇪 SVERIGE',
    surface: 'snow',
    surfaceLabel: 'SNÖ & IS',
    difficulty: 'Medel',
    roadHalfW: 4.3,
    description: 'Slingrig vintersträcka (~3.9 km) inspirerad av Rusava-skogen med långa svepare, S-kombinationer och snövallshårnålar.',
    medals: { gold: 124, silver: 146, bronze: 174 },
    prizes: { finish: 9000, bronze: 7000, silver: 16000, gold: 32000 },
    biome: {
      skyTop: 0x3b638c, skyMid: 0xb7cde0, skyHor: 0xe6eff7, fog: 0xd5e3ef,
      treeColor: 0x29443a, trunkColor: 0x4b3a2c, terrainRGB: [0.84, 0.89, 0.94], rockColor: 0x94a3b8,
    },
    waypoints: [
      [0, 0, 0], [0, 0.2, 85], [-20, 1.6, 175], [-74, 3.5, 252], [-146, 4.8, 315],
      [-192, 3.0, 398], [-178, 2.2, 488], [-112, 4.5, 558], [-22, 6.2, 608], [76, 5.0, 646],
      [164, 3.6, 700], [218, 5.2, 778], [212, 7.0, 862], [150, 8.2, 922], [72, 7.4, 968],
      [34, 6.4, 1038], [58, 5.6, 1118], [132, 6.8, 1172], [220, 8.4, 1205], [298, 9.6, 1256],
      [332, 10.6, 1322], [306, 11.4, 1372], [254, 11.8, 1370], [234, 11.0, 1418], [278, 9.8, 1492],
      [358, 8.4, 1546], [434, 7.2, 1612], [468, 6.5, 1698], [442, 8.0, 1786], [372, 9.8, 1852],
      [290, 9.0, 1906], [244, 7.4, 1982], [258, 6.2, 2066], [326, 5.6, 2132], [418, 6.4, 2178],
      [496, 7.6, 2232], [534, 8.6, 2302], [510, 9.2, 2354], [458, 9.0, 2360], [438, 8.0, 2412],
      [482, 6.6, 2490], [562, 5.2, 2555], [652, 4.2, 2608], [745, 3.5, 2652], [840, 3.2, 2690],
    ],
  },
  {
    id: 'montecarlo',
    name: 'Rallye Monte-Carlo — Col de Turini',
    country: '🇲🇨 MONACO',
    surface: 'tarmac',
    surfaceLabel: 'ASFALT',
    difficulty: 'Svår',
    roadHalfW: 3.85,
    description: 'Klassisk bergsasfalt (~3.7 km) i Kroatien/Turini-stil med snabba S-chikaner, 4 serpentinhårnålar och svepande bergskam.',
    medals: { gold: 116, silver: 136, bronze: 162 },
    prizes: { finish: 10000, bronze: 8000, silver: 18000, gold: 36000 },
    biome: {
      skyTop: 0x1e40af, skyMid: 0x60a5fa, skyHor: 0xdbeafe, fog: 0xbcd3ea,
      treeColor: 0x244230, trunkColor: 0x524134, terrainRGB: [0.36, 0.38, 0.35], rockColor: 0x78716c,
    },
    waypoints: [
      [0, 0, 0], [0, 1.2, 82], [18, 3.4, 165], [68, 6.0, 232], [142, 8.8, 278],
      [212, 11.4, 326], [248, 13.8, 388], [228, 15.8, 434], [176, 17.5, 438], [134, 19.2, 476],
      [148, 21.2, 548], [208, 23.4, 608], [292, 25.2, 646], [376, 26.8, 682], [438, 28.6, 738],
      [462, 30.6, 798], [432, 32.4, 842], [380, 34.0, 838], [354, 35.6, 882], [384, 37.4, 954],
      [458, 39.2, 1004], [546, 40.6, 1036], [626, 42.0, 1082], [678, 43.6, 1152], [672, 45.2, 1216],
      [624, 46.8, 1244], [580, 48.2, 1284], [596, 49.6, 1354], [662, 51.0, 1412], [748, 52.0, 1446],
      [836, 51.5, 1488], [906, 50.0, 1554], [932, 48.2, 1624], [898, 46.8, 1672], [848, 45.8, 1676],
      [826, 44.6, 1724], [866, 42.8, 1796], [946, 40.8, 1848], [1034, 39.0, 1882], [1124, 37.5, 1924],
      [1202, 36.2, 1986], [1262, 35.2, 2066], [1306, 34.5, 2154],
    ],
  },
  {
    id: 'acropolis',
    name: 'Acropolis Rally — Lamia Mountain',
    country: '🇬🇷 GREKLAND',
    surface: 'gravel',
    surfaceLabel: 'BERG-GRUS',
    difficulty: 'Expert',
    roadHalfW: 3.95,
    description: 'Krävande bergssträcka (~3.8 km) med skarpa serpentiner, tekniska S-sektioner och svepande gruskammar.',
    medals: { gold: 122, silver: 144, bronze: 172 },
    prizes: { finish: 11000, bronze: 9000, silver: 20000, gold: 40000 },
    biome: {
      skyTop: 0x1d4ed8, skyMid: 0x7dd3fc, skyHor: 0xfef3c7, fog: 0xe6d7be,
      treeColor: 0x3b4d2b, trunkColor: 0x5c4033, terrainRGB: [0.58, 0.45, 0.30], rockColor: 0xa89276,
    },
    waypoints: [
      [0, 0, 0], [0, 1.5, 80], [26, 4.6, 160], [82, 8.2, 224], [156, 12.0, 268],
      [226, 15.8, 316], [262, 19.2, 378], [242, 22.0, 426], [190, 24.4, 430], [160, 26.8, 474],
      [194, 29.5, 548], [266, 32.4, 602], [354, 35.0, 636], [434, 37.6, 684], [486, 40.4, 756],
      [482, 43.0, 822], [434, 45.2, 852], [392, 47.2, 896], [412, 49.4, 968], [486, 51.4, 1024],
      [574, 53.0, 1058], [658, 54.4, 1108], [724, 56.0, 1178], [748, 57.6, 1244], [716, 59.0, 1288],
      [666, 59.8, 1290], [642, 60.4, 1338], [680, 60.8, 1410], [758, 60.0, 1468], [848, 58.6, 1502],
      [932, 56.8, 1552], [998, 54.8, 1622], [1032, 52.8, 1708], [1018, 50.8, 1796], [1062, 49.0, 1876],
      [1144, 47.4, 1932], [1234, 46.0, 1972], [1322, 45.0, 2022], [1396, 44.2, 2092], [1458, 43.6, 2174],
      [1508, 43.2, 2262], [1548, 43.0, 2352],
    ],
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
    cupStages: ['finland', 'sweden', 'montecarlo'],
    cupPrize: 25000,
    unlockReqDesc: 'Öppen från start',
    desc: 'Instegsdivisionen! Kör 3-lopps cup mot Rookie-förare och sluta Topp 3 för att låsa upp Division 2.',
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
    cupStages: ['sweden', 'montecarlo', 'acropolis'],
    cupPrize: 55000,
    unlockReqDesc: 'Kräver 30 mästerskapspoäng eller pallplats i Div 3',
    desc: 'Snabbare motstånd i Rally3/Rally2-tempo. Uppgradera toppfart, grepp & bromsar för att nå Pro!',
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
    cupStages: ['finland', 'montecarlo', 'acropolis'],
    cupPrize: 120000,
    unlockReqDesc: 'Kräver 75 mästerskapspoäng eller pallplats i Div 2',
    desc: 'Elitdivisionen mot fabriksförare i WRC-tempo! Vinn cupen för att bli WRC-mästare.',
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

const SAVE_KEY = 'wrc_heywood_career_v3';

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
    } catch (_) { /* ignore */ }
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
