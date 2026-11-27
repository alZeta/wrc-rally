/**
 * 36 mm FIA Restrictor (Compressible Choked Flow), Turbocharger & Anti-Lag (ALS)
 * Implements Heywood Ch. 6 & Appendix C compressible nozzle flow,
 * compressor/intercooler/turbine thermodynamics, shaft inertia dynamics,
 * and ALS exhaust manifold afterburning.
 */

import {
  ENGINE, RESTRICTOR, FUEL, GAS, AMBIENT, TURBO, DEFAULT_SPEC,
  PA_TO_BAR, clamp,
} from './constants.js';

export const PI_CRIT = Math.pow(2 / (GAS.gammaAir + 1), GAS.gammaAir / (GAS.gammaAir - 1));
const CHOKED_FACTOR =
  Math.sqrt(GAS.gammaAir) *
  Math.pow(2 / (GAS.gammaAir + 1), (GAS.gammaAir + 1) / (2 * (GAS.gammaAir - 1)));

// --- Restrictor Compressible Flow (Heywood Appendix C) ---

export function restrictorMaxMassFlow(p0 = AMBIENT.p0, T0 = AMBIENT.T0, rest = RESTRICTOR) {
  return ((rest.cd * rest.area * p0) / Math.sqrt(GAS.R * T0)) * CHOKED_FACTOR;
}

export function restrictorMassFlow(pThroatPa, p0 = AMBIENT.p0, T0 = AMBIENT.T0, rest = RESTRICTOR) {
  const pr = clamp(pThroatPa / p0, 0.01, 1.0);
  if (pr >= 1.0) {
    return { mDot: 0, choked: false, pr: 1.0 };
  }
  if (pr <= PI_CRIT) {
    return { mDot: restrictorMaxMassFlow(p0, T0, rest), choked: true, pr };
  }
  const g = GAS.gammaAir;
  const term = Math.sqrt(((2 * g) / (g - 1)) * (1 - Math.pow(pr, (g - 1) / g)));
  const mDot = ((rest.cd * rest.area * p0) / Math.sqrt(GAS.R * T0)) * Math.pow(pr, 1 / g) * term;
  return { mDot, choked: false, pr };
}

/**
 * Given demanded air mass flow, enforces the restrictor physical ceiling
 * and computes throat pressure pT and compressor inlet stagnation pressure p01.
 */
export function solveRestrictorInlet(mDotDemand, p0 = AMBIENT.p0, T0 = AMBIENT.T0, rest = RESTRICTOR) {
  const mMax = restrictorMaxMassFlow(p0, T0, rest);
  const pThroatCrit = PI_CRIT * p0;
  const p01Crit = p0 - (1 - rest.diffuserRecovery) * (p0 - pThroatCrit);

  if (mDotDemand <= 1e-6) {
    return { mDotActual: 1e-6, pThroat: p0, p01: p0, choked: false, mMax };
  }

  if (mDotDemand >= mMax * 0.999) {
    const overload = Math.max(0, (mDotDemand - mMax) / mMax);
    const p01 = Math.max(0.45 * p0, p01Crit / (1 + 2.2 * overload));
    return { mDotActual: mMax, pThroat: pThroatCrit, p01, choked: true, mMax };
  }

  let lo = PI_CRIT;
  let hi = 1.0;
  for (let i = 0; i < 16; i++) {
    const mid = 0.5 * (lo + hi);
    const { mDot } = restrictorMassFlow(mid * p0, p0, T0, rest);
    if (mDot > mDotDemand) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const pr = 0.5 * (lo + hi);
  const pThroat = pr * p0;
  const p01 = p0 - (1 - rest.diffuserRecovery) * (p0 - pThroat);
  return { mDotActual: mDotDemand, pThroat, p01, choked: false, mMax };
}

// --- Engine Breathing (Volumetric Efficiency) ---

export function volumetricEfficiency(rpm, pInt, pExh) {
  // Modern 1.6L 4-valve DOHC WRC head: peaks ~1.01 around 5200 rpm
  const x = (clamp(rpm, 800, 9000) - 5200) / 3800;
  const baseEta = 1.01 - 0.13 * x * x;
  // Scavenging effect from intake-to-exhaust pressure differential
  const scav = clamp(((pInt - pExh) / Math.max(5e4, pInt)) * 0.06, -0.06, 0.05);
  return clamp(baseEta + scav, 0.72, 1.08);
}

// --- Compressor, Intercooler & Turbine Thermodynamics (Heywood Ch. 6) ---

export function compressorModel(omegaTc, mDotAir, p01, T01 = AMBIENT.T0, tb = TURBO) {
  const omega = clamp(omegaTc, tb.minOmega, tb.maxOmega);
  const U2 = omega * tb.compRadius;

  // Efficiency map: smooth island peaking around WRC mid/high flow
  const mRef = clamp(0.145 * (omega / 15000), 0.02, 0.25);
  const flowErr = (mDotAir - mRef) / Math.max(0.05, mRef);
  const etaComp = clamp(tb.compMaxEta - 0.14 * flowErr * flowErr, 0.42, tb.compMaxEta);

  // Centrifugal Euler head with mild flow-droop
  const flowDroop = clamp(1 - 0.16 * Math.max(0, flowErr), 0.72, 1.05);
  const dhIsen = tb.compWorkCoeff * U2 * U2 * etaComp * flowDroop;
  const g = GAS.gammaAir;
  const pr = clamp(Math.pow(1 + dhIsen / (GAS.cpAir * T01), g / (g - 1)), 1.0, 4.6);

  const p02 = p01 * pr;
  const prExp = Math.pow(pr, (g - 1) / g) - 1;
  const T02 = T01 * (1 + prExp / etaComp);
  const workW = ((mDotAir * GAS.cpAir * T01) / etaComp) * prExp;

  return { p02, T02, pr, etaComp, workW };
}

export function intercoolerEffectiveness(airSpeedMs = 28, bonus = 0) {
  // Air-to-air front-mount IC effectiveness scales with ram airflow (heat-soaks at low speed)
  return clamp(0.48 + bonus + 0.36 * clamp(airSpeedMs / 30, 0, 1), 0.48, 0.92);
}

export function intercoolerTemp(T02, Tamb = AMBIENT.T0, effectiveness = TURBO.icEffectiveness) {
  return T02 - effectiveness * (T02 - Tamb);
}

export function turbineModel(omegaTc, mDotExh, T03, p04 = AMBIENT.p0, wastegateFrac = 0, thermalDamage = 0, tb = TURBO) {
  const wg = clamp(wastegateFrac, 0, 1);
  const mDotTurb = Math.max(1e-5, mDotExh * (1 - 0.62 * wg));
  const T = clamp(T03, 400, 1800);
  const ge = GAS.gammaExh;

  // Exhaust manifold pressure p03 from effective twin-scroll nozzle swallowing
  const chokedCoeff = Math.sqrt(ge) * Math.pow(2 / (ge + 1), (ge + 1) / (2 * (ge - 1)));
  // Minimum p03 required to pass mDotTurb through turbine nozzle
  const p03Choked = (mDotTurb * Math.sqrt(GAS.R * T)) / (tb.turbArea * chokedCoeff);
  // Smooth transition from subsonic (near p04) to choked turbine nozzle
  const p03 = Math.max(p04 * 1.03, Math.sqrt(p04 * p04 + p03Choked * p03Choked));

  const pr = p03 / p04;
  // Blade speed ratio U/c0 efficiency curve (degrades with turbine thermal damage)
  const dhIsen = GAS.cpExh * T * (1 - Math.pow(p04 / p03, (ge - 1) / ge));
  const c0 = Math.sqrt(Math.max(1, 2 * dhIsen));
  const Ut = omegaTc * (tb.compRadius * 0.92);
  const bsr = Ut / c0;
  const dmgFactor = 1 - 0.45 * clamp(thermalDamage, 0, 1);
  const etaTurb = clamp(tb.turbMaxEta * (1 - 1.1 * Math.pow(bsr - 0.68, 2)) * dmgFactor, 0.20, tb.turbMaxEta);

  const workW = mDotTurb * GAS.cpExh * T * etaTurb * (1 - Math.pow(p04 / p03, (ge - 1) / ge));
  return { p03, pr, etaTurb, workW, mDotTurb };
}

// --- ALS Afterburning Exhaust Gas Temperature Model ---

export function computeExhaustState(cycle, alsActive, alsFuelExtraFrac = 0) {
  let T03 = cycle.TExhPortK;
  const mDotExh = cycle.mDotAir + cycle.mDotFuel;

  if (alsActive && cycle.mDotAir > 0.01) {
    // Late spark + extra fuel afterburns in exhaust manifold before turbine
    const mDotUnburned = cycle.mDotFuelUnburned + cycle.mDotFuel * alsFuelExtraFrac;
    const maxBurnRate = (cycle.mDotAir / FUEL.afrStoich) * 0.28;
    const mDotAfterburn = Math.min(mDotUnburned * 0.42, maxBurnRate);
    const qAfterburnW = mDotAfterburn * FUEL.lhv;
    // Account for ~25% radiative/convective heat loss from glowing manifold walls
    const dTAls = (0.75 * qAfterburnW) / Math.max(0.01, mDotExh * GAS.cpExh);
    T03 = clamp(T03 + dTAls, 450, 1460);
  }
  return { T03, mDotExh };
}

// --- Dynamic Turbocharger & Intake Plenum State ---

export function createTurboState(env = AMBIENT) {
  return {
    omegaTc: (35000 * 2 * Math.PI) / 60,
    pInt: 0.45e5,
    TInt: env.T0 + 15,
    pExh: env.p0 * 1.05,
    p01: env.p0,
    p02: env.p0 * 1.05,
    T02: env.T0 + 8,
    T03: 680,
    manifoldTempK: 680,
    icEff: TURBO.icEffectiveness,
    wastegate: 0,
    mDotAir: 0.008,
    choked: false,
    overheating: false,
    thermalDamage: 0,
  };
}

/**
 * Computes effective throttle passage & steady/instantaneous intake pressure
 * for a given turbo speed, throttle, ALS bypass, and intercooler effectiveness.
 */
export function computeIntakeBreathing(
  rpm, throttle, alsBypass, omegaTc, prevPInt, prevPExh, env = AMBIENT, icEff = TURBO.icEffectiveness, spec = DEFAULT_SPEC
) {
  const eng = spec.engine;
  const restSpec = spec.restrictor;
  const tb = spec.turbo;
  const N = Math.max(300, rpm) / 60;
  const effThrottle = clamp(Math.max(throttle, alsBypass), 0, 1);

  let pInt = clamp(prevPInt, 0.18e5, 4.4e5);
  let TInt = env.T0 + 20;
  let comp = null;
  let rest = null;
  let mDotAir = 0.01;
  let etaV = 0.92;

  for (let iter = 0; iter < 4; iter++) {
    etaV = volumetricEfficiency(rpm, pInt, prevPExh);
    const rhoInt = pInt / (GAS.R * TInt);
    const mDotEng = etaV * rhoInt * eng.VdTot * (N / eng.nR);

    rest = solveRestrictorInlet(mDotEng, env.p0, env.T0, restSpec);
    mDotAir = rest.mDotActual;

    comp = compressorModel(omegaTc, mDotAir, rest.p01, env.T0, tb);
    TInt = intercoolerTemp(comp.T02, env.T0, icEff);

    const throttleAreaFrac = 0.022 + 0.978 * Math.pow(effThrottle, 1.45);
    const pIntUnchoked = comp.p02 * clamp(throttleAreaFrac / (throttleAreaFrac + 0.12 * (rpm / 5000)), 0.18, 0.985);

    const pIntChokeLimit = (2 * rest.mMax * GAS.R * TInt) / (etaV * eng.VdTot * N);
    pInt = clamp(Math.min(pIntUnchoked, pIntChokeLimit), 0.18e5, 4.4e5);

    const rhoFinal = pInt / (GAS.R * TInt);
    mDotAir = Math.min(rest.mMax, etaV * rhoFinal * eng.VdTot * (N / eng.nR));
    rest = solveRestrictorInlet(mDotAir, env.p0, env.T0, restSpec);
    comp = compressorModel(omegaTc, rest.mDotActual, rest.p01, env.T0, tb);
    TInt = intercoolerTemp(comp.T02, env.T0, icEff);
  }

  return {
    pInt,
    TInt,
    mDotAir: rest.mDotActual,
    choked: rest.choked,
    p01: rest.p01,
    p02: comp.p02,
    T02: comp.T02,
    compPr: comp.pr,
    etaComp: comp.etaComp,
    compWorkW: comp.workW,
    etaV,
  };
}

/**
 * Advances turbocharger shaft speed, wastegate, and exhaust manifold thermal state by dt [s].
 */
export function stepTurboDynamics(state, inputs, dt) {
  const {
    rpm, throttle, targetBoostBar, alsActive, alsBypass, alsFuelExtraFrac,
    cycle, airSpeedMs = 28, env = AMBIENT, spec = DEFAULT_SPEC,
  } = inputs;
  const tb = spec.turbo;

  // Intercooler heat soak / ram-air cooling dynamics (~5s thermal lag)
  const targetIcEff = intercoolerEffectiveness(airSpeedMs, spec.icEffBonus ?? 0);
  state.icEff += (targetIcEff - (state.icEff ?? tb.icEffectiveness)) * clamp(dt / 5.0, 0, 1);

  // Proportional wastegate boost controller
  const targetPInt = Math.max(env.p0, targetBoostBar * 1e5);
  const boostErrorBar = (state.pInt - targetPInt) * PA_TO_BAR;
  const wgTarget = alsActive ? 0.0 : clamp(0.15 + boostErrorBar * 1.8, 0, 1);
  state.wastegate += (wgTarget - state.wastegate) * clamp(dt * 12, 0, 1);

  // Exhaust gas temperature & mass flow (including ALS afterburn)
  const { T03, mDotExh } = computeExhaustState(cycle, alsActive, alsFuelExtraFrac);
  const p04 = env.p0 + 1.8e5 * mDotExh * mDotExh; // Exhaust system backpressure
  const turb = turbineModel(state.omegaTc, mDotExh, T03, p04, state.wastegate, state.thermalDamage, tb);

  // Breathing & compressor work at current turbo speed & IC effectiveness
  const intake = computeIntakeBreathing(
    rpm, throttle, alsBypass, state.omegaTc, state.pInt, turb.p03, env, state.icEff, spec
  );

  // Exact Heywood turbo shaft inertia equation (thermal bearing drag increases with thermalDamage)
  const etaMechEff = tb.etaMech * (1 - 0.30 * state.thermalDamage);
  const netPowerW = etaMechEff * turb.workW - intake.compWorkW;
  const dOmegaDt = netPowerW / (tb.inertia * Math.max(tb.minOmega, state.omegaTc));
  state.omegaTc = clamp(state.omegaTc + dOmegaDt * dt, tb.minOmega, tb.maxOmega);

  // Plenum pressure & exhaust manifold thermal lag
  const plenumAlpha = clamp(dt * 28, 0, 1);
  state.pInt += (intake.pInt - state.pInt) * plenumAlpha;
  state.TInt += (intake.TInt - state.TInt) * plenumAlpha;
  state.pExh += (turb.p03 - state.pExh) * plenumAlpha;
  state.p01 = intake.p01;
  state.p02 = intake.p02;
  state.T02 = intake.T02;
  state.T03 = T03;
  state.mDotAir = intake.mDotAir;
  state.choked = intake.choked;

  // Exhaust manifold temperature tracking & overheating damage above 1050 C (1323.15 K)
  state.manifoldTempK += (T03 - state.manifoldTempK) * clamp(dt / TURBO.manifoldThermalTau, 0, 1);
  state.overheating = state.manifoldTempK > TURBO.maxEgtWarnK;
  if (state.manifoldTempK > TURBO.maxEgtDamageK) {
    const excess = (state.manifoldTempK - TURBO.maxEgtDamageK) / 100;
    state.thermalDamage = clamp(state.thermalDamage + excess * dt * 0.04, 0, 1);
  }

  return { intake, turb, T03, mDotExh };
}
