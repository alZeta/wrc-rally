/**
 * WRC Engine Control Unit (ECU) & Integrated Engine Facade
 * - Editable 3D maps (RPM x Load/Throttle): Lambda, Ignition Timing, Target Boost
 * - Anti-Lag System (ALS) controller
 * - Active Knock Retard controller (Livengood-Wu feedback)
 * - Steady-state dyno solver & real-time engine step for chassis/audio integration
 */

import { ENGINE, AMBIENT, TURBO, DEFAULT_SPEC, buildEngineSpec, PA_TO_BAR, clamp } from './constants.js';
import { solveCycle } from './heywood.js';
import {
  createTurboState, computeIntakeBreathing, computeExhaustState,
  turbineModel, stepTurboDynamics,
} from './turbo.js';

// --- Bilinear 2D Table Interpolation ---

export function interp2D(rpmBins, loadBins, grid, rpm, load) {
  const rLen = rpmBins.length;
  const lLen = loadBins.length;
  const rClamped = clamp(rpm, rpmBins[0], rpmBins[rLen - 1]);
  const lClamped = clamp(load, loadBins[0], loadBins[lLen - 1]);

  let r0 = 0;
  while (r0 < rLen - 2 && rpmBins[r0 + 1] < rClamped) r0++;
  let l0 = 0;
  while (l0 < lLen - 2 && loadBins[l0 + 1] < lClamped) l0++;

  const r1 = r0 + 1;
  const l1 = l0 + 1;
  const tr = (rClamped - rpmBins[r0]) / Math.max(1e-9, rpmBins[r1] - rpmBins[r0]);
  const tl = (lClamped - loadBins[l0]) / Math.max(1e-9, loadBins[l1] - loadBins[l0]);

  const v00 = grid[l0][r0];
  const v10 = grid[l0][r1];
  const v01 = grid[l1][r0];
  const v11 = grid[l1][r1];

  const v0 = v00 + tr * (v10 - v00);
  const v1 = v01 + tr * (v11 - v01);
  return v0 + tl * (v1 - v0);
}

// --- Default Factory WRC 1.6T 102 RON Calibration Maps ---

export function createDefaultMaps() {
  const rpmBins = [1500, 2500, 3500, 4500, 5500, 6500, 7500, 8200];
  const loadBins = [0.4, 1.0, 1.8, 2.5, 3.2]; // Intake pressure [bar abs]
  const throttleBins = [0.0, 0.25, 0.5, 0.75, 1.0];

  // Target Lambda [rows = loadBins, cols = rpmBins]
  const lambdaGrid = [
    [1.00, 1.00, 1.00, 1.00, 1.00, 1.00, 0.98, 0.96], // 0.4 bar (cruise/decel)
    [0.98, 0.98, 0.98, 0.97, 0.96, 0.95, 0.94, 0.92], // 1.0 bar (N/A)
    [0.94, 0.93, 0.92, 0.91, 0.90, 0.89, 0.88, 0.88], // 1.8 bar
    [0.90, 0.89, 0.88, 0.87, 0.86, 0.86, 0.86, 0.85], // 2.5 bar
    [0.88, 0.87, 0.86, 0.86, 0.85, 0.85, 0.85, 0.85], // 3.2 bar (max boost)
  ];

  // Ignition Advance [deg BTDC] tuned near knock-limited spark advance (KLSA) for 102 RON
  const sparkGrid = [
    [16, 24, 30, 34, 36, 37, 38, 38], // 0.4 bar
    [14, 20, 26, 29, 31, 32, 33, 33], // 1.0 bar
    [10, 14, 18, 21, 24, 27, 28, 29], // 1.8 bar
    [ 7, 10, 13, 16, 20, 24, 26, 27], // 2.5 bar
    [ 5,  8, 10, 13, 17, 22, 24, 25], // 3.2 bar
  ];

  // Target Boost [bar abs] [rows = throttleBins, cols = rpmBins]
  // Calibrated to FIA WRC 1.6T: mid-range boost cap (~2.52-2.68 bar abs -> ~445 Nm / 35 bar BMEP),
  // hitting 36 mm restrictor choke around 5800-6000 rpm, then tapering with choke line to avoid backpressure spike.
  const boostGrid = [
    [0.40, 0.35, 0.32, 0.30, 0.28, 0.28, 0.28, 0.28], // 0% throttle
    [0.80, 0.95, 1.05, 1.15, 1.20, 1.20, 1.15, 1.10], // 25%
    [1.10, 1.45, 1.75, 1.90, 1.95, 1.90, 1.80, 1.70], // 50%
    [1.30, 1.85, 2.20, 2.35, 2.40, 2.35, 2.20, 2.05], // 75%
    [1.45, 2.05, 2.52, 2.60, 2.68, 2.64, 2.40, 2.26], // 100% WOT
  ];

  return {
    rpmBins,
    loadBins,
    throttleBins,
    lambdaGrid,
    sparkGrid,
    boostGrid,
  };
}

// --- ECU Class ---

export class ECU {
  constructor() {
    this.maps = createDefaultMaps();
    this.als = {
      enabled: false,
      mode: 2,          // 1 = Mild, 2 = Stage, 3 = Aggressive
      minRpm: 2600,
      retardDeg: -26,   // deg BTDC (i.e. 26 deg ATDC)
      bypassOpening: 0.22,
      fuelExtraFrac: 0.12,
    };
    this.knockControl = {
      enabled: true,
      retardPerEventDeg: 2.0,
      maxRetardDeg: 10.0,
      decayRateDegPerSec: 1.5,
      currentRetardDeg: 0,
    };
    this.revLimiter = {
      softCutRpm: ENGINE.redlineRpm,
      hardCutRpm: ENGINE.revLimitRpm,
    };
    this.octane = 102;
    this.spec = DEFAULT_SPEC;
  }

  setEngineSpec(overrides = {}) {
    this.spec = buildEngineSpec(overrides);
    this.revLimiter.softCutRpm = this.spec.engine.redlineRpm;
    this.revLimiter.hardCutRpm = this.spec.engine.revLimitRpm;
  }

  resetMaps() {
    this.maps = createDefaultMaps();
    this.knockControl.currentRetardDeg = 0;
  }

  exportCalibration() {
    return JSON.stringify({
      version: 1,
      octane: this.octane,
      maps: this.maps,
      als: { ...this.als },
      knockControl: {
        enabled: this.knockControl.enabled,
        maxRetardDeg: this.knockControl.maxRetardDeg,
      },
    }, null, 2);
  }

  importCalibration(raw) {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data?.maps?.sparkGrid || !data?.maps?.lambdaGrid || !data?.maps?.boostGrid) return false;
    this.maps.sparkGrid = data.maps.sparkGrid.map((r) => [...r]);
    this.maps.lambdaGrid = data.maps.lambdaGrid.map((r) => [...r]);
    this.maps.boostGrid = data.maps.boostGrid.map((r) => [...r]);
    if (Number.isFinite(data.octane)) this.octane = clamp(data.octane, 95, 108);
    if (data.als) Object.assign(this.als, data.als);
    if (data.knockControl) {
      this.knockControl.enabled = Boolean(data.knockControl.enabled);
      if (Number.isFinite(data.knockControl.maxRetardDeg)) {
        this.knockControl.maxRetardDeg = clamp(data.knockControl.maxRetardDeg, 0, 15);
      }
    }
    this.knockControl.currentRetardDeg = 0;
    return true;
  }

  setMapCell(mapName, row, col, value) {
    const grid = this.maps[`${mapName}Grid`];
    if (!grid || !grid[row] || col < 0 || col >= grid[row].length) return;
    grid[row][col] = value;
  }

  evaluate({ rpm, throttle, pIntBar, knockOccurred = false, dt = 0.016, overrides = null }) {
    // Active knock retard feedback
    if (this.knockControl.enabled) {
      if (knockOccurred) {
        this.knockControl.currentRetardDeg = clamp(
          this.knockControl.currentRetardDeg + this.knockControl.retardPerEventDeg,
          0,
          this.knockControl.maxRetardDeg
        );
      } else if (dt > 0) {
        this.knockControl.currentRetardDeg = Math.max(
          0,
          this.knockControl.currentRetardDeg - this.knockControl.decayRateDegPerSec * dt
        );
      }
    } else {
      this.knockControl.currentRetardDeg = 0;
    }

    const alsActive = this.als.enabled && throttle < 0.08 && rpm >= this.als.minRpm;
    const modeScale = this.als.mode === 1 ? 0.72 : (this.als.mode === 3 ? 1.25 : 1.0);
    const alsBypass = alsActive ? clamp(this.als.bypassOpening * modeScale, 0.2, 0.7) : 0;
    const alsFuelExtraFrac = alsActive ? this.als.fuelExtraFrac * modeScale : 0;

    let targetLambda = interp2D(this.maps.rpmBins, this.maps.loadBins, this.maps.lambdaGrid, rpm, pIntBar);
    let sparkAdvanceDeg =
      interp2D(this.maps.rpmBins, this.maps.loadBins, this.maps.sparkGrid, rpm, pIntBar) -
      this.knockControl.currentRetardDeg;
    let targetBoostBar =
      interp2D(this.maps.rpmBins, this.maps.throttleBins, this.maps.boostGrid, rpm, throttle);
    if (this.spec?.boostScale && this.spec.boostScale !== 1.0 && targetBoostBar > 1.0) {
      targetBoostBar = 1.0 + (targetBoostBar - 1.0) * this.spec.boostScale;
    }

    if (alsActive) {
      sparkAdvanceDeg = clamp(this.als.retardDeg * (0.85 + 0.15 * modeScale), -38, -18);
      targetLambda = Math.min(targetLambda, 0.84);
    }

    // Rev limiter & deceleration fuel cut (disabled during ALS)
    const revCut = rpm >= this.revLimiter.hardCutRpm;
    const decelFuelCut = !alsActive && throttle < 0.01 && rpm > ENGINE.idleRpm + 500;
    let fuelCut = revCut || decelFuelCut;

    // Optional test/dyno overrides (e.g. MBT spark sweep, lambda sweep)
    if (overrides) {
      if (overrides.lambda != null) targetLambda = overrides.lambda;
      if (overrides.sparkAdvanceDeg != null) sparkAdvanceDeg = overrides.sparkAdvanceDeg;
      if (overrides.targetBoostBar != null) targetBoostBar = overrides.targetBoostBar;
      if (overrides.fuelCut != null) fuelCut = overrides.fuelCut;
    }

    return {
      targetLambda,
      sparkAdvanceDeg,
      targetBoostBar,
      alsActive,
      alsBypass,
      alsFuelExtraFrac,
      fuelCut,
      revCut,
      knockRetardDeg: this.knockControl.currentRetardDeg,
    };
  }
}

// --- Steady-State Dyno Solver (guaranteed-convergent 1D bisection on turbo balance) ---

export function solveSteadyState(rpm, throttle, ecu = new ECU(), options = {}) {
  const env = options.env ?? AMBIENT;
  const spec = options.spec ?? ecu.spec ?? DEFAULT_SPEC;
  const tb = spec.turbo;
  const stepDeg = options.stepDeg ?? 1.0;
  const recordTrace = Boolean(options.recordTrace);
  const overrides = options.overrides ?? null;

  const savedRetard = ecu.knockControl.currentRetardDeg;
  const savedKnockEnabled = ecu.knockControl.enabled;
  if (options.disableKnockControl) {
    ecu.knockControl.enabled = false;
    ecu.knockControl.currentRetardDeg = 0;
  }

  // Evaluates full engine + turbo operating point for a given (omegaTc, wastegate)
  function evalPoint(omegaTc, wastegate, cycStepDeg = 3.0, recTrace = false) {
    let pInt = Math.max(0.35e5, env.p0 * (0.5 + 2.2 * (omegaTc / tb.maxOmega)));
    let pExh = Math.max(env.p0 * 1.05, pInt * 0.9);
    let T03 = 950;
    let intake = null;
    let ecuOut = null;
    let cycle = null;
    let turb = null;
    const icEff = clamp(tb.icEffectiveness + (spec.icEffBonus ?? 0), 0.5, 0.92);

    // 4 fast fixed-point passes to match intake breathing, cycle EGT, and exhaust backpressure
    for (let k = 0; k < 4; k++) {
      ecuOut = ecu.evaluate({
        rpm,
        throttle,
        pIntBar: pInt * PA_TO_BAR,
        knockOccurred: false,
        dt: 0,
        overrides,
      });
      intake = computeIntakeBreathing(rpm, throttle, ecuOut.alsBypass, omegaTc, pInt, pExh, env, icEff, spec);
      pInt = intake.pInt;

      const isLast = k === 3;
      cycle = solveCycle({
        rpm,
        pInt: intake.pInt,
        TInt: intake.TInt,
        pExh,
        mDotAir: intake.mDotAir,
        lambda: ecuOut.targetLambda,
        sparkAdvanceDeg: ecuOut.sparkAdvanceDeg,
        fuelCut: ecuOut.fuelCut,
        octane: ecu.octane,
        spec,
        TResK: T03,
        stepDeg: isLast ? cycStepDeg : 4.0,
        recordTrace: isLast && recTrace,
      });

      const exh = computeExhaustState(cycle, ecuOut.alsActive, ecuOut.alsFuelExtraFrac);
      T03 = exh.T03;
      const p04 = env.p0 + 1.8e5 * exh.mDotExh * exh.mDotExh;
      turb = turbineModel(omegaTc, exh.mDotExh, T03, p04, wastegate, 0, tb);
      pExh = turb.p03;
    }

    const powerBalance = tb.etaMech * turb.workW - intake.compWorkW;
    return { intake, ecuOut, cycle, turb, T03, pExh, powerBalance, omegaTc, wastegate };
  }

  // Step 1: Find natural full-boost turbo speed with wastegate CLOSED (wg = 0) via monotone bisection
  let loW = tb.minOmega;
  let hiW = tb.maxOmega;
  for (let i = 0; i < 16; i++) {
    const mid = 0.5 * (loW + hiW);
    const pt = evalPoint(mid, 0.0, 4.0, false);
    if (pt.powerBalance > 0) {
      loW = mid;
    } else {
      hiW = mid;
    }
  }
  let omegaSol = 0.5 * (loW + hiW);
  let wgSol = 0.0;
  const fullBoostPt = evalPoint(omegaSol, 0.0, 3.0, false);

  // Step 2: If uncontrolled boost exceeds ECU target (and ALS is off), open wastegate to match targetBoost
  // Note: Even if wg=0 choked the restrictor, reducing boost to targetPInt may unchoke it cleanly.
  const targetPInt = fullBoostPt.ecuOut.targetBoostBar * 1e5;
  if (!fullBoostPt.ecuOut.alsActive && fullBoostPt.intake.pInt > targetPInt * 1.002) {
    // First find omegaTc that produces targetPInt
    let loO = TURBO.minOmega;
    let hiO = omegaSol;
    for (let i = 0; i < 14; i++) {
      const mid = 0.5 * (loO + hiO);
      const pt = evalPoint(mid, 0.0, 4.0, false);
      if (pt.intake.pInt < targetPInt) {
        loO = mid;
      } else {
        hiO = mid;
      }
    }
    omegaSol = 0.5 * (loO + hiO);

    // Then find wastegate in [0, 1] that balances turbine power = compressor power at omegaSol
    let loWg = 0.0;
    let hiWg = 1.0;
    for (let i = 0; i < 12; i++) {
      const mid = 0.5 * (loWg + hiWg);
      const pt = evalPoint(omegaSol, mid, 4.0, false);
      if (pt.powerBalance > 0) {
        loWg = mid;
      } else {
        hiWg = mid;
      }
    }
    wgSol = 0.5 * (loWg + hiWg);
  }

  // Final high-resolution evaluation at converged (omegaSol, wgSol)
  const sol = evalPoint(omegaSol, wgSol, stepDeg, recordTrace);

  if (options.disableKnockControl) {
    ecu.knockControl.enabled = savedKnockEnabled;
    ecu.knockControl.currentRetardDeg = savedRetard;
  }

  return {
    ...sol.cycle,
    throttle,
    boostBarAbs: sol.intake.pInt * PA_TO_BAR,
    boostBarGauge: (sol.intake.pInt - env.p0) * PA_TO_BAR,
    pIntPa: sol.intake.pInt,
    TIntK: sol.intake.TInt,
    pExhPa: sol.pExh,
    p01Pa: sol.intake.p01,
    p02Pa: sol.intake.p02,
    T02K: sol.intake.T02,
    egtK: sol.T03,
    egtC: sol.T03 - 273.15,
    turboRpm: (sol.omegaTc * 60) / (2 * Math.PI),
    omegaTc: sol.omegaTc,
    wastegate: sol.wastegate,
    choked: sol.intake.choked,
    compPr: sol.intake.compPr,
    etaComp: sol.intake.etaComp,
    etaTurb: sol.turb.etaTurb,
    ecu: sol.ecuOut,
  };
}

// --- MBT Ignition Timing Sweep Helper (for Dyno Lab) ---

export function runMbtSweep(rpm, throttle, ecu = new ECU(), options = {}) {
  const base = solveSteadyState(rpm, throttle, ecu, { stepDeg: 1.0, disableKnockControl: true });
  const points = [];
  let mbtSpark = 15;
  let mbtBmep = -Infinity;

  for (let adv = -6; adv <= 42; adv += 3) {
    const cyc = solveCycle({
      rpm,
      pInt: base.pIntPa,
      TInt: base.TIntK,
      pExh: base.pExhPa,
      mDotAir: base.mDotAir,
      lambda: base.ecu.targetLambda,
      sparkAdvanceDeg: adv,
      octane: ecu.octane,
      spec: ecu.spec,
      TResK: base.egtK,
      stepDeg: 1.0,
    });
    const pt = {
      sparkDeg: adv,
      bmepBar: cyc.bmepBar,
      powerHp: cyc.powerHp,
      egtC: cyc.TExhPortK - 273.15,
      pMaxBar: cyc.pMaxBar,
      knockIndex: cyc.knockIndex,
      knockOccurred: cyc.knockOccurred,
    };
    points.push(pt);
    if (pt.bmepBar > mbtBmep) {
      mbtBmep = pt.bmepBar;
      mbtSpark = adv;
    }
  }
  return { rpm, throttle, currentSparkDeg: base.ecu.sparkAdvanceDeg, mbtSpark, mbtBmep, points };
}

// --- Real-Time Engine Runtime (for Phase 3 Chassis & Audio) ---

export class EngineRuntime {
  constructor(ecu = new ECU(), env = AMBIENT) {
    this.ecu = ecu;
    this.env = env;
    this.turbo = createTurboState(env);
    this.rpm = ENGINE.idleRpm;
    this.throttle = 0;
    this.lastCycle = null;
    this.lastEcu = null;
    this.knockDamage = 0;
  }

  repair() {
    this.knockDamage = 0;
    this.turbo.thermalDamage = 0;
    this.turbo.overheating = false;
    this.turbo.manifoldTempK = 680;
    this.ecu.knockControl.currentRetardDeg = 0;
  }

  step(rpm, throttle, dt, airSpeedMs = 28) {
    const safeDt = clamp(dt, 1e-4, 0.05);
    this.rpm = clamp(rpm, 500, 9500);
    this.throttle = clamp(throttle, 0, 1);

    const ecuOut = this.ecu.evaluate({
      rpm: this.rpm,
      throttle: this.throttle,
      pIntBar: this.turbo.pInt * PA_TO_BAR,
      knockOccurred: this.lastCycle ? this.lastCycle.knockOccurred : false,
      dt: safeDt,
    });

    const cycle = solveCycle({
      rpm: this.rpm,
      pInt: this.turbo.pInt,
      TInt: this.turbo.TInt,
      pExh: this.turbo.pExh,
      mDotAir: this.turbo.mDotAir,
      lambda: ecuOut.targetLambda,
      sparkAdvanceDeg: ecuOut.sparkAdvanceDeg,
      fuelCut: ecuOut.fuelCut,
      octane: this.ecu.octane,
      spec: this.ecu.spec,
      knockDamage: this.knockDamage,
      TResK: this.turbo.T03,
      stepDeg: 2.0,
      recordTrace: false,
    });

    const turboStep = stepTurboDynamics(this.turbo, {
      rpm: this.rpm,
      throttle: this.throttle,
      targetBoostBar: ecuOut.targetBoostBar,
      alsActive: ecuOut.alsActive,
      alsBypass: ecuOut.alsBypass,
      alsFuelExtraFrac: ecuOut.alsFuelExtraFrac,
      cycle,
      airSpeedMs,
      env: this.env,
      spec: this.ecu.spec,
    }, safeDt);

    if (cycle.knockOccurred) {
      this.knockDamage = clamp(this.knockDamage + cycle.knockIntensity * safeDt * 0.05, 0, 1);
    }

    this.lastCycle = cycle;
    this.lastEcu = ecuOut;

    return {
      ...cycle,
      boostBarAbs: this.turbo.pInt * PA_TO_BAR,
      boostBarGauge: (this.turbo.pInt - this.env.p0) * PA_TO_BAR,
      TIntC: this.turbo.TInt - 273.15,
      icEff: this.turbo.icEff,
      egtK: turboStep.T03,
      egtC: turboStep.T03 - 273.15,
      manifoldTempC: this.turbo.manifoldTempK - 273.15,
      turboRpm: (this.turbo.omegaTc * 60) / (2 * Math.PI),
      choked: this.turbo.choked,
      overheating: this.turbo.overheating,
      thermalDamage: this.turbo.thermalDamage,
      knockDamage: this.knockDamage,
      ecu: ecuOut,
    };
  }
}
