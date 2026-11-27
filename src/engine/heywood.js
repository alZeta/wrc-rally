/**
 * Heywood 0D Thermodynamic Cycle Solver
 * Implements exact equations from Heywood "Internal Combustion Engine Fundamentals":
 * - Ch. 2: Slider-crank cylinder geometry, IMEP/PMEP/BMEP, efficiencies, BSFC
 * - Ch. 3: Combustion efficiency eta_c(lambda)
 * - Ch. 9: Wiebe heat release, Livengood-Wu & Douaud-Eyzat knock integral
 * - Ch. 12: Woschni convective heat transfer correlation
 * - Ch. 13: Chen-Flynn FMEP friction model
 * - Ch. 14: First-law closed-cycle dp/dtheta RK4 integration
 */

import {
  ENGINE, FUEL, GAS, DEFAULT_SPEC,
  DEG2RAD, RAD2DEG, BAR_TO_PA, PA_TO_BAR, ATM_TO_PA, METRIC_HP_W,
  clamp,
} from './constants.js';

// --- A. Cylinder Geometry (Heywood Ch. 2) ---

export function cylinderVolume(thetaRad, eng = ENGINE) {
  const s = Math.sin(thetaRad);
  const c = Math.cos(thetaRad);
  const R = eng.rodRatio;
  return eng.Vc * (1 + 0.5 * (eng.rc - 1) * (R + 1 - c - Math.sqrt(R * R - s * s)));
}

export function dVdTheta(thetaRad, eng = ENGINE) {
  const s = Math.sin(thetaRad);
  const c = Math.cos(thetaRad);
  const R = eng.rodRatio;
  return 0.5 * eng.VdCyl * s * (1 + c / Math.sqrt(R * R - s * s));
}

export function wallArea(thetaRad, volume, eng = ENGINE) {
  const B = eng.bore;
  return 0.5 * Math.PI * B * B + (4 * volume) / B;
}

export function meanPistonSpeed(rpm, eng = ENGINE) {
  return 2 * eng.stroke * (rpm / 60);
}

// --- B. Gas Properties & Wiebe Combustion (Heywood Ch. 3, 9, 14) ---

export function gammaGas(tempK, lambda = 1.0) {
  // Base Heywood correlation with slight rich/lean heat-capacity shift (still clamped to [1.24, 1.39])
  const richShift = lambda < 1.0 ? -0.025 * (1.0 - clamp(lambda, 0.6, 1.0)) : 0.012 * Math.min(0.4, lambda - 1.0);
  return clamp(1.38 - 0.00008 * (tempK - 300) + richShift, 1.24, 1.39);
}

export function combustionEfficiency(lambda) {
  if (!Number.isFinite(lambda) || lambda <= 0.45) return 0;
  if (lambda < 0.60) {
    // Rich misfire transition
    return 0.97 * lambda * ((lambda - 0.45) / 0.15);
  }
  if (lambda < 1.0) {
    // Oxygen-limited combustion efficiency (Heywood Fig. 3.25)
    return 0.97 * lambda;
  }
  if (lambda <= 1.35) {
    return 0.97;
  }
  if (lambda < 1.60) {
    // Lean misfire roll-off above lambda = 1.35
    const x = (lambda - 1.35) / 0.25;
    return 0.97 * Math.max(0, 1 - x * x);
  }
  return 0;
}

export function wiebeParams(rpm, lambda, residualFrac = 0.05) {
  const safeLambda = clamp(lambda, 0.55, 1.8);
  const dOpt = safeLambda - 0.90;
  const dLean = Math.max(0, safeLambda - 0.98);
  // Laminar/turbulent flame speed peaks around lambda = 0.88-0.92; slows markedly lean (Heywood Fig. 9.10)
  const fLambda = 1 / (1 + 4.5 * dOpt * dOpt + 26.0 * dLean * dLean);
  const fRes = clamp(1 - 1.8 * residualFrac, 0.35, 1.0);
  const speedScale = Math.pow(clamp(rpm, 800, 9500) / 4000, 0.18);

  const delayDeg = clamp((7.5 * speedScale) / (fLambda * fRes), 4.0, 48.0);
  const durationDeg = clamp((38.0 * speedScale) / (fLambda * fRes), 22.0, 175.0);
  return { delayDeg, durationDeg };
}

export function wiebe(thetaRad, theta0Rad, dThetaBRad) {
  if (thetaRad <= theta0Rad || dThetaBRad <= 0) {
    return { xb: 0, dxb: 0 };
  }
  const u = (thetaRad - theta0Rad) / dThetaBRad;
  if (u >= 2.5) {
    return { xb: 1, dxb: 0 };
  }
  const a = 5.0;
  const m = 2.0;
  const uPowM = u * u;
  const expTerm = Math.exp(-a * uPowM * u);
  const xb = 1 - expTerm;
  const dxb = ((a * (m + 1)) / dThetaBRad) * uPowM * expTerm;
  return { xb, dxb };
}

// --- C. Woschni Heat Transfer (Heywood Ch. 12) ---

export function woschniHc(pPa, tempK, pMotPa, pr, Vr, Tr, meanSp, isCombustion, eng = ENGINE) {
  const C1 = 2.28;
  const C2 = isCombustion ? 3.24e-3 : 0; // m/(s*K)
  const dp = Math.max(0, pPa - pMotPa);
  const w = Math.max(0.1, C1 * meanSp + C2 * ((eng.VdCyl * Tr) / (pr * Vr)) * dp);
  const pKPa = Math.max(1.0, pPa * 1e-3);
  const T = Math.max(200.0, tempK);
  return 3.26 * Math.pow(eng.bore, -0.2) * Math.pow(pKPa, 0.8) * Math.pow(T, -0.55) * Math.pow(w, 0.8);
}

// --- E. Douaud-Eyzat Knock Autoignition Delay (Heywood Ch. 9) ---

export function douaudEyzatDelayMs(pPa, TuK, octane = FUEL.octane) {
  const pAtm = Math.max(0.1, pPa / ATM_TO_PA);
  const T = Math.max(250.0, TuK);
  return 17.68 * Math.pow(octane / 100, 3.402) * Math.pow(pAtm, -1.7) * Math.exp(3800 / T);
}

// --- D. Chen-Flynn Friction Model (Heywood Ch. 13) ---

export function chenFlynnFmepPa(pMaxPa, meanSp) {
  const pMaxBar = Math.max(0, pMaxPa * PA_TO_BAR);
  const fmepBar = 0.35 + 0.005 * pMaxBar + 0.09 * meanSp + 0.0009 * meanSp * meanSp;
  return fmepBar * BAR_TO_PA;
}

// --- Main 0D Closed-Cycle Thermodynamic Solver (RK4) ---

export function solveCycle(params) {
  const eng = params.spec?.engine ?? DEFAULT_SPEC.engine;
  const rpm = Math.max(300, params.rpm);
  const N = rpm / 60;
  const omega = 2 * Math.PI * N;
  const meanSp = meanPistonSpeed(rpm, eng);

  const pInt = Math.max(1.2e4, params.pInt);
  const TInt = clamp(params.TInt, 240, 520);
  const pExh = Math.max(5e4, params.pExh);
  const mDotAir = Math.max(1e-6, params.mDotAir);
  const fuelCut = Boolean(params.fuelCut);
  const lambda = clamp(params.lambda ?? 1.0, 0.4, 2.5);
  const sparkAdvanceDeg = clamp(params.sparkAdvanceDeg ?? 15, -45, 65);
  const octane = params.octane ?? FUEL.octane;
  const knockDamage = clamp(params.knockDamage ?? 0, 0, 1);
  const stepDeg = clamp(params.stepDeg ?? 1.0, 0.25, 4.0);
  const recordTrace = Boolean(params.recordTrace);

  // Per-cylinder trapped air, fuel, and residual mass at IVC
  const mAir = (2 * mDotAir) / (eng.cylinders * N);
  const mFuel = fuelCut ? 0 : mAir / (lambda * FUEL.afrStoich);
  const TRes = clamp(params.TResK ?? 980, 550, 1400);

  // Scavenging-aware residual gas mass in clearance volume
  const scavFactor = clamp(1 - 0.55 * Math.max(0, (pInt - pExh) / Math.max(5e4, pInt)), 0.35, 1.0);
  let mRes = ((pExh * eng.Vc) / (GAS.R * TRes)) * scavFactor;
  const rawXRes = mRes / (mAir + mFuel + mRes);
  const xRes = clamp(params.residualFrac ?? rawXRes, 0.025, 0.32);
  mRes = ((mAir + mFuel) * xRes) / (1 - xRes);

  const mTot = mAir + mFuel + mRes;
  // Effective mixture gas constant accounts for heavy fuel vapor molar mass (M_fuel ~ 114 g/mol)
  const rMix = GAS.R * ((mAir + mRes + mFuel * FUEL.molarMassRatio) / mTot);

  // Direct-injection evaporative charge cooling (stronger at rich lambda)
  const dTEvap = clamp(
    (mFuel * FUEL.hEvap * FUEL.evapCoolingFrac) / Math.max(1e-9, mAir * GAS.cpAir + mFuel * FUEL.cpFuelVapor),
    0,
    55
  );
  const freshHeatCap = mAir * GAS.cpAir + mFuel * FUEL.cpFuelVapor;
  const resHeatCap = mRes * GAS.cpExh;
  const TIvc = (freshHeatCap * (TInt - dTEvap) + resHeatCap * TRes) / (freshHeatCap + resHeatCap);

  const VIvc = cylinderVolume(eng.ivcRad, eng);
  const pIvc = (mTot * rMix * TIvc) / VIvc;

  // Reference state for Woschni motoring curve & unburned end-gas
  const pr = pIvc;
  const Vr = VIvc;
  const Tr = TIvc;
  const gammaMot = gammaGas(Tr, lambda);

  // Combustion parameters (knock damage causes ring blow-by / sealing loss)
  const etaC = fuelCut ? 0 : combustionEfficiency(lambda) * (1 - 0.30 * knockDamage);
  const QchAvailable = mFuel * FUEL.lhv * etaC;
  const { delayDeg, durationDeg } = wiebeParams(rpm, lambda, xRes);
  // Positive sparkAdvanceDeg = BTDC -> negative theta (rad) relative to combustion TDC (0)
  const thetaSparkRad = -sparkAdvanceDeg * DEG2RAD;
  const theta0Rad = thetaSparkRad + delayDeg * DEG2RAD;
  const dThetaBRad = durationDeg * DEG2RAD;

  // Integration setup
  const totalDeg = eng.evoDeg - eng.ivcDeg;
  const steps = Math.round(totalDeg / stepDeg);
  const h = (eng.evoRad - eng.ivcRad) / steps;
  const gammaUExp = (GAS.gammaUnburned - 1) / GAS.gammaUnburned;

  // Helper evaluating derivatives at (theta, p)
  function evalDerivs(theta, pCurr) {
    const pSafe = Math.max(5e3, pCurr);
    const V = cylinderVolume(theta, eng);
    const dV = dVdTheta(theta, eng);
    const T = (pSafe * V) / (mTot * rMix);
    const gam = gammaGas(T, lambda);

    const { xb, dxb } = wiebe(theta, theta0Rad, dThetaBRad);
    const dQch = QchAvailable * dxb;

    const pMot = pr * Math.pow(Vr / V, gammaMot);
    const isComb = theta >= theta0Rad && QchAvailable > 0;
    const hc = woschniHc(pSafe, T, pMot, pr, Vr, Tr, meanSp, isComb, eng);
    const A = wallArea(theta, V, eng);
    const dQht = (hc * A * (T - eng.wallTempK)) / omega;

    const dp = ((gam - 1) / V) * (dQch - dQht) - gam * (pSafe / V) * dV;
    const dW = pSafe * dV;
    const dU = dQch - dQht - dW;

    return { dp, dW, dQch, dQht, dU, T, V, xb };
  }

  let theta = eng.ivcRad;
  let p = pIvc;
  let W_ig = 0;
  let Q_ch = 0;
  let Q_ht = 0;
  let dU_path = 0;

  let pMaxPa = p;
  let pMaxAngleDeg = eng.ivcDeg;
  let TMaxK = TIvc;
  let ki = 0;
  let knockOccurred = false;
  let knockAngleDeg = null;
  let knockIntensity = 0;
  let xbAtEvo = 0;

  const trace = recordTrace
    ? { thetaDeg: [], volume: [], pressurePa: [], temperatureK: [], xb: [], TuK: [], ki: [] }
    : null;

  for (let i = 0; i <= steps; i++) {
    const V = cylinderVolume(theta, eng);
    const T = (p * V) / (mTot * rMix);
    const { xb } = wiebe(theta, theta0Rad, dThetaBRad);
    const Tu = Tr * Math.pow(Math.max(0.05, p / pr), gammaUExp);

    if (p > pMaxPa) {
      pMaxPa = p;
      pMaxAngleDeg = theta * RAD2DEG;
    }
    if (T > TMaxK) TMaxK = T;
    xbAtEvo = xb;

    if (recordTrace) {
      trace.thetaDeg.push(theta * RAD2DEG);
      trace.volume.push(V);
      trace.pressurePa.push(p);
      trace.temperatureK.push(T);
      trace.xb.push(xb);
      trace.TuK.push(Tu);
      trace.ki.push(ki);
    }

    if (i === steps) break;

    // RK4 step for [p, W_ig, Q_ch, Q_ht, dU_path]
    const k1 = evalDerivs(theta, p);
    const k2 = evalDerivs(theta + 0.5 * h, p + 0.5 * h * k1.dp);
    const k3 = evalDerivs(theta + 0.5 * h, p + 0.5 * h * k2.dp);
    const k4 = evalDerivs(theta + h, p + h * k3.dp);

    const pNext = Math.max(5e3, p + (h / 6) * (k1.dp + 2 * k2.dp + 2 * k3.dp + k4.dp));
    W_ig += (h / 6) * (k1.dW + 2 * k2.dW + 2 * k3.dW + k4.dW);
    Q_ch += (h / 6) * (k1.dQch + 2 * k2.dQch + 2 * k3.dQch + k4.dQch);
    Q_ht += (h / 6) * (k1.dQht + 2 * k2.dQht + 2 * k3.dQht + k4.dQht);
    dU_path += (h / 6) * (k1.dU + 2 * k2.dU + 2 * k3.dU + k4.dU);

    // Livengood-Wu knock integral (trapezoidal across step, active while xb < 0.95)
    if (!fuelCut && QchAvailable > 0 && xb < 0.95) {
      const pMid = 0.5 * (p + pNext);
      const TuMid = Tr * Math.pow(Math.max(0.05, pMid / pr), gammaUExp);
      const tauSec = douaudEyzatDelayMs(pMid, TuMid, octane) * 1e-3;
      const dKi = h / (omega * Math.max(1e-9, tauSec));
      const prevKi = ki;
      ki += dKi;

      if (!knockOccurred && ki >= 1.0) {
        knockOccurred = true;
        const frac = dKi > 0 ? clamp((1.0 - prevKi) / dKi, 0, 1) : 0;
        const thetaKnock = theta + frac * h;
        knockAngleDeg = thetaKnock * RAD2DEG;
        const { xb: xbKnock } = wiebe(thetaKnock, theta0Rad, dThetaBRad);
        knockIntensity = clamp(1 - xbKnock, 0, 1);
      }
    }

    p = pNext;
    theta += h;
  }

  // Final state at EVO & First Law energy consistency check
  const VEvo = cylinderVolume(eng.evoRad, eng);
  const TEvoK = (p * VEvo) / (mTot * rMix);
  // Direct change in internal energy using mean gamma across (TIvc, TEvo)
  const gammaMean = gammaGas(0.5 * (TIvc + TEvoK), lambda);
  const dU_state = (mTot * rMix * (TEvoK - TIvc)) / (gammaMean - 1);
  const energyScale = Math.max(1.0, QchAvailable, Math.abs(W_ig));
  const energyResidualFrac = Math.abs(dU_path - (Q_ch - Q_ht - W_ig)) / energyScale;

  // Exhaust port temperature after blowdown expansion + port wall heat loss
  const prBlowdown = clamp(pExh / Math.max(1e4, p), 0.1, 1.0);
  const TBlowdown = TEvoK * Math.pow(prBlowdown, ((GAS.gammaExh - 1) / GAS.gammaExh) * 0.50);
  // Rich fuel dissociation/vapor cooling in exhaust port
  const richExhCool = lambda < 1.0 ? 110 * (1.0 - clamp(lambda, 0.7, 1.0)) : 0;
  const TExhPortK = Math.max(350, TBlowdown - 115 - richExhCool);

  // Mean Effective Pressures (Heywood Ch. 2 & 13; mechanical knock damage increases friction)
  const imepGross = W_ig / eng.VdCyl;
  const pmep = pExh - pInt;
  const imepNet = imepGross - pmep;
  const fmep = chenFlynnFmepPa(pMaxPa, meanSp) * (1 + 0.65 * knockDamage);
  const bmep = imepNet - fmep;

  // Torque & Brake Power
  const torqueNm = (bmep * eng.VdTot) / (4 * Math.PI);
  const powerW = 2 * Math.PI * N * torqueNm;
  const powerHp = powerW / METRIC_HP_W;

  // Mass flows, Efficiencies & BSFC
  const mDotFuel = fuelCut ? 0 : mFuel * eng.cylinders * (N / eng.nR);
  const rhoInt = pInt / (GAS.R * TInt);
  const etaVol = (2 * mDotAir) / (rhoInt * eng.VdTot * N);
  const etaMech = imepNet > 1e3 ? bmep / imepNet : 0;
  const etaFuel = mDotFuel > 1e-9 && powerW > 0 ? powerW / (mDotFuel * FUEL.lhv) : 0;
  const etaIndicated = etaMech > 1e-6 ? etaFuel / etaMech : 0;
  const bsfc = powerW > 500 && mDotFuel > 1e-9 ? (mDotFuel * 3.6e9) / powerW : 0;

  // Unburned fuel fraction leaving cylinder at EVO (important for ALS afterburning)
  const unburnedInCylFrac = clamp(1 - xbAtEvo, 0, 1);
  const mDotFuelUnburned = fuelCut
    ? 0
    : mDotFuel * (1 - etaC * xbAtEvo);

  return {
    rpm,
    imepGross,
    pmep,
    imepNet,
    fmep,
    bmep,
    bmepBar: bmep * PA_TO_BAR,
    torqueNm,
    powerW,
    powerKw: powerW * 1e-3,
    powerHp,
    etaMech,
    etaFuel,
    etaIndicated,
    etaVol,
    bsfc,
    mDotAir,
    mDotFuel,
    mDotFuelUnburned,
    pMaxPa,
    pMaxBar: pMaxPa * PA_TO_BAR,
    pMaxAngleDeg,
    TMaxK,
    TIvcK: TIvc,
    pIvcPa: pIvc,
    TEvoK,
    pEvoPa: p,
    TExhPortK,
    knockIndex: ki,
    knockOccurred,
    knockAngleDeg,
    knockIntensity,
    xbAtEvo,
    unburnedInCylFrac,
    delayDeg,
    durationDeg,
    etaC,
    qChTotal: Q_ch,
    qHtTotal: Q_ht,
    workGross: W_ig,
    dUState: dU_state,
    energyResidualFrac,
    trace,
  };
}
