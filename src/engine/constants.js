/**
 * WRC 1.6L GRE (Global Race Engine) Base Physical Constants
 * All core quantities are in strict SI units (m, kg, s, Pa, K, J, rad)
 * unless explicitly noted by an empirical Heywood correlation.
 */

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const BAR_TO_PA = 1e5;
export const PA_TO_BAR = 1e-5;
export const ATM_TO_PA = 101325;
export const METRIC_HP_W = 735.49875; // 1 hk (PS) in Watts

const bore = 0.083;   // m
const stroke = 0.0738; // m
const cylinders = 4;
const rc = 12.5;
const VdCyl = (Math.PI / 4) * bore * bore * stroke; // ~3.99296e-4 m^3
const VdTot = VdCyl * cylinders;                     // ~1.59719e-3 m^3
const Vc = VdCyl / (rc - 1);                         // ~3.47214e-5 m^3

export const ENGINE = Object.freeze({
  cylinders,
  nR: 2, // 4-stroke: 2 revolutions per power cycle
  bore,
  stroke,
  VdCyl,
  VdTot,
  rc,
  Vc,
  rodRatio: 3.5, // R = l / a
  ivcDeg: -155,  // Intake Valve Close (deg ATDC, 25 deg ABDC)
  evoDeg: 145,   // Exhaust Valve Open (deg ATDC, 35 deg BBDC)
  ivcRad: -155 * DEG2RAD,
  evoRad: 145 * DEG2RAD,
  wallTempK: 450, // Mean combustion chamber wall temperature [K]
  idleRpm: 1100,
  redlineRpm: 7800,
  revLimitRpm: 8200,
  crankInertia: 0.14, // kg*m^2 (flywheel + crank + clutch)
});

const restrictorDiameter = 0.036; // FIA WRC 36 mm air restrictor [m]
export const RESTRICTOR = Object.freeze({
  diameter: restrictorDiameter,
  area: (Math.PI / 4) * restrictorDiameter * restrictorDiameter, // 1.01788e-3 m^2
  cd: 0.94,
  diffuserRecovery: 0.78, // Venturi diverging cone subsonic pressure recovery
});

export const FUEL = Object.freeze({
  lhv: 43.5e6,          // Lower Heating Value [J/kg] (WRC 102 RON)
  afrStoich: 14.5,      // Stoichiometric Air-Fuel Ratio
  octane: 102,          // Research Octane Number (RON)
  hEvap: 350e3,         // Latent heat of vaporization [J/kg]
  evapCoolingFrac: 0.85, // Direct-injection (200+ bar GDI) in-cylinder charge cooling fraction
  cpFuelVapor: 2200,    // Specific heat of gasoline vapor [J/(kg*K)]
  molarMassRatio: 0.254 // M_air / M_fuel (~29 / 114) for ideal-gas mixture R
});

export const GAS = Object.freeze({
  R: 287,             // Specific gas constant [J/(kg*K)]
  cpAir: 1005,        // Specific heat air [J/(kg*K)]
  gammaAir: 1.40,     // Isentropic exponent air
  cpExh: 1150,        // Specific heat exhaust gas [J/(kg*K)]
  gammaExh: 1.33,     // Isentropic exponent exhaust gas
  gammaUnburned: 1.20 // Unburned end-gas polytropic exponent w/ quench-zone wall cooling (Heywood Ch. 9)
});

export const AMBIENT = Object.freeze({
  p0: 101325, // Sea-level standard pressure [Pa]
  T0: 293.15, // Sea-level standard temperature [K] (20 C)
});

export const TURBO = Object.freeze({
  inertia: 2.2e-5,        // Rotor moment of inertia J_tc [kg*m^2]
  etaMech: 0.96,          // Shaft mechanical efficiency
  icEffectiveness: 0.80,  // Front-mount intercooler effectiveness
  compRadius: 0.0285,     // Compressor exducer radius [m] (57 mm wheel)
  compWorkCoeff: 0.68,    // Centrifugal Euler slip/work coefficient psi_0
  compMaxEta: 0.76,
  turbArea: 5.9e-4,       // Effective twin-scroll turbine nozzle area [m^2]
  turbMaxEta: 0.75,
  minOmega: (25000 * 2 * Math.PI) / 60,  // ~2618 rad/s
  maxOmega: (210000 * 2 * Math.PI) / 60, // ~21991 rad/s
  maxEgtWarnK: 1273.15,   // 1000 C warning
  maxEgtDamageK: 1323.15, // 1050 C manifold/turbine overheating damage threshold
  manifoldThermalTau: 3.5 // Exhaust manifold thermal lag constant [s]
});

export function clamp(val, min, max) {
  return val < min ? min : (val > max ? max : val);
}

/**
 * Builds a complete SI engine/restrictor/turbo specification from partial overrides
 * (used when swapping engines or installing trim parts in the Garage/Shop).
 */
export function buildEngineSpec(ov = {}) {
  const cylinders = ov.cylinders ?? ENGINE.cylinders;
  const bore = ov.bore ?? ENGINE.bore;
  const stroke = ov.stroke ?? ENGINE.stroke;
  const rc = ov.rc ?? ENGINE.rc;
  const VdCyl = (Math.PI / 4) * bore * bore * stroke;
  const VdTot = VdCyl * cylinders;
  const Vc = VdCyl / (rc - 1);

  const diameter = ov.restrictorDiameter ?? RESTRICTOR.diameter;
  const area = (Math.PI / 4) * diameter * diameter;

  return {
    engine: {
      ...ENGINE,
      cylinders,
      bore,
      stroke,
      rc,
      VdCyl,
      VdTot,
      Vc,
      redlineRpm: ov.redlineRpm ?? ENGINE.redlineRpm,
      revLimitRpm: ov.revLimitRpm ?? ENGINE.revLimitRpm,
    },
    restrictor: {
      ...RESTRICTOR,
      diameter,
      area,
      cd: ov.restrictorCd ?? RESTRICTOR.cd,
    },
    turbo: {
      ...TURBO,
      inertia: ov.turboInertia ?? TURBO.inertia,
      compMaxEta: ov.compMaxEta ?? TURBO.compMaxEta,
      turbMaxEta: ov.turbMaxEta ?? TURBO.turbMaxEta,
      icEffectiveness: ov.icEffectiveness ?? TURBO.icEffectiveness,
      turbArea: ov.turbArea ?? TURBO.turbArea,
    },
    boostScale: ov.boostScale ?? 1.0,
    icEffBonus: ov.icEffBonus ?? 0.0,
  };
}

export const DEFAULT_SPEC = buildEngineSpec();

