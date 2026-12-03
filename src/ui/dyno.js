import { createDefaultMaps, solveSteadyState, runMbtSweep } from '../engine/ecu.js';
import { clamp } from '../engine/constants.js';

const C = {
  bg: '#0b0e14', grid: '#1e2736', axis: '#64748b', text: '#cbd5e1',
  orange: '#ff5a1f', cyan: '#00d4ff', green: '#22c55e', amber: '#facc15', red: '#ef4444', purple: '#a855f7',
};
const THERMO_SERIES = [
  { key: 'boost', lbl: 'BOOST', color: C.cyan, min: -0.6, max: 2.2, get: (d) => d.boostBarGauge, fmt: (v) => `${v.toFixed(2)}b` },
  { key: 'egt', lbl: 'EGT', color: C.orange, min: 300, max: 1150, get: (d) => d.egtC, fmt: (v) => `${Math.round(v)}°C` },
  { key: 'bsfc', lbl: 'BSFC', color: C.amber, min: 180, max: 520, get: (d) => d.bsfc > 0 ? clamp(d.bsfc, 180, 520) : NaN, fmt: (v) => Number.isFinite(v) ? `${Math.round(v)}` : '—' },
  { key: 'etaV', lbl: 'η_v', color: C.green, min: 60, max: 115, get: (d) => d.etaVol * 100, fmt: (v) => `${v.toFixed(0)}%` },
  { key: 'etaM', lbl: 'η_m', color: C.purple, min: 40, max: 100, get: (d) => d.etaMech * 100, fmt: (v) => `${v.toFixed(0)}%` },
];
const MAP_CFG = {
  spark: { step: 1, min: -40, max: 50, dec: 0, rowKey: 'loadBins', unit: 'bar' },
  lambda: { step: 0.01, min: 0.65, max: 1.5, dec: 2, rowKey: 'loadBins', unit: 'bar' },
  boost: { step: 0.05, min: 0.25, max: 3.5, dec: 2, rowKey: 'throttleBins', unit: '%' },
};
const STORAGE_KEY = 'wrc_ecu_cal_v1';

export const EXPERT_PRESETS = [
  {
    id: 'safe_rally',
    icon: '🛡️',
    label: 'Säker Rally (Knackfri)',
    shortDesc: 'KLSA-tändning (KI ≤ 0.85), trygg WOT-λ (0.84–0.86), stabilt ladd & ALS Läge 1.',
    kiTarget: 0.85,
    boostMult: 0.98,
    midRangeBoostMult: 1.00,
    highRpmChokeTaper: 0.92,
    partLoadBoostMult: 1.00,
    wotLambda: [0.86, 0.86, 0.85, 0.85, 0.84, 0.84, 0.84, 0.84],
    midLambda: [0.92, 0.91, 0.90, 0.89, 0.88, 0.87, 0.87, 0.87],
    naLambda: [0.98, 0.98, 0.97, 0.96, 0.95, 0.95, 0.94, 0.93],
    cruiseLambda: [1.00, 1.00, 1.00, 1.00, 1.00, 0.99, 0.98, 0.97],
    als: { enabled: true, mode: 1, retardDeg: -24, bypassOpening: 0.20, fuelExtraFrac: 0.10 },
  },
  {
    id: 'max_power',
    icon: '⚡',
    label: 'Max Effekt (Kval)',
    shortDesc: 'MBT-tändning upp till KI ≤ 0.94, effekt-λ (0.87–0.88), +6% ladd & ALS Läge 2.',
    kiTarget: 0.94,
    boostMult: 1.06,
    midRangeBoostMult: 1.06,
    highRpmChokeTaper: 0.93,
    partLoadBoostMult: 1.04,
    wotLambda: [0.88, 0.88, 0.88, 0.87, 0.87, 0.87, 0.87, 0.87],
    midLambda: [0.92, 0.91, 0.90, 0.89, 0.89, 0.88, 0.88, 0.88],
    naLambda: [0.98, 0.97, 0.97, 0.96, 0.95, 0.94, 0.93, 0.92],
    cruiseLambda: [1.00, 1.00, 1.00, 1.00, 1.00, 0.99, 0.98, 0.96],
    als: { enabled: true, mode: 2, retardDeg: -26, bypassOpening: 0.22, fuelExtraFrac: 0.12 },
  },
  {
    id: 'hairpin_response',
    icon: '🏔️',
    label: 'Hårnål & Respons',
    shortDesc: 'Maxat mellanregister (2500–5000 rpm), kylande λ 0.82 & ALS Läge 2 för blixtspool.',
    kiTarget: 0.88,
    boostMult: 1.00,
    midRangeBoostMult: 1.12,
    highRpmChokeTaper: 0.92,
    partLoadBoostMult: 1.10,
    wotLambda: [0.84, 0.82, 0.82, 0.82, 0.82, 0.82, 0.82, 0.82],
    midLambda: [0.89, 0.87, 0.86, 0.85, 0.85, 0.84, 0.84, 0.84],
    naLambda: [0.97, 0.96, 0.95, 0.94, 0.94, 0.93, 0.93, 0.92],
    cruiseLambda: [1.00, 1.00, 0.99, 0.99, 0.99, 0.98, 0.98, 0.96],
    als: { enabled: true, mode: 2, retardDeg: -28, bypassOpening: 0.25, fuelExtraFrac: 0.14 },
  },
  {
    id: 'marathon',
    icon: '⛽',
    label: 'Maraton 10-min',
    shortDesc: 'Låg EGT (< 930°C mål), snäll marginal (KI ≤ 0.78), snål dellast (λ 1.00–1.02) & kylande WOT (0.83).',
    kiTarget: 0.78,
    boostMult: 0.84,
    midRangeBoostMult: 0.86,
    highRpmChokeTaper: 0.72,
    partLoadBoostMult: 0.88,
    wotLambda: [0.85, 0.84, 0.83, 0.83, 0.83, 0.83, 0.83, 0.83],
    midLambda: [0.91, 0.90, 0.89, 0.88, 0.87, 0.86, 0.86, 0.86],
    naLambda: [1.01, 1.01, 1.01, 1.00, 1.00, 1.00, 0.99, 0.98],
    cruiseLambda: [1.02, 1.02, 1.02, 1.02, 1.01, 1.01, 1.00, 1.00],
    als: { enabled: false, mode: 1, retardDeg: -22, bypassOpening: 0.18, fuelExtraFrac: 0.08 },
  },
];

function _sampleRow(arr, idx, len) {
  if (!arr.length) return 1.0;
  const mapped = Math.round((idx / Math.max(1, len - 1)) * (arr.length - 1));
  return arr[clamp(mapped, 0, arr.length - 1)];
}

/**
 * Pure Heywood physics diagnostics on a steady-state dyno sweep + ECU state.
 * Works both in browser (DynoUI) and in Node tests.
 */
export function analyzeSweepData(sweep, ecu, throttle = 1.0) {
  if (!sweep || !sweep.length) return null;
  const activePts = sweep.filter((d) => !d.ecu?.fuelCut && d.powerHp > 0);
  const pts = activePts.length ? activePts : sweep;

  const pkHp = pts.reduce((a, b) => (b.powerHp > a.powerHp ? b : a), pts[0]);
  const pkTq = pts.reduce((a, b) => (b.torqueNm > a.torqueNm ? b : a), pts[0]);
  const pkBmep = pts.reduce((a, b) => (b.bmepBar > a.bmepBar ? b : a), pts[0]);
  const maxKiPt = pts.reduce((a, b) => (b.knockIndex > a.knockIndex ? b : a), pts[0]);
  const maxEgtPt = pts.reduce((a, b) => (b.egtC > a.egtC ? b : a), pts[0]);
  const bsfcPts = pts.filter((d) => d.bsfc > 0 && d.powerHp > 5);
  const minBsfcPt = bsfcPts.length ? bsfcPts.reduce((a, b) => (b.bsfc < a.bsfc ? b : a), bsfcPts[0]) : null;
  const chokePt = sweep.find((d) => d.choked);

  const cylinders = ecu?.spec?.engine?.cylinders ?? 4;
  const dispCc = Math.round((ecu?.spec?.engine?.VdTot ?? 0.001597) * 1e6);
  const rc = ecu?.spec?.engine?.rc ?? 12.5;
  const restrictorMm = Math.round((ecu?.spec?.restrictor?.diameter ?? 0.036) * 1000);
  const octane = ecu?.octane ?? 102;
  const als = ecu?.als ?? { enabled: false, mode: 2 };

  const maxKI = maxKiPt.knockIndex;
  const maxKiRpm = maxKiPt.rpm;
  const maxEgtC = maxEgtPt.egtC;
  const maxEgtRpm = maxEgtPt.rpm;
  const choked = Boolean(chokePt);
  const chokedRpm = chokePt ? chokePt.rpm : null;
  const minBSFC = minBsfcPt ? minBsfcPt.bsfc : 0;
  const minBsfcRpm = minBsfcPt ? minBsfcPt.rpm : null;

  const insights = [];
  if (throttle < 0.25) {
    insights.push({
      sev: 'info',
      text: `Svepet kördes på ${Math.round(throttle * 100)}% gas (${als.enabled ? `ALS Läge ${als.mode} aktiv` : 'motorbroms'}). Sätt gas till 100% för full WOT-diagnos.`,
    });
  }
  if (maxKI >= 0.98) {
    const octHint = octane < 102 ? ' eller byt till 102/108 RON' : (octane < 108 ? ' eller tanka 108 RON' : '');
    insights.push({
      sev: 'crit',
      text: `Knackning vid ${maxKiRpm} rpm (KI ${maxKI.toFixed(2)}) med ${octane} RON! Sänk tändningen vid ${maxKiRpm} rpm${octHint}, eller kör "Säker Rally".`,
    });
  } else if (maxKI >= 0.90) {
    insights.push({
      sev: 'warn',
      text: `Nära knackgräns vid ${maxKiRpm} rpm (KI ${maxKI.toFixed(2)}). Mager marginal vid värme — sänk tändningen 1–2° eller feta upp λ med 0.02.`,
    });
  } else if (maxKI < 0.72 && throttle >= 0.75) {
    insights.push({
      sev: 'tip',
      text: `Fri effektpotential: Max KI är bara ${maxKI.toFixed(2)} (@ ${maxKiRpm} rpm). Avancera tändningen mot MBT (testa "Max Effekt") för extra hk/Nm!`,
    });
  }

  if (maxEgtC > 1000) {
    insights.push({
      sev: maxEgtC > 1050 ? 'crit' : 'warn',
      text: `Hög avgastemp ${Math.round(maxEgtC)}°C vid ${maxEgtRpm} rpm (skadegräns 1050°C). Feta upp WOT-lambda mot 0.83–0.85 och undvik överdrivet laddtryck över strypgränsen.`,
    });
  }

  if (choked) {
    insights.push({
      sev: 'info',
      text: `${restrictorMm} mm restriktorn stryper luftflödet från ${chokedRpm} rpm (max ${chokePt.mDotAir.toFixed(3)} kg/s). Toppeffekten är luftbegränsad — mellanregistrets vrid (${Math.round(pkTq.torqueNm)} Nm @ ${pkTq.rpm} rpm) avgör sträcktiden!`,
    });
  }

  if (cylinders === 5) {
    insights.push({
      sev: 'tip',
      text: `Rak 5-cyl (${dispCc} cc, r_c ${rc.toFixed(1)}): Låg kompression ger hög knacktålighet mot MBT-tändning — "Hårnål & Respons" eller "Max Effekt" väcker mellanregistret.`,
    });
  } else if (insights.length < 3 && minBsfcPt) {
    insights.push({
      sev: 'ok',
      text: `Bästa BSFC ${Math.round(minBSFC)} g/kWh @ ${minBsfcRpm} rpm (${cylinders}-cyl ${dispCc} cc, ${restrictorMm} mm). ${!als.enabled && throttle >= 0.75 ? 'ALS är AV — slå på Läge 1–2 för snabbare kurvutgång.' : `ALS Läge ${als.mode} aktiv.`}`,
    });
  }

  if (insights.length < 2) {
    insights.push({
      sev: 'ok',
      text: `Balanserad Heywood-kalibrering: ${pkHp.powerHp.toFixed(0)} hk @ ${pkHp.rpm} rpm, ${pkTq.torqueNm.toFixed(0)} Nm, max KI ${maxKI.toFixed(2)} & max EGT ${Math.round(maxEgtC)}°C.`,
    });
  }

  let statusBadge = { cls: 'b-ok', text: 'OPTIMAL' };
  if (maxKI >= 0.98 || maxEgtC > 1050) statusBadge = { cls: 'b-crit', text: maxKI >= 0.98 ? 'KNACKNING!' : 'ÖVERHETTNING' };
  else if (maxKI >= 0.90 || maxEgtC > 1000) statusBadge = { cls: 'b-warn', text: 'GRÄNSVÄRDE' };

  return {
    peakHp: pkHp.powerHp,
    peakHpRpm: pkHp.rpm,
    peakTorqueNm: pkTq.torqueNm,
    peakTorqueRpm: pkTq.rpm,
    peakBmepBar: pkBmep.bmepBar,
    maxKI,
    maxKiRpm,
    maxEgtC,
    maxEgtRpm,
    minBSFC,
    minBsfcRpm,
    choked,
    chokedRpm,
    chokeAirMass: chokePt ? chokePt.mDotAir : null,
    cylinders,
    dispCc,
    rc,
    restrictorMm,
    octane,
    alsEnabled: Boolean(als.enabled),
    alsMode: als.mode ?? 2,
    statusBadge,
    insights: insights.slice(0, 4),
  };
}

function _measureWotSummary(ecu) {
  const pts = [];
  for (let rpm = 1500; rpm <= 8000; rpm += 500) {
    pts.push(solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true }));
  }
  const summary = analyzeSweepData(pts, ecu, 1.0);
  return {
    peakHp: summary.peakHp,
    peakHpRpm: summary.peakHpRpm,
    peakNm: summary.peakTorqueNm,
    peakNmRpm: summary.peakTorqueRpm,
    peakBmep: summary.peakBmepBar,
    maxKI: summary.maxKI,
    maxKiRpm: summary.maxKiRpm,
    maxEgtC: summary.maxEgtC,
    maxEgtRpm: summary.maxEgtRpm,
    minBSFC: summary.minBSFC,
    chokedRpm: summary.chokedRpm,
  };
}

function _pickSparkFromMbt(mbtRes, kiTarget) {
  const cand = mbtRes.points.filter((p) => p.sparkDeg <= mbtRes.mbtSpark);
  const pool = cand.length ? cand : mbtRes.points;
  let safeIdx = -1;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].knockIndex <= kiTarget && !pool[i].knockOccurred) safeIdx = i;
  }
  if (safeIdx < 0) {
    const minKiPt = pool.reduce((a, b) => (b.knockIndex < a.knockIndex ? b : a), pool[0]);
    return clamp(minKiPt.sparkDeg, -6, mbtRes.mbtSpark);
  }
  const pSafe = pool[safeIdx];
  const pNext = pool[safeIdx + 1];
  if (pNext && pNext.knockIndex > pSafe.knockIndex) {
    const frac = clamp((kiTarget - pSafe.knockIndex) / (pNext.knockIndex - pSafe.knockIndex), 0, 1);
    return clamp(Math.floor(pSafe.sparkDeg + frac * (pNext.sparkDeg - pSafe.sparkDeg)), -6, mbtRes.mbtSpark);
  }
  return clamp(pSafe.sparkDeg, -6, mbtRes.mbtSpark);
}

/**
 * Pure physics-backed ECU map optimizer (100% Node-testable, zero DOM dependencies).
 * Optimizes sparkGrid, lambdaGrid, boostGrid, and als using real Heywood runMbtSweep + KLSA search.
 */
export function optimizeEcuMap(ecu, presetId = 'safe_rally') {
  const preset = EXPERT_PRESETS.find((p) => p.id === presetId) ?? EXPERT_PRESETS[0];
  const before = _measureWotSummary(ecu);

  const baseMaps = createDefaultMaps();
  const rpmBins = ecu.maps.rpmBins;
  const loadBins = ecu.maps.loadBins;
  const throttleBins = ecu.maps.throttleBins;
  const rCount = rpmBins.length;
  const hardCutRpm = ecu.revLimiter?.hardCutRpm ?? 8200;

  // 1. Apply preset Lambda calibration across load x RPM
  ecu.maps.lambdaGrid = loadBins.map((loadBar, r) =>
    rpmBins.map((_, c) => {
      if (r === 0) return _sampleRow(preset.cruiseLambda, c, rCount);
      if (r === 1) return _sampleRow(preset.naLambda, c, rCount);
      if (r === 2) return _sampleRow(preset.midLambda, c, rCount);
      const wotLam = _sampleRow(preset.wotLambda, c, rCount);
      if (r === 3) return Number(clamp(wotLam + 0.01, 0.72, 0.90).toFixed(2));
      return wotLam;
    })
  );

  // 2. Apply preset ALS configuration & clear accumulated knock retard
  Object.assign(ecu.als, preset.als);
  ecu.knockControl.currentRetardDeg = 0;

  // 3. Apply preset Boost target curve, then check choked high-RPM restrictor backpressure
  ecu.maps.boostGrid = throttleBins.map((thr, r) =>
    rpmBins.map((rpm, c) => {
      const b0 = baseMaps.boostGrid[clamp(r, 0, baseMaps.boostGrid.length - 1)][
        clamp(Math.round((c / Math.max(1, rCount - 1)) * (baseMaps.rpmBins.length - 1)), 0, baseMaps.rpmBins.length - 1)
      ];
      if (r === 0 || b0 <= 1.0) return b0;
      const rpmGain = rpm >= 2500 && rpm <= 4800
        ? preset.midRangeBoostMult
        : (rpm >= 5000 && rpm < 6000 ? 0.5 * (preset.midRangeBoostMult + preset.boostMult) : preset.boostMult);
      const thrGain = (r === 1 || r === 2) ? preset.partLoadBoostMult : 1.0;
      return Number(clamp(1.0 + (b0 - 1.0) * rpmGain * thrGain, 0.25, 3.5).toFixed(2));
    })
  );

  for (let c = 0; c < rCount; c++) {
    const rpm = rpmBins[c];
    if (rpm < 5500 || rpm >= hardCutRpm) continue;
    const probe = solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true });
    if (!probe.choked) continue;

    const b0Wot = baseMaps.boostGrid[baseMaps.boostGrid.length - 1][
      clamp(Math.round((c / Math.max(1, rCount - 1)) * (baseMaps.rpmBins.length - 1)), 0, baseMaps.rpmBins.length - 1)
    ];
    const b0Hi = baseMaps.boostGrid[baseMaps.boostGrid.length - 2][
      clamp(Math.round((c / Math.max(1, rCount - 1)) * (baseMaps.rpmBins.length - 1)), 0, baseMaps.rpmBins.length - 1)
    ];
    if (preset.id === 'max_power') {
      const prevWot = ecu.maps.boostGrid[4][c];
      const prevHi = ecu.maps.boostGrid[3][c];
      const taperedWot = Number(clamp(1.0 + (b0Wot - 1.0) * preset.highRpmChokeTaper, 0.25, 3.5).toFixed(2));
      const taperedHi = Number(clamp(1.0 + (b0Hi - 1.0) * preset.highRpmChokeTaper, 0.25, 3.5).toFixed(2));
      ecu.maps.boostGrid[4][c] = taperedWot;
      ecu.maps.boostGrid[3][c] = taperedHi;
      const alt = solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true });
      if (alt.powerHp + 0.5 < probe.powerHp) {
        ecu.maps.boostGrid[4][c] = prevWot;
        ecu.maps.boostGrid[3][c] = prevHi;
      }
    } else if (rpm >= 6200) {
      ecu.maps.boostGrid[4][c] = Number(clamp(1.0 + (b0Wot - 1.0) * preset.highRpmChokeTaper, 0.25, 3.5).toFixed(2));
      ecu.maps.boostGrid[3][c] = Number(clamp(1.0 + (b0Hi - 1.0) * preset.highRpmChokeTaper, 0.25, 3.5).toFixed(2));
    }
  }

  // 4. Optimize Spark Advance per RPM column via real Heywood runMbtSweep + KLSA refinement
  const kiLimit = Math.max(0.5, preset.kiTarget - 0.02);
  const sparkCols = Array.from({ length: rCount }, () => new Array(loadBins.length).fill(15));
  for (let c = 0; c < rCount; c++) {
    const rpm = rpmBins[c];
    if (rpm >= hardCutRpm && c > 0) {
      for (let r = 0; r < loadBins.length; r++) sparkCols[c][r] = sparkCols[c - 1][r];
      continue;
    }

    const wotBase = solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true });
    const wotMbt = runMbtSweep(rpm, 1.0, ecu);

    const spkWot = _pickSparkFromMbt(wotMbt, kiLimit);
    const baseLowSpk = baseMaps.sparkGrid[0][
      clamp(Math.round((c / Math.max(1, rCount - 1)) * (baseMaps.rpmBins.length - 1)), 0, baseMaps.rpmBins.length - 1)
    ];
    const spkLow = clamp(Math.max(baseLowSpk, wotMbt.mbtSpark + 6), 14, 38);
    const pLow = loadBins[0];
    const pWot = clamp(wotBase.boostBarAbs, 1.05, loadBins[loadBins.length - 1]);

    for (let r = 0; r < loadBins.length; r++) {
      const loadBar = loadBins[r];
      if (loadBar <= pWot) {
        const t = clamp((loadBar - pLow) / Math.max(0.2, pWot - pLow), 0, 1);
        sparkCols[c][r] = clamp(Math.round(spkLow + (spkWot - spkLow) * Math.pow(t, 0.85)), -6, 42);
      } else {
        sparkCols[c][r] = clamp(Math.round(spkWot - (loadBar - pWot) * 2.5), 4, 42);
      }
      ecu.maps.sparkGrid[r][c] = sparkCols[c][r];
    }

    // Closed-loop steady-state verification at WOT so bilinear load interpolation hits target KI
    for (let iter = 0; iter < 6; iter++) {
      const check = solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true });
      if (check.knockIndex > kiLimit) {
        for (let r = 1; r < loadBins.length; r++) {
          sparkCols[c][r] = clamp(sparkCols[c][r] - 1, -6, 42);
          ecu.maps.sparkGrid[r][c] = sparkCols[c][r];
        }
      } else if (check.knockIndex < kiLimit - 0.07 && check.ecu.sparkAdvanceDeg < wotMbt.mbtSpark - 0.8) {
        const snapshot = sparkCols[c].slice();
        for (let r = 1; r < loadBins.length; r++) {
          sparkCols[c][r] = clamp(sparkCols[c][r] + 1, -6, 42);
          ecu.maps.sparkGrid[r][c] = sparkCols[c][r];
        }
        const nextCheck = solveSteadyState(rpm, 1.0, ecu, { stepDeg: 2.0, disableKnockControl: true });
        if (nextCheck.knockIndex > kiLimit) {
          for (let r = 1; r < loadBins.length; r++) {
            sparkCols[c][r] = snapshot[r];
            ecu.maps.sparkGrid[r][c] = snapshot[r];
          }
          break;
        }
      } else {
        break;
      }
    }
  }

  const after = _measureWotSummary(ecu);
  const cyl = ecu.spec?.engine?.cylinders ?? 4;
  const dispCc = Math.round((ecu.spec?.engine?.VdTot ?? 0.001597) * 1e6);
  const restMm = Math.round((ecu.spec?.restrictor?.diameter ?? 0.036) * 1000);
  const wotRow = ecu.maps.sparkGrid[ecu.maps.sparkGrid.length - 1];
  const minSpk = Math.min(...wotRow);
  const maxSpk = Math.max(...wotRow);

  const reasonByPreset = {
    safe_rally: `KLSA-sökning för ${cyl}-cyl ${dispCc} cc (${restMm} mm, ${ecu.octane} RON) begränsade WOT-tändningen till ${minSpk}–${maxSpk}° BTDC (KI ≤ 0.85) med λ 0.84–0.86 och mild ALS Läge 1.`,
    max_power: `MBT-svep pressade tändningen upp mot knackgränsen (KI ≤ 0.94, ${minSpk}–${maxSpk}° BTDC), optimal effekt-λ 0.87–0.88${after.chokedRpm ? ` och laddtryck anpassat vid ${after.chokedRpm} rpm choke` : ' samt +6% boost'}.`,
    hairpin_response: `Ökat laddtryck i mellanregistret (2500–5000 rpm), svalkande λ 0.82 på höglast och aggressiv ALS Läge 2 ger direkt turbotryck ut ur hårnålar utan knackning.`,
    marathon: `Sänkt toppladdtryck${after.chokedRpm ? ` (avlastad mot strypt ${restMm} mm restriktor)` : ''}, snål dellast-λ (1.00–1.02) och rik WOT-kylning (0.83) sänker max EGT och håller KI ≤ 0.78 för 12 km utan slitage.`,
  };

  return {
    presetId: preset.id,
    label: `${preset.icon} ${preset.label}`,
    before,
    after,
    alsEnabled: Boolean(ecu.als.enabled),
    alsMode: ecu.als.mode,
    sparkWotRange: [minSpk, maxSpk],
    reason: reasonByPreset[preset.id] ?? preset.shortDesc,
  };
}

export class DynoUI {
  constructor(ecu, elements) {
    this.ecu = ecu;
    this.el = elements;
    this.inspectRpm = 6000;
    this.throttle = 1.0;
    this.sparkTrimDeg = 0;
    this.lambdaOverrideActive = false;
    this.lambdaOverrideVal = 0.86;
    this.pvLogScale = false;
    this.mbtMode = false;
    this.mbtData = null;
    this.activeEcuTab = 'spark';
    this.activeSeries = new Set(THERMO_SERIES.map((s) => s.key));
    this.sweep = [];
    this.inspectData = null;
    this._statusTimer = null;
    this.activePresetId = null;
    this.lastPresetResult = null;
    this._expertRoot = null;
    this._lastAnalysis = null;

    this._bindControls();
    this._syncTrimUi();
    this._renderSeriesToggles();
    this._renderEcuTab();
    this.updateHealth(0, 0);
    this.runSweep();
    if (typeof window !== 'undefined') window.addEventListener('resize', () => this.renderCharts());
  }

  _syncTrimUi() {
    const { el } = this;
    if (el.sparkTrimSlider) el.sparkTrimSlider.value = String(this.sparkTrimDeg);
    if (el.sparkTrimValue) {
      el.sparkTrimValue.textContent = `${this.sparkTrimDeg > 0 ? '+' : ''}${this.sparkTrimDeg}°`;
    }
    if (el.lambdaOverrideChk) el.lambdaOverrideChk.checked = this.lambdaOverrideActive;
    if (el.lambdaTrimSlider) el.lambdaTrimSlider.value = this.lambdaOverrideVal.toFixed(2);
    if (el.lambdaTrimValue) {
      el.lambdaTrimValue.textContent = this.lambdaOverrideActive ? `${this.lambdaOverrideVal.toFixed(2)} λ` : 'MAP';
    }
  }

  _withBenchTrim(fn) {
    const hasSpark = this.sparkTrimDeg !== 0;
    const hasLambda = this.lambdaOverrideActive;
    if (!hasSpark && !hasLambda) return fn();
    const origSpark = hasSpark ? this.ecu.maps.sparkGrid.map((r) => [...r]) : null;
    const origLambda = hasLambda ? this.ecu.maps.lambdaGrid.map((r) => [...r]) : null;
    try {
      if (hasSpark) {
        this.ecu.maps.sparkGrid = origSpark.map((row) =>
          row.map((v) => clamp(v + this.sparkTrimDeg, MAP_CFG.spark.min, MAP_CFG.spark.max))
        );
      }
      if (hasLambda) {
        const lam = clamp(this.lambdaOverrideVal, MAP_CFG.lambda.min, MAP_CFG.lambda.max);
        this.ecu.maps.lambdaGrid = origLambda.map((row) => row.map(() => lam));
      }
      return fn();
    } finally {
      if (origSpark) this.ecu.maps.sparkGrid = origSpark;
      if (origLambda) this.ecu.maps.lambdaGrid = origLambda;
    }
  }

  applyBenchTrimToMap() {
    const hasSpark = this.sparkTrimDeg !== 0;
    const hasLambda = this.lambdaOverrideActive;
    if (!hasSpark && !hasLambda) {
      this._flashStatus('Ingen aktiv trim att applicera');
      return;
    }
    if (hasSpark) {
      this.ecu.maps.sparkGrid = this.ecu.maps.sparkGrid.map((row) =>
        row.map((v) => clamp(v + this.sparkTrimDeg, MAP_CFG.spark.min, MAP_CFG.spark.max))
      );
    }
    if (hasLambda) {
      const lam = clamp(this.lambdaOverrideVal, MAP_CFG.lambda.min, MAP_CFG.lambda.max);
      this.ecu.maps.lambdaGrid = this.ecu.maps.lambdaGrid.map((row) => row.map(() => lam));
    }
    this.sparkTrimDeg = 0;
    this.lambdaOverrideActive = false;
    this._syncTrimUi();
    this._renderEcuTab();
    this.runSweep();
    this._flashStatus('Trim applicerat till ECU-map!');
  }

  _flashStatus(msg) {
    if (!this.el.statusMsg) return;
    this.el.statusMsg.textContent = msg;
    clearTimeout(this._statusTimer);
    this._statusTimer = setTimeout(() => { if (this.el.statusMsg) this.el.statusMsg.textContent = ''; }, 2600);
  }

  _applyCalibration(raw, okMsg) {
    try {
      if (!this.ecu.importCalibration(raw)) return this._flashStatus('Ogiltig ECU-map!');
      if (this.el.octaneSelect) this.el.octaneSelect.value = String(this.ecu.octane);
      this.activePresetId = null;
      this.lastPresetResult = null;
      this._renderEcuTab();
      this.runSweep();
      this._flashStatus(okMsg);
    } catch { this._flashStatus('Kunde inte läsa ECU-map!'); }
  }

  _bindControls() {
    const { el } = this;
    el.rpmSlider.oninput = () => { this.inspectRpm = Number(el.rpmSlider.value); el.rpmValue.textContent = `${this.inspectRpm}`; this.updateInspectPoint(); };
    el.throttleSlider.oninput = () => { this.throttle = Number(el.throttleSlider.value) / 100; el.throttleValue.textContent = `${el.throttleSlider.value}%`; };
    el.throttleSlider.onchange = () => this.runSweep();
    if (el.sparkTrimSlider) {
      el.sparkTrimSlider.oninput = () => {
        this.sparkTrimDeg = Number(el.sparkTrimSlider.value);
        this._syncTrimUi();
        this.updateInspectPoint();
      };
      el.sparkTrimSlider.onchange = () => this.runSweep();
    }
    if (el.lambdaOverrideChk) {
      el.lambdaOverrideChk.onchange = () => {
        this.lambdaOverrideActive = Boolean(el.lambdaOverrideChk.checked);
        this._syncTrimUi();
        this.runSweep();
      };
    }
    if (el.lambdaTrimSlider) {
      el.lambdaTrimSlider.oninput = () => {
        this.lambdaOverrideVal = Number(el.lambdaTrimSlider.value);
        this.lambdaOverrideActive = true;
        this._syncTrimUi();
        this.updateInspectPoint();
      };
      el.lambdaTrimSlider.onchange = () => this.runSweep();
    }
    if (el.btnApplyTrim) el.btnApplyTrim.onclick = () => { this.activePresetId = null; this.applyBenchTrimToMap(); };
    el.octaneSelect.onchange = () => {
      this.ecu.octane = Number(el.octaneSelect.value);
      this.activePresetId = null;
      this.runSweep();
    };
    el.btnRunDyno.onclick = () => this.runSweep();
    el.btnResetMap.onclick = () => {
      this.ecu.resetMaps(); this.ecu.als.enabled = false;
      this.throttle = 1.0; this.inspectRpm = 6000;
      this.sparkTrimDeg = 0; this.lambdaOverrideActive = false;
      this.activePresetId = null; this.lastPresetResult = null;
      el.throttleSlider.value = '100'; el.throttleValue.textContent = '100%';
      el.rpmSlider.value = '6000'; el.rpmValue.textContent = '6000';
      this._syncTrimUi();
      this._renderEcuTab(); this.runSweep();
    };
    el.btnAlsTest.onclick = () => {
      this.ecu.als.enabled = true; this.inspectRpm = 5000; this.throttle = 0;
      this.activePresetId = null;
      el.rpmSlider.value = '5000'; el.rpmValue.textContent = '5000';
      el.throttleSlider.value = '0'; el.throttleValue.textContent = '0%';
      if (this.activeEcuTab === 'als') this._renderEcuTab();
      this.runSweep();
    };
    el.btnPvScale.onclick = () => {
      this.pvLogScale = !this.pvLogScale;
      el.btnPvScale.textContent = `Skala: ${this.pvLogScale ? 'Log-Log' : 'Linjär'}`;
      this._drawPVChart();
    };
    el.ecuTabs.forEach((btn) => {
      btn.onclick = () => {
        this.activeEcuTab = btn.dataset.ecuTab;
        el.ecuTabs.forEach((b) => b.classList.toggle('active', b === btn));
        this._renderEcuTab();
      };
    });
    if (el.btnMbtSweep) {
      this._mbtLabel = el.btnMbtSweep.textContent || 'MBT Sweep';
      el.btnMbtSweep.onclick = () => {
        this.mbtMode = !this.mbtMode;
        el.btnMbtSweep.textContent = this.mbtMode ? 'Visa p(θ)' : this._mbtLabel;
        if (this.mbtMode) this.mbtData = this._withBenchTrim(() => runMbtSweep(this.inspectRpm, this.throttle, this.ecu));
        this._drawPThetaChart();
      };
    }
    if (el.btnSaveMap) el.btnSaveMap.onclick = () => { localStorage.setItem(STORAGE_KEY, this.ecu.exportCalibration()); this._flashStatus('Map sparad lokalt!'); };
    if (el.btnLoadMap) el.btnLoadMap.onclick = () => {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return this._flashStatus('Ingen sparad map!');
      this._applyCalibration(raw, 'Map laddad lokalt!');
    };
    if (el.btnExportMap) el.btnExportMap.onclick = () => {
      const url = URL.createObjectURL(new Blob([this.ecu.exportCalibration()], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'wrc-ecu-map.json' }).click();
      URL.revokeObjectURL(url); this._flashStatus('Exporterade wrc-ecu-map.json');
    };
    if (el.btnImportMap && el.fileImportMap) el.btnImportMap.onclick = () => el.fileImportMap.click();
    if (el.fileImportMap) el.fileImportMap.onchange = async (e) => {
      const file = e.target.files?.[0]; el.fileImportMap.value = '';
      if (file) this._applyCalibration(await file.text(), `Importerade ${file.name}`);
    };
    if (el.btnRepair) el.btnRepair.onclick = () => { el.onRepair?.(); this.updateHealth(0, 0); this._flashStatus('Service Park: Motor reparerad!'); };
  }

  updateHealth(thermalDamage = 0, knockDamage = 0) {
    if (!this.el.engineHealthEl) return;
    const pct = Math.round(clamp(1 - Math.min(1, thermalDamage + knockDamage), 0, 1) * 100);
    const cls = pct < 50 ? 'b-crit' : (pct < 80 ? 'b-warn' : 'b-ok');
    this.el.engineHealthEl.className = `badge ${cls}`;
    this.el.engineHealthEl.textContent = `Motor: ${pct}%`;
  }

  _renderSeriesToggles() {
    this.el.seriesToggles.innerHTML = '';
    for (const s of THERMO_SERIES) {
      const btn = document.createElement('button');
      btn.className = `pill-toggle ${this.activeSeries.has(s.key) ? 'on' : ''}`;
      btn.innerHTML = `<span class="dot" style="background:${s.color}"></span>${s.lbl}`;
      btn.onclick = () => {
        if (this.activeSeries.has(s.key)) { if (this.activeSeries.size > 1) this.activeSeries.delete(s.key); }
        else this.activeSeries.add(s.key);
        btn.classList.toggle('on', this.activeSeries.has(s.key));
        this._drawThermoChart();
      };
      this.el.seriesToggles.appendChild(btn);
    }
  }

  runSweep() {
    this.sweep = this._withBenchTrim(() => {
      const pts = [];
      for (let rpm = 1500; rpm <= 8000; rpm += 250) pts.push(solveSteadyState(rpm, this.throttle, this.ecu, { stepDeg: 1.0 }));
      return pts;
    });
    this.updateInspectPoint();
    this._renderExpertPanel();
  }

  analyzeSweep() {
    this._lastAnalysis = analyzeSweepData(this.sweep, this.ecu, this.throttle);
    return this._lastAnalysis;
  }

  applyExpertPreset(presetId) {
    this.sparkTrimDeg = 0;
    this.lambdaOverrideActive = false;
    this._syncTrimUi();
    if (this.throttle < 0.5) {
      this.throttle = 1.0;
      if (this.el.throttleSlider) this.el.throttleSlider.value = '100';
      if (this.el.throttleValue) this.el.throttleValue.textContent = '100%';
    }
    const res = optimizeEcuMap(this.ecu, presetId);
    this.activePresetId = res.presetId;
    this.lastPresetResult = res;
    if (this.el.octaneSelect) this.el.octaneSelect.value = String(this.ecu.octane);
    this._renderEcuTab();
    this.runSweep();
    this._flashStatus(`Trimexpert: ${res.label} applicerad!`);
    return res;
  }

  _ensureExpertStyles() {
    if (typeof document === 'undefined' || document.getElementById('heywood-expert-styles')) return;
    const style = document.createElement('style');
    style.id = 'heywood-expert-styles';
    style.textContent = `
      .heywood-expert-panel { margin-bottom: 12px; border-left: 3px solid var(--cyan, #00d4ff); }
      .expert-hdr-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
      .expert-kpi-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; margin-bottom: 10px; }
      .expert-kpi { background: var(--panel-2, #1a2130); border: 1px solid var(--border, #252f42); border-radius: 5px; padding: 6px 8px; }
      .expert-kpi-l { display: block; font-size: 9.5px; color: var(--muted, #8b9bb4); text-transform: uppercase; letter-spacing: .05em; }
      .expert-kpi-v { font-family: var(--mono, monospace); font-size: 13px; font-weight: 700; color: var(--text, #e2e8f0); }
      .expert-insights { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 7px; margin-bottom: 10px; }
      .expert-insight { font-size: 11.5px; line-height: 1.4; padding: 7px 10px; border-radius: 5px; background: var(--panel-2, #1a2130); border: 1px solid var(--border, #252f42); border-left-width: 3px; color: var(--text, #e2e8f0); }
      .expert-insight.sev-crit { border-left-color: var(--red, #ef4444); background: rgba(239,68,68,.09); }
      .expert-insight.sev-warn { border-left-color: var(--amber, #facc15); background: rgba(250,204,21,.08); }
      .expert-insight.sev-tip { border-left-color: var(--cyan, #00d4ff); background: rgba(0,212,255,.07); }
      .expert-insight.sev-info { border-left-color: var(--orange, #ff5a1f); background: rgba(255,90,31,.07); }
      .expert-insight.sev-ok { border-left-color: var(--green, #22c55e); background: rgba(34,197,94,.07); }
      .expert-presets { display: grid; grid-template-columns: repeat(auto-fit, minmax(195px, 1fr)); gap: 8px; }
      .expert-preset-btn { text-align: left; background: var(--panel-2, #1a2130); color: var(--text, #e2e8f0); border: 1px solid var(--border, #252f42); border-radius: 6px; padding: 8px 10px; cursor: pointer; transition: .15s; display: flex; flex-direction: column; gap: 3px; }
      .expert-preset-btn:hover { border-color: var(--cyan, #00d4ff); transform: translateY(-1px); }
      .expert-preset-btn.active { border-color: var(--orange, #ff5a1f); background: rgba(255,90,31,.13); box-shadow: 0 0 0 1px rgba(255,90,31,.35); }
      .expert-preset-title { font-family: var(--mono, monospace); font-size: 11.5px; font-weight: 800; color: #fff; }
      .expert-preset-sub { font-size: 10.5px; color: var(--muted, #8b9bb4); line-height: 1.3; }
      .expert-diff { margin-top: 10px; padding: 9px 11px; border-radius: 6px; background: rgba(0,212,255,.06); border: 1px solid rgba(0,212,255,.32); display: flex; flex-direction: column; gap: 6px; }
      .expert-diff-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-family: var(--mono, monospace); font-size: 11.5px; }
      .expert-diff-chip { background: var(--panel, #141923); border: 1px solid var(--border, #252f42); border-radius: 4px; padding: 3px 8px; }
      .expert-diff-why { font-size: 11.5px; color: var(--text, #cbd5e1); line-height: 1.4; }
    `;
    document.head.appendChild(style);
  }

  _getExpertContainer() {
    if (this.el.expertPanel) return this.el.expertPanel;
    if (typeof document === 'undefined') return null;
    if (this._expertRoot && this._expertRoot.isConnected) return this._expertRoot;
    let panel = document.getElementById('heywood-expert-panel');
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'heywood-expert-panel';
      panel.className = 'panel heywood-expert-panel';
      const parent = this.el.telemetryGrid?.parentElement;
      const chartsGrid = parent?.querySelector?.('.charts-grid');
      if (parent && chartsGrid) {
        parent.insertBefore(panel, chartsGrid);
      } else if (this.el.ecuTabContent?.parentElement) {
        this.el.ecuTabContent.parentElement.insertBefore(panel, this.el.ecuTabContent);
      } else if (parent) {
        parent.appendChild(panel);
      } else {
        return null;
      }
    }
    this._expertRoot = panel;
    return panel;
  }

  _renderExpertPanel() {
    const container = this._getExpertContainer();
    const a = this.analyzeSweep();
    if (!container || !a) return;
    this._ensureExpertStyles();

    const kiCol = a.maxKI >= 0.98 ? C.red : (a.maxKI >= 0.90 ? C.amber : C.green);
    const egtCol = a.maxEgtC > 1050 ? C.red : (a.maxEgtC > 1000 ? C.amber : C.text);
    const fmtDelta = (d, unit, dec = 1, invertGood = false) => {
      const sign = d > 0 ? '+' : '';
      const good = invertGood ? d < -0.001 : d > 0.001;
      const bad = invertGood ? d > 0.001 : d < -0.001;
      const col = good ? C.green : (bad ? C.amber : C.muted ?? '#8b9bb4');
      return `<span style="color:${col};font-weight:700;">(${sign}${d.toFixed(dec)}${unit})</span>`;
    };

    const diff = this.lastPresetResult;
    const diffHtml = diff ? `
      <div class="expert-diff">
        <div class="expert-diff-row">
          <span class="badge b-info">${diff.label}</span>
          <span class="expert-diff-chip">Effekt: <b>${diff.before.peakHp.toFixed(1)} → ${diff.after.peakHp.toFixed(1)} hk</b> ${fmtDelta(diff.after.peakHp - diff.before.peakHp, ' hk', 1)}</span>
          <span class="expert-diff-chip">Vrid: <b>${diff.before.peakNm.toFixed(1)} → ${diff.after.peakNm.toFixed(1)} Nm</b> ${fmtDelta(diff.after.peakNm - diff.before.peakNm, ' Nm', 1)}</span>
          <span class="expert-diff-chip">Max KI: <b>${diff.before.maxKI.toFixed(2)} → ${diff.after.maxKI.toFixed(2)}</b> ${fmtDelta(diff.after.maxKI - diff.before.maxKI, '', 2, true)}</span>
          <span class="expert-diff-chip">Max EGT: <b>${Math.round(diff.before.maxEgtC)}°C → ${Math.round(diff.after.maxEgtC)}°C</b> ${fmtDelta(diff.after.maxEgtC - diff.before.maxEgtC, '°C', 0, true)}</span>
          <span class="expert-diff-chip">ALS: <b>${diff.alsEnabled ? `Läge ${diff.alsMode}` : 'AV'}</b></span>
        </div>
        <div class="expert-diff-why"><b>Varför:</b> ${diff.reason}</div>
      </div>` : '';

    container.innerHTML = `
      <div class="panel-hdr">
        <span class="panel-title">🧠 Heywood Trimexpert (Ingenjörsassistent)</span>
        <div class="expert-hdr-badges">
          <span class="badge b-info">${a.cylinders}-CYL · ${a.dispCc} cc · r_c ${a.rc.toFixed(1)} · ${a.restrictorMm}mm · ${a.octane} RON</span>
          <span class="badge ${a.statusBadge.cls}">${a.statusBadge.text}</span>
        </div>
      </div>
      <div class="expert-kpi-strip">
        <div class="expert-kpi"><span class="expert-kpi-l">Peak Effekt</span><span class="expert-kpi-v" style="color:${C.orange}">${a.peakHp.toFixed(1)} hk @ ${a.peakHpRpm}</span></div>
        <div class="expert-kpi"><span class="expert-kpi-l">Peak Vrid</span><span class="expert-kpi-v" style="color:${C.cyan}">${a.peakTorqueNm.toFixed(1)} Nm @ ${a.peakTorqueRpm}</span></div>
        <div class="expert-kpi"><span class="expert-kpi-l">Peak BMEP</span><span class="expert-kpi-v" style="color:${C.green}">${a.peakBmepBar.toFixed(1)} bar</span></div>
        <div class="expert-kpi"><span class="expert-kpi-l">Max KI</span><span class="expert-kpi-v" style="color:${kiCol}">${a.maxKI.toFixed(2)} @ ${a.maxKiRpm}</span></div>
        <div class="expert-kpi"><span class="expert-kpi-l">Max EGT</span><span class="expert-kpi-v" style="color:${egtCol}">${Math.round(a.maxEgtC)} °C @ ${a.maxEgtRpm}</span></div>
        <div class="expert-kpi"><span class="expert-kpi-l">Min BSFC</span><span class="expert-kpi-v" style="color:${C.amber}">${a.minBSFC > 0 ? `${Math.round(a.minBSFC)} g/kWh` : '—'}</span></div>
        <div class="expert-kpi"><span class="expert-kpi-l">Restriktor</span><span class="expert-kpi-v" style="color:${a.choked ? C.amber : C.green}">${a.choked ? `CHOKED ≥ ${a.chokedRpm}` : `FRI (${a.restrictorMm}mm)`}</span></div>
      </div>
      <div class="expert-insights">
        ${a.insights.map((ins) => `<div class="expert-insight sev-${ins.sev}">${ins.text}</div>`).join('')}
      </div>
      <div class="expert-presets">
        ${EXPERT_PRESETS.map((p) => `
          <button class="expert-preset-btn ${this.activePresetId === p.id ? 'active' : ''}" data-expert-preset="${p.id}">
            <span class="expert-preset-title">${p.icon} ${p.label}</span>
            <span class="expert-preset-sub">${p.shortDesc}</span>
          </button>
        `).join('')}
      </div>
      ${diffHtml}
    `;

    container.querySelectorAll('[data-expert-preset]').forEach((btn) => {
      btn.onclick = () => this.applyExpertPreset(btn.dataset.expertPreset);
    });
  }

  updateInspectPoint() {
    this._withBenchTrim(() => {
      this.inspectData = solveSteadyState(this.inspectRpm, this.throttle, this.ecu, { stepDeg: 1.0, recordTrace: true });
      if (this.mbtMode) this.mbtData = runMbtSweep(this.inspectRpm, this.throttle, this.ecu);
    });
    this._renderTelemetry();
    this.renderCharts();
  }

  renderCharts() {
    if (!this.sweep.length || !this.inspectData) return;
    this._drawPowerChart(); this._drawThermoChart(); this._drawPThetaChart(); this._drawPVChart();
  }

  _setupCanvas(canvas) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(260, Math.floor(rect.width)), h = Math.max(180, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
    return { ctx, w, h, pad: { l: 46, r: 46, t: 24, b: 26 } };
  }

  _drawGrid(ctx, w, h, pad, xTicks, yTicks, xFmt, yFmt, y2Fmt) {
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.font = '10px ui-monospace, monospace';
    for (let i = 0; i <= yTicks; i++) {
      const f = i / yTicks, y = pad.t + ph * (1 - f);
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      if (yFmt) { ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(yFmt(f), pad.l - 5, y); }
      if (y2Fmt) { ctx.fillStyle = C.axis; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(y2Fmt(f), w - pad.r + 5, y); }
    }
    for (let i = 0; i <= xTicks; i++) {
      const f = i / xTicks, x = pad.l + pw * f;
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
      if (xFmt) { ctx.fillStyle = C.axis; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(xFmt(f), x, h - pad.b + 5); }
    }
    ctx.strokeStyle = '#2d3a50'; ctx.strokeRect(pad.l, pad.t, pw, ph);
    return { pw, ph };
  }

  _drawLine(ctx, pts, xFn, yFn, color, width = 2, dash = []) {
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
    let on = false;
    for (const p of pts) {
      const xv = xFn(p), yv = yFn(p);
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) { on = false; continue; }
      if (!on) { ctx.moveTo(xv, yv); on = true; } else ctx.lineTo(xv, yv);
    }
    ctx.stroke(); ctx.restore();
  }

  _drawPowerChart() {
    const { ctx, w, h, pad } = this._setupCanvas(this.el.chartPower);
    const maxPT = Math.max(350, ...this.sweep.map((d) => Math.max(d.powerHp, d.torqueNm))) * 1.08;
    const maxBmep = Math.max(25, ...this.sweep.map((d) => d.bmepBar)) * 1.1;
    const { pw, ph } = this._drawGrid(ctx, w, h, pad, 6, 5, (f) => `${Math.round(1500 + f * 6500)}`, (f) => `${Math.round(f * maxPT)}`, (f) => `${(f * maxBmep).toFixed(0)}b`);
    const xOf = (rpm) => pad.l + ((rpm - 1500) / 6500) * pw, yPT = (v) => pad.t + ph * (1 - clamp(v / maxPT, 0, 1)), yBm = (v) => pad.t + ph * (1 - clamp(v / maxBmep, 0, 1));

    const chokePt = this.sweep.find((d) => d.choked);
    if (chokePt) {
      const cx = xOf(chokePt.rpm);
      ctx.save(); ctx.strokeStyle = C.amber; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(cx, pad.t); ctx.lineTo(cx, h - pad.b); ctx.stroke();
      ctx.fillStyle = C.amber; ctx.font = 'bold 10px ui-monospace, monospace'; ctx.textAlign = 'left';
      ctx.fillText(`Choke @ ${chokePt.rpm}`, Math.min(cx + 4, w - pad.r - 84), pad.t + 12); ctx.restore();
      this.el.badgeChoke.className = 'badge b-warn'; this.el.badgeChoke.textContent = `CHOKED >= ${chokePt.rpm} RPM`;
    } else {
      this.el.badgeChoke.className = 'badge b-ok'; this.el.badgeChoke.textContent = '36mm SUBSONIC';
    }

    this._drawLine(ctx, this.sweep, (d) => xOf(d.rpm), (d) => yBm(d.bmepBar), C.green, 1.8, [5, 3]);
    this._drawLine(ctx, this.sweep, (d) => xOf(d.rpm), (d) => yPT(d.torqueNm), C.cyan, 2.2);
    this._drawLine(ctx, this.sweep, (d) => xOf(d.rpm), (d) => yPT(d.powerHp), C.orange, 2.4);

    const pkHp = this.sweep.reduce((a, b) => (b.powerHp > a.powerHp ? b : a), this.sweep[0]);
    const pkTq = this.sweep.reduce((a, b) => (b.torqueNm > a.torqueNm ? b : a), this.sweep[0]);
    for (const [pt, col, lbl, dy] of [[pkHp, C.orange, `${pkHp.powerHp.toFixed(0)} hk @ ${pkHp.rpm}`, -10], [pkTq, C.cyan, `${pkTq.torqueNm.toFixed(0)} Nm @ ${pkTq.rpm}`, 12]]) {
      const px = xOf(pt.rpm), py = yPT(pt === pkHp ? pt.powerHp : pt.torqueNm);
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(px, py, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.font = 'bold 10px ui-monospace, monospace'; ctx.textAlign = 'center';
      ctx.fillText(lbl, clamp(px, pad.l + 50, w - pad.r - 50), clamp(py + dy, pad.t + 10, h - pad.b - 8));
    }
    const ix = xOf(this.inspectRpm);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.beginPath(); ctx.moveTo(ix, pad.t); ctx.lineTo(ix, h - pad.b); ctx.stroke();
    ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
    ctx.fillStyle = C.orange; ctx.fillText('■ Effekt (hk)', pad.l + 6, 12);
    ctx.fillStyle = C.cyan; ctx.fillText('■ Vrid (Nm)', pad.l + 96, 12);
    ctx.fillStyle = C.green; ctx.fillText('┈ BMEP (bar)', pad.l + 180, 12);
  }

  _drawThermoChart() {
    const { ctx, w, h, pad } = this._setupCanvas(this.el.chartThermo);
    const active = THERMO_SERIES.filter((s) => this.activeSeries.has(s.key)), single = active.length === 1 ? active[0] : null;
    const { pw, ph } = this._drawGrid(
      ctx, w, h, pad, 6, 5, (f) => `${Math.round(1500 + f * 6500)}`,
      (f) => single ? `${(single.min + f * (single.max - single.min)).toFixed(single.key === 'boost' ? 1 : 0)}` : `${Math.round(f * 100)}%`, null
    );
    const xOf = (rpm) => pad.l + ((rpm - 1500) / 6500) * pw;
    for (const s of active) {
      this._drawLine(ctx, this.sweep, (d) => xOf(d.rpm), (d) => {
        const v = s.get(d); return Number.isFinite(v) ? pad.t + ph * (1 - clamp((v - s.min) / (s.max - s.min), 0, 1)) : NaN;
      }, s.color, 2);
    }
    const ix = xOf(this.inspectRpm);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.beginPath(); ctx.moveTo(ix, pad.t); ctx.lineTo(ix, h - pad.b); ctx.stroke();
    ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
    let lx = pad.l + 4;
    for (const s of active) { const str = `${s.lbl}:${s.fmt(s.get(this.inspectData))}`; ctx.fillStyle = s.color; ctx.fillText(str, lx, 12); lx += ctx.measureText(str).width + 9; }
  }

  _drawPThetaChart() {
    if (this.mbtMode && this.mbtData) return this._drawMbtChart();
    const { ctx, w, h, pad } = this._setupCanvas(this.el.chartPTheta);
    const tr = this.inspectData.trace, pBars = tr.pressurePa.map((p) => p * 1e-5), maxP = Math.max(40, ...pBars) * 1.1;
    const { pw, ph } = this._drawGrid(ctx, w, h, pad, 6, 5, (f) => `${Math.round(-155 + f * 300)}°`, (f) => `${(f * maxP).toFixed(0)}`, (f) => `${(f * 100).toFixed(0)}%`);
    const xOf = (deg) => pad.l + ((deg + 155) / 300) * pw, yP = (bar) => pad.t + ph * (1 - clamp(bar / maxP, 0, 1)), yXb = (xb) => pad.t + ph * (1 - clamp(xb, 0, 1));

    ctx.save(); ctx.strokeStyle = '#475569'; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(xOf(0), pad.t); ctx.lineTo(xOf(0), h - pad.b); ctx.stroke();
    const spkDeg = -this.inspectData.ecu.sparkAdvanceDeg;
    if (spkDeg >= -155 && spkDeg <= 145) {
      const sx = xOf(spkDeg); ctx.strokeStyle = C.amber; ctx.beginPath(); ctx.moveTo(sx, pad.t); ctx.lineTo(sx, h - pad.b); ctx.stroke();
      ctx.fillStyle = C.amber; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'right'; ctx.fillText(`Spk ${spkDeg.toFixed(0)}°`, sx - 3, pad.t + 12);
    }
    ctx.restore();

    const pts = tr.thetaDeg.map((deg, i) => ({ deg, p: pBars[i], xb: tr.xb[i] }));
    this._drawLine(ctx, pts, (d) => xOf(d.deg), (d) => yXb(d.xb), C.cyan, 1.8, [4, 2]);
    this._drawLine(ctx, pts, (d) => xOf(d.deg), (d) => yP(d.p), C.orange, 2.3);
    const pmx = xOf(this.inspectData.pMaxAngleDeg), pmy = yP(this.inspectData.pMaxBar);
    ctx.fillStyle = C.orange; ctx.beginPath(); ctx.arc(pmx, pmy, 4, 0, Math.PI * 2); ctx.fill();
    ctx.font = 'bold 10px ui-monospace, monospace'; ctx.textAlign = 'left';
    ctx.fillText(`pMax ${this.inspectData.pMaxBar.toFixed(1)} bar @ ${this.inspectData.pMaxAngleDeg.toFixed(1)}°`, clamp(pmx + 6, pad.l + 4, w - pad.r - 140), Math.max(pad.t + 14, pmy));

    if (this.inspectData.knockOccurred && this.inspectData.knockAngleDeg != null) {
      const kx = xOf(this.inspectData.knockAngleDeg);
      ctx.strokeStyle = C.red; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(kx, pad.t); ctx.lineTo(kx, h - pad.b); ctx.stroke();
      ctx.fillStyle = C.red; ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(`KNOCK! @ ${this.inspectData.knockAngleDeg.toFixed(1)}°`, clamp(kx + 4, pad.l + 4, w - pad.r - 105), pad.t + 26);
      this.el.badgePTheta.className = 'badge b-crit'; this.el.badgePTheta.textContent = `KNACK KI=${this.inspectData.knockIndex.toFixed(2)}`;
    } else {
      this.el.badgePTheta.className = 'badge b-ok'; this.el.badgePTheta.textContent = `pMax ${this.inspectData.pMaxBar.toFixed(0)} bar · NO KNOCK`;
    }
    ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
    ctx.fillStyle = C.orange; ctx.fillText('■ p(θ) [bar]', pad.l + 6, 12);
    ctx.fillStyle = C.cyan; ctx.fillText('┈ Wiebe x_b', pad.l + 95, 12);
  }

  _drawMbtChart() {
    const { ctx, w, h, pad } = this._setupCanvas(this.el.chartPTheta);
    const { points, mbtSpark, mbtBmep, currentSparkDeg } = this.mbtData;
    const minB = Math.min(0, ...points.map((p) => p.bmepBar)), maxB = Math.max(10, ...points.map((p) => p.bmepBar)) * 1.1;
    const minE = Math.floor(Math.min(...points.map((p) => p.egtC)) / 50) * 50, maxE = Math.max(minE + 100, Math.ceil(Math.max(...points.map((p) => p.egtC)) / 50) * 50);
    const { pw, ph } = this._drawGrid(ctx, w, h, pad, 8, 5, (f) => `${Math.round(-6 + f * 48)}°`, (f) => `${(minB + f * (maxB - minB)).toFixed(1)}`, (f) => `${Math.round(minE + f * (maxE - minE))}`);
    const xOf = (deg) => pad.l + ((clamp(deg, -6, 42) + 6) / 48) * pw;
    const yBm = (b) => pad.t + ph * (1 - clamp((b - minB) / Math.max(1e-6, maxB - minB), 0, 1));
    const yEgt = (e) => pad.t + ph * (1 - clamp((e - minE) / Math.max(1e-6, maxE - minE), 0, 1));

    ctx.save();
    for (const p of points) if (p.knockOccurred) {
      const x0 = xOf(p.sparkDeg - 1.5), x1 = xOf(p.sparkDeg + 1.5);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)'; ctx.fillRect(x0, pad.t, Math.max(1, x1 - x0), ph);
    }
    const firstKnock = points.find((p) => p.knockOccurred);
    if (firstKnock) { ctx.fillStyle = C.red; ctx.font = 'bold 10px ui-monospace, monospace'; ctx.textAlign = 'left'; ctx.fillText('KNOCK ZONE', clamp(xOf(firstKnock.sparkDeg - 1), pad.l + 4, w - pad.r - 74), pad.t + 28); }
    for (const [deg, col, lbl, dy] of [[mbtSpark, C.green, `MBT ${mbtSpark}°`, 12], [currentSparkDeg, C.amber, `Map ${currentSparkDeg.toFixed(1)}°`, 24]]) {
      const mx = xOf(deg), right = mx > w - pad.r - 65;
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(mx, pad.t); ctx.lineTo(mx, h - pad.b); ctx.stroke();
      ctx.fillStyle = col; ctx.font = 'bold 10px ui-monospace, monospace'; ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(lbl, mx + (right ? -4 : 4), pad.t + dy);
    }
    ctx.restore();

    this._drawLine(ctx, points, (p) => xOf(p.sparkDeg), (p) => yEgt(p.egtC), C.cyan, 1.8, [4, 2]);
    this._drawLine(ctx, points, (p) => xOf(p.sparkDeg), (p) => yBm(p.bmepBar), C.orange, 2.3);
    ctx.fillStyle = C.green; ctx.beginPath(); ctx.arc(xOf(mbtSpark), yBm(mbtBmep), 4, 0, Math.PI * 2); ctx.fill();
    this.el.badgePTheta.className = 'badge b-info'; this.el.badgePTheta.textContent = `MBT ${mbtSpark}° (${mbtBmep.toFixed(1)} bar)`;
    ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
    ctx.fillStyle = C.orange; ctx.fillText('■ BMEP [bar]', pad.l + 6, 12);
    ctx.fillStyle = C.cyan; ctx.fillText('┈ EGT [°C]', pad.l + 96, 12);
    ctx.fillStyle = C.red; ctx.fillText('■ KNOCK ZONE', pad.l + 172, 12);
  }

  _drawPVChart() {
    const { ctx, w, h, pad } = this._setupCanvas(this.el.chartPV), tr = this.inspectData.trace;
    const pts = tr.volume.map((v, i) => ({ vCc: v * 1e6, pBar: tr.pressurePa[i] * 1e-5 }));
    const minV = Math.min(...pts.map((d) => d.vCc)) * 0.95, maxV = Math.max(...pts.map((d) => d.vCc)) * 1.03;
    const minP = Math.max(0.2, Math.min(...pts.map((d) => d.pBar)) * 0.85), maxP = Math.max(...pts.map((d) => d.pBar)) * 1.1;
    const lv0 = Math.log10(minV), lv1 = Math.log10(maxV), lp0 = Math.log10(minP), lp1 = Math.log10(maxP);
    const { pw, ph } = this._drawGrid(
      ctx, w, h, pad, 5, 5,
      (f) => this.pvLogScale ? `${Math.pow(10, lv0 + f * (lv1 - lv0)).toFixed(0)}` : `${(minV + f * (maxV - minV)).toFixed(0)}`,
      (f) => this.pvLogScale ? `${Math.pow(10, lp0 + f * (lp1 - lp0)).toFixed(1)}` : `${(minP + f * (maxP - minP)).toFixed(0)}`, null
    );
    const xOf = (v) => pad.l + pw * (this.pvLogScale ? (Math.log10(v) - lv0) / (lv1 - lv0) : (v - minV) / (maxV - minV));
    const yOf = (p) => pad.t + ph * (1 - (this.pvLogScale ? (Math.log10(p) - lp0) / (lp1 - lp0) : (p - minP) / (maxP - minP)));
    this._drawLine(ctx, pts, (d) => xOf(d.vCc), (d) => yOf(d.pBar), C.green, 2.2);
    ctx.font = '10px ui-monospace, monospace'; ctx.fillStyle = C.text; ctx.textAlign = 'left';
    ctx.fillText(`V [cc] (${this.pvLogScale ? 'log10' : 'lin'}) vs p [bar]`, pad.l + 6, 12);
  }

  _renderTelemetry() {
    const d = this.inspectData;
    const kiBadge = d.knockOccurred ? '<span class="badge b-crit">KNACK!</span>' : (d.knockIndex > 0.75 ? '<span class="badge b-warn">GRÄNS</span>' : '<span class="badge b-ok">OK</span>');
    const airBadge = d.choked ? '<span class="badge b-warn">CHOKED</span>' : '<span class="badge b-ok">SUBSONIC</span>';
    const egtColor = d.egtC > 1000 ? C.red : (d.egtC > 920 ? C.amber : C.text);
    const cards = [
      ['Effekt', `${d.powerHp.toFixed(1)} hk`, `${d.powerKw.toFixed(1)} kW @ ${d.rpm}`, C.orange],
      ['Vridmoment', `${d.torqueNm.toFixed(1)} Nm`, `Spk ${d.ecu.sparkAdvanceDeg.toFixed(1)}° · λ ${d.ecu.targetLambda.toFixed(2)}`, C.cyan],
      ['BMEP', `${d.bmepBar.toFixed(2)} bar`, `IMEPn ${(d.imepNet * 1e-5).toFixed(1)} bar`, C.green],
      ['Laddtryck', `${d.boostBarGauge >= 0 ? '+' : ''}${d.boostBarGauge.toFixed(2)} bar g`, `${d.boostBarAbs.toFixed(2)} bar abs · WG ${(d.wastegate * 100).toFixed(0)}%`, C.cyan],
      ['Luftflöde', `${d.mDotAir.toFixed(3)} kg/s`, airBadge, C.text],
      ['BSFC', d.bsfc > 0 ? `${d.bsfc.toFixed(0)} g/kWh` : 'FUEL CUT', `ALS ${d.ecu.alsActive ? 'AKTIV' : 'AV'}`, C.amber],
      ['EGT (T03)', `${Math.round(d.egtC)} °C`, 'Manifold / Turbin', egtColor],
      ['pMax', `${d.pMaxBar.toFixed(1)} bar`, `@ ${d.pMaxAngleDeg.toFixed(1)}° ATDC`, C.text],
      ['Knackindex (KI)', `${d.knockIndex.toFixed(3)}`, kiBadge, d.knockOccurred ? C.red : C.text],
      ['Verkningsgrad', `ηv ${(d.etaVol * 100).toFixed(0)}%`, `ηm ${(d.etaMech * 100).toFixed(0)}% · ηf ${(d.etaFuel * 100).toFixed(1)}%`, C.text],
      ['Turbo RPM', `${Math.round(d.turboRpm).toLocaleString('sv-SE')}`, `PR ${d.compPr.toFixed(2)} · ηc ${(d.etaComp * 100).toFixed(0)}%`, C.text],
    ];
    this.el.telemetryGrid.innerHTML = cards.map(([lbl, val, sub, col]) =>
      `<div class="t-card"><span class="t-lbl">${lbl}</span><span class="t-val" style="color:${col}">${val}</span><span class="t-sub">${sub}</span></div>`).join('');
  }

  _renderEcuTab() {
    const root = this.el.ecuTabContent;
    if (this.activeEcuTab === 'als') {
      const { als, knockControl } = this.ecu;
      root.innerHTML = `<div class="als-grid">
        <div class="als-item"><div class="als-row"><label>ALS (Anti-Lag)</label><input id="als-en" type="checkbox" ${als.enabled ? 'checked' : ''}></div>
          <div class="als-row"><label>ALS Läge</label><select id="als-mode"><option value="1" ${als.mode === 1 ? 'selected' : ''}>1 Mild</option><option value="2" ${als.mode === 2 ? 'selected' : ''}>2 Stage</option><option value="3" ${als.mode === 3 ? 'selected' : ''}>3 Aggressiv</option></select></div></div>
        <div class="als-item"><div class="als-row"><label>ALS Tändning (°BTDC)</label><span id="als-ret-v" class="val-mono">${als.retardDeg}°</span></div>
          <input id="als-ret" type="range" min="-38" max="-18" step="1" value="${als.retardDeg}">
          <div class="als-row"><label>ALS Bypass</label><span id="als-byp-v" class="val-mono">${als.bypassOpening.toFixed(2)}</span></div>
          <input id="als-byp" type="range" min="0.10" max="0.50" step="0.02" value="${als.bypassOpening}"></div>
        <div class="als-item"><div class="als-row"><label>Aktiv Knackreglering</label><input id="kc-en" type="checkbox" ${knockControl.enabled ? 'checked' : ''}></div>
          <div class="als-row"><label>Max Retard</label><span id="kc-max-v" class="val-mono">${knockControl.maxRetardDeg}°</span></div>
          <input id="kc-max" type="range" min="0" max="15" step="1" value="${knockControl.maxRetardDeg}"></div></div>`;
      root.querySelector('#als-en').onchange = (e) => { als.enabled = e.target.checked; this.activePresetId = null; this.runSweep(); };
      root.querySelector('#als-mode').onchange = (e) => { als.mode = Number(e.target.value); this.activePresetId = null; this.runSweep(); };
      root.querySelector('#kc-en').onchange = (e) => { knockControl.enabled = e.target.checked; this.activePresetId = null; this.runSweep(); };
      for (const [id, vid, obj, key, fmt] of [['#als-ret', '#als-ret-v', als, 'retardDeg', (v) => `${v}°`], ['#als-byp', '#als-byp-v', als, 'bypassOpening', (v) => v.toFixed(2)], ['#kc-max', '#kc-max-v', knockControl, 'maxRetardDeg', (v) => `${v}°`]]) {
        const inp = root.querySelector(id), lbl = root.querySelector(vid);
        inp.oninput = (e) => { obj[key] = Number(e.target.value); lbl.textContent = fmt(obj[key]); };
        inp.onchange = () => { this.activePresetId = null; this.runSweep(); };
      }
      return;
    }

    const cfg = MAP_CFG[this.activeEcuTab], grid = this.ecu.maps[`${this.activeEcuTab}Grid`];
    const rows = this.ecu.maps[cfg.rowKey], cols = this.ecu.maps.rpmBins, flat = grid.flat();
    const gMin = Math.min(...flat), gMax = Math.max(...flat);
    const heat = (v) => `hsla(${Math.round(205 - clamp((v - gMin) / Math.max(1e-9, gMax - gMin), 0, 1) * 190)}, 72%, 34%, 0.45)`;

    let html = `<div class="map-wrap"><table class="map-table"><thead><tr><th>Load \\ RPM</th>${cols.map((r) => `<th>${r}</th>`).join('')}</tr></thead><tbody>`;
    grid.forEach((rowVals, r) => {
      html += `<tr><th>${cfg.unit === '%' ? `${Math.round(rows[r] * 100)}%` : `${rows[r].toFixed(1)} bar`}</th>`;
      rowVals.forEach((val, c) => { html += `<td style="background:${heat(val)}"><input type="number" data-r="${r}" data-c="${c}" step="${cfg.step}" min="${cfg.min}" max="${cfg.max}" value="${val.toFixed(cfg.dec)}"></td>`; });
      html += '</tr>';
    });
    root.innerHTML = `${html}</tbody></table></div>`;
    root.querySelectorAll('input').forEach((inp) => {
      inp.onchange = () => {
        const val = clamp(Number(inp.value), cfg.min, cfg.max); inp.value = val.toFixed(cfg.dec);
        this.ecu.setMapCell(this.activeEcuTab, Number(inp.dataset.r), Number(inp.dataset.c), val);
        this.activePresetId = null;
        inp.parentElement.style.background = heat(val); this.runSweep();
      };
    });
  }
}
