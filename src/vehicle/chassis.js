/**
 * WRC AWD Rally Vehicle Dynamics, 5-Speed Sequential Driveline & Tire Physics
 * Strictly decoupled from DOM / Three.js for direct Node.js physics auditing.
 * Couples directly to the real Heywood 0D EngineRuntime (no torque cheats).
 */

import { ENGINE, clamp } from '../engine/constants.js';
import { ECU, EngineRuntime } from '../engine/ecu.js';

export const VEHICLE_SPEC = Object.freeze({
  mass: 1230,          // kg (FIA WRC car + crew/fuel)
  wheelbase: 2.56,     // m
  cgFront: 1.18,       // a: distance from front axle to CG [m] (53.9% front static)
  cgRear: 1.38,        // b: distance from rear axle to CG [m]
  track: 1.66,         // m
  cgHeight: 0.48,      // m
  yawInertia: 1850,    // Iz [kg*m^2]
  wheelRadius: 0.325,  // m
  wheelInertia: 1.15,  // kg*m^2 per wheel
  maxSteerRad: 0.56,   // ~32 deg lock
  aeroArea: 2.05,      // m^2
  aeroCd: 0.42,
  aeroCl: 0.85,        // WRC wing + splitter downforce
  aeroFrontSplit: 0.40,
  airDensity: 1.20,    // kg/m^3
  brakeMaxTorque: 2150, // Calibrated for progressive threshold braking without instant 4-wheel lockup
  brakeBiasFront: 0.60,
  handbrakeTorque: 2800, // Crisp rear-only lock for hairpin flicks
  rollStiffFront: 0.48,  // Balanced rally roll stiffness for trail-braking turn-in
  suspStiffness: 42000, // N/m per corner (WRC gravel/tarmac coilover)
  suspDamping: 4600,    // N*s/m
  suspTravel: 0.24,     // m max travel
});

// 5-Speed Close-Ratio Sequential WRC Gearbox (index: 0=R, 1=N, 2..6=1st..5th)
export const GEARBOX = Object.freeze({
  ratios: [-3.20, 0.0, 3.18, 2.22, 1.64, 1.25, 0.96],
  names: ['R', 'N', '1', '2', '3', '4', '5'],
  finalDrive: 4.10,
  efficiency: 0.90,
  shiftTime: 0.065, // 65 ms sequential flat-shift cut
});

// Surface tire parameters (Combined-slip Pacejka Magic Formula)
export const SURFACES = Object.freeze({
  gravel: {
    name: 'gravel',
    muPeak: 0.85,
    muSlide: 0.76,
    latGripMult: 1.18, // Planted lateral cornering bite while preserving loose-gravel longitudinal feel
    kappaPeak: 0.17,  // Broad loose-gravel longitudinal slip peak
    alphaPeak: 0.22,  // ~12.6 deg responsive, predictable rally slip angle
    B: 6.4,
    C: 1.38,
    E: -0.45,         // Progressive breakaway with strong mid-corner stability
    rollRes: 0.030,
    loadSens: 0.12,   // Strong tire load sensitivity for authentic lift-off & trail-braking turn-in
  },
  tarmac: {
    name: 'tarmac',
    muPeak: 1.38,
    muSlide: 1.18,
    latGripMult: 1.12, // Crisp, planted asphalt lateral grip
    kappaPeak: 0.10,
    alphaPeak: 0.13,
    B: 11.0,
    C: 1.58,
    E: 0.08,
    rollRes: 0.015,
    loadSens: 0.14,
  },
  snow: {
    name: 'snow',
    muPeak: 0.72,
    muSlide: 0.65,
    latGripMult: 1.16, // Studded-tire lateral bite on packed snow
    kappaPeak: 0.20,
    alphaPeak: 0.26,  // ~15 deg predictable, easy-to-catch snow drifts
    B: 5.6,
    C: 1.34,
    E: -0.55,
    rollRes: 0.035,
    loadSens: 0.10,
  },
  mud: {
    name: 'mud',
    muPeak: 0.78,
    muSlide: 0.68,
    latGripMult: 1.13, // Kenyan red-earth savanna mud & deep gravel ruts
    kappaPeak: 0.21,
    alphaPeak: 0.25,
    B: 5.4,
    C: 1.32,
    E: -0.52,
    rollRes: 0.042,
    loadSens: 0.11,
  },
  wet_tarmac: {
    name: 'wet_tarmac',
    muPeak: 1.14,
    muSlide: 0.96,
    latGripMult: 1.11, // Damp mountain touge asphalt: sharp bite, progressive wet breakaway
    kappaPeak: 0.11,
    alphaPeak: 0.15,
    B: 9.4,
    C: 1.50,
    E: -0.08,
    rollRes: 0.018,
    loadSens: 0.14,
  },
});

// Pacejka-style combined-slip tire force [Fx, Fy] in wheel frame
export function computeTireForce(kappa, alpha, Fz, surf, gripMult = 1.0) {
  if (Fz <= 50) return { fx: 0, fy: 0, slipMag: 0 };

  const fzNorm = Fz / 3015; // Normalized against static corner weight (~3015 N)
  const muEff = Math.max(0.32, surf.muPeak * gripMult * (1 - surf.loadSens * (fzNorm - 1)));

  const sx = kappa / surf.kappaPeak;
  const sy = alpha / surf.alphaPeak;
  const s = Math.hypot(sx, sy);
  if (s < 1e-6) return { fx: 0, fy: 0, slipMag: 0 };

  // Magic Formula normalized curve peaking at s = 1, rolling off smoothly to muSlide
  const x = s * (1.35 / surf.B) * surf.B;
  const mf = Math.sin(surf.C * Math.atan(surf.B * (x / 1.35) - surf.E * (surf.B * (x / 1.35) - Math.atan(surf.B * (x / 1.35)))));
  const peakNorm = Math.sin(surf.C * Math.atan(surf.B - surf.E * (surf.B - Math.atan(surf.B))));
  const fMag = muEff * Fz * clamp(mf / Math.max(0.2, peakNorm), -1.05, 1.05);

  // Anisotropic rally tire friction ellipse: stronger lateral carcass/stud bite for planted cornering
  const latScale = surf.latGripMult ?? 1.0;
  const fx = fMag * (sx / s);
  const fy = -fMag * latScale * (sy / s);
  return { fx, fy, slipMag: s };
}

export class RallyChassis {
  constructor(ecu = new ECU(), options = {}) {
    this.ecu = ecu;
    this.engine = new EngineRuntime(ecu);
    this.surfaceName = options.surface ?? 'gravel';

    // Adjustable AWD Differential Setup (balanced WRC rally split for planted exits & crisp turn-in)
    this.diff = {
      centerBiasFront: 0.45, // 45% front / 55% rear planted AWD rally traction
      centerLock: 0.65,      // 0..1 viscous/active center lock stiffness
      frontLock: 0.45,       // 0..1 front LSD lock
      rearLock: 0.58,        // 0..1 rear LSD lock for smooth, predictable corner exits
    };
    this.autoShift = options.autoShift ?? false;
    this.spec = { ...VEHICLE_SPEC, tireGripMult: 1.0, finalDrive: GEARBOX.finalDrive };
    this.reset();
  }

  applyVehicleConfig(cfg = {}) {
    this.spec = {
      ...VEHICLE_SPEC,
      mass: cfg.mass ?? VEHICLE_SPEC.mass,
      aeroCl: cfg.aeroCl ?? VEHICLE_SPEC.aeroCl,
      aeroCd: cfg.aeroCd ?? VEHICLE_SPEC.aeroCd,
      brakeMaxTorque: VEHICLE_SPEC.brakeMaxTorque * (cfg.brakeMult ?? 1.0),
      suspStiffness: VEHICLE_SPEC.suspStiffness * (cfg.suspMult ?? 1.0),
      suspDamping: VEHICLE_SPEC.suspDamping * (cfg.suspMult ?? 1.0),
      tireGripMult: cfg.tireGripMult ?? 1.0,
      finalDrive: cfg.finalDrive ?? GEARBOX.finalDrive,
    };
  }

  reset(pose = {}) {
    // World pose (x=East, z=North/Forward, y=Up, yaw=rad CCW from +Z)
    this.x = pose.x ?? 0;
    this.y = pose.y ?? 0;
    this.z = pose.z ?? 0;
    this.yaw = pose.yaw ?? 0;

    // Body-frame velocities: vx = forward, vy = left/lateral, vyaw = yaw rate [rad/s]
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.vyaw = 0;

    // Accelerations for weight transfer & telemetry
    this.ax = 0;
    this.ay = 0;

    // Body pitch/roll/heave & 4-corner suspension state [FL, FR, RL, RR]
    this.pitch = 0;
    this.roll = 0;
    this.bodyHeave = 0;
    this.suspComp = [0.075, 0.075, 0.066, 0.066];
    this.suspVel = [0, 0, 0, 0];
    this.fz = [3250, 3250, 2780, 2780];
    this.airborne = false;
    this._wasAirborne = false;
    this._lastImpactVz = 0;
    this.landingImpact = 0;
    this._autoRevHold = 0;
    this.chassisDamage = 0; // 0..1 accumulated hard-impact chassis/alignment wear (repaired in Service Park)

    // Drivetrain state (gearIndex: 0=R, 1=N, 2=1st .. 6=5th)
    this.gearIndex = 2; // Start in 1st gear ready on stage
    this.shiftTimer = 0;
    this.pendingGear = null;
    this.rpm = ENGINE.idleRpm;
    this.clutch = 0;

    // 4 wheel angular velocities [FL, FR, RL, RR] (rad/s) & telemetry
    this.wheelOmega = [0, 0, 0, 0];
    this.wheelSlip = [0, 0, 0, 0];
    this.wheelAlpha = [0, 0, 0, 0];
    this.wheelSteer = 0;

    this.lastEngine = this.engine.step(this.rpm, 0, 1 / 60);
  }

  setSurface(name) {
    if (SURFACES[name]) this.surfaceName = name;
  }

  repair() {
    this.engine.repair();
    this.chassisDamage = 0;
  }

  get gearName() {
    return GEARBOX.names[this.gearIndex];
  }

  get gearRatio() {
    return GEARBOX.ratios[this.gearIndex];
  }

  shiftUp() {
    if (this.shiftTimer > 0 || this.gearIndex >= GEARBOX.ratios.length - 1) return false;
    this.pendingGear = this.gearIndex + 1;
    this.shiftTimer = GEARBOX.shiftTime;
    return true;
  }

  shiftDown() {
    if (this.shiftTimer > 0 || this.gearIndex <= 0) return false;
    // Prevent shifting into reverse while moving forward > 2 m/s
    if (this.gearIndex === 2 && this.vx > 2.0) return false;
    this.pendingGear = this.gearIndex - 1;
    this.shiftTimer = GEARBOX.shiftTime;
    return true;
  }

  setGear(gearIdx) {
    this.gearIndex = clamp(Math.round(gearIdx), 0, GEARBOX.ratios.length - 1);
    this.shiftTimer = 0;
    this.pendingGear = null;
  }

  /**
   * Advances vehicle + coupled Heywood engine physics by dt [s].
   * @param {Object} input { throttle: 0..1, brake: 0..1, steer: -1..1, handbrake: 0..1, clutchPedal?: 0..1 }
   * @param {number} dt Time step in seconds (e.g. 1/60)
   * @param {Object} ground { height?: number, slopeX?: number, slopeZ?: number, surface?: string }
   */
  step(input, dt = 1 / 60, ground = null) {
    const safeDt = clamp(dt, 1e-4, 0.05);
    const launchHold = Boolean(input.launchHold);
    let throttleIn = clamp(input.throttle ?? 0, 0, 1);
    let brakeIn = launchHold ? 0 : clamp(input.brake ?? 0, 0, 1);
    const steerIn = launchHold ? 0 : clamp(input.steer ?? 0, -1, 1);
    const handbrakeIn = launchHold ? 0 : clamp(input.handbrake ?? 0, 0, 1);
    const surf = SURFACES[ground?.surface ?? this.surfaceName] ?? SURFACES.gravel;
    this.landingImpact = 0;

    // Sequential shift timer, flat-shift cut & WRC Auto-Shift (never shifts to Reverse during launchHold!)
    let shifting = false;
    if (launchHold) {
      this.gearIndex = 2; // Always ready in 1st gear on start line
      this.shiftTimer = 0;
      this.pendingGear = null;
      this._autoRevHold = 0;
    } else if (this.shiftTimer > 0) {
      shifting = true;
      this.shiftTimer -= safeDt;
      if (this.shiftTimer <= 0) {
        this.shiftTimer = 0;
        if (this.pendingGear !== null) {
          this.gearIndex = this.pendingGear;
          this.pendingGear = null;
        }
      }
    } else if (this.autoShift) {
      const engineRedline = this.ecu.spec?.engine?.redlineRpm ?? 7800;
      const upshiftRpm = Math.min(engineRedline - 150, (this.ecu.revLimiter.softCutRpm ?? 7800) - 200);
      if (this.gearIndex >= 2) {
        if (this.rpm > upshiftRpm && this.gearIndex < 6 && throttleIn > 0.3) this.shiftUp();
        else if (this.rpm < 3100 && this.gearIndex > 2) this.shiftDown();
        // Auto Brake-to-Reverse ONLY when driver actively holds brake at standstill
        if (this.gearIndex === 2 && this.vx < 0.25 && brakeIn > 0.45 && throttleIn < 0.05 && handbrakeIn < 0.2) {
          this._autoRevHold += safeDt;
          if (this._autoRevHold > 0.40) {
            this.gearIndex = 0; // Reverse
            this._autoRevHold = 0;
          }
        } else {
          this._autoRevHold = 0;
        }
      } else if (this.gearIndex === 0) {
        if (throttleIn > 0.12 && this.vx > -0.6) {
          this.gearIndex = 2; // Back to 1st
        } else {
          const revDrive = brakeIn;
          brakeIn = throttleIn;
          throttleIn = revDrive;
        }
      }
    }

    // Effective engine throttle (cut during upshift, exact rev-matched blip on downshift, smooth idle controller)
    const isUpshiftCut = shifting && this.pendingGear !== null && this.pendingGear > this.gearIndex;
    const isDownshiftBlip = shifting && this.pendingGear !== null && this.pendingGear < this.gearIndex;
    let blipThrottle = 0.35;
    if (isDownshiftBlip && this.pendingGear >= 2) {
      const nextRatio = Math.abs(GEARBOX.ratios[this.pendingGear] * this.spec.finalDrive);
      const wheelAvg = 0.25 * (this.wheelOmega[0] + this.wheelOmega[1] + this.wheelOmega[2] + this.wheelOmega[3]);
      const targetRpm = (Math.abs(wheelAvg) * nextRatio * 60) / (2 * Math.PI);
      const rpmDeficit = Math.max(0, targetRpm - this.rpm);
      blipThrottle = clamp(0.18 + rpmDeficit / 2400, 0.20, 0.72);
    }
    let effThrottle = isUpshiftCut ? 0 : (isDownshiftBlip ? Math.max(throttleIn, blipThrottle) : throttleIn);
    if (effThrottle < 0.03 && this.rpm < ENGINE.idleRpm + 50 && !this.ecu.als.enabled) {
      effThrottle = clamp((ENGINE.idleRpm + 30 - this.rpm) / 2200, 0, 0.055);
    }

    // Step real Heywood 0D thermodynamic engine + turbo once per frame (with ram-air IC speed)
    const airSpeedMs = Math.hypot(this.vx, this.vy);
    const eng = this.engine.step(this.rpm, effThrottle, safeDt, airSpeedMs);
    this.lastEngine = eng;

    // Speed-sensitive steering lock + TRUE pneumatic-trail caster self-alignment (+slipRad!)
    // Enhanced countersteer feel: naturally catches 10-25 deg rally drifts while sharpening crisp apex turn-in.
    const maxSteerAtSpeed = VEHICLE_SPEC.maxSteerRad / (1 + 0.023 * airSpeedMs);
    const slipRad = airSpeedMs > 2.2 ? Math.atan2(this.vy, Math.abs(this.vx) + 1.4) : 0;
    const isAsphalt = surf.name === 'tarmac' || surf.name === 'wet_tarmac';
    const casterGain = isAsphalt ? 0.30 : 0.46;
    const casterAssist = clamp(slipRad * casterGain * (1 - 0.42 * Math.abs(steerIn)), -0.28, 0.28);
    const steerTarget = clamp(steerIn * maxSteerAtSpeed + casterAssist, -VEHICLE_SPEC.maxSteerRad, VEHICLE_SPEC.maxSteerRad);
    const rackSpeed = Math.abs(steerIn) > 0.05 ? 15.5 : 22.0;
    this.wheelSteer += (steerTarget - this.wheelSteer) * clamp(safeDt * rackSpeed, 0, 1);

    // Sub-step chassis + wheel + differential ODEs (8 substeps = 480 Hz + tire relaxation for rock-solid stability)
    const subSteps = 8;
    const h = safeDt / subSteps;
    const g = 9.81;
    const {
      mass, wheelbase, cgFront, cgRear, track, cgHeight, yawInertia,
      wheelRadius, wheelInertia, aeroArea, aeroCd, aeroCl, aeroFrontSplit, airDensity,
      brakeMaxTorque, brakeBiasFront, handbrakeTorque, rollStiffFront, tireGripMult, finalDrive,
    } = this.spec;

    const totalRatio = this.gearRatio * finalDrive;
    const inGear = Math.abs(totalRatio) > 0.01 && !shifting && !launchHold;

    for (let s = 0; s < subSteps; s++) {
      // 1. Vertical ground contact & true WRC coilover droop (NEVER phantom-hops on fast undulations!)
      // Real rally suspension droops ~16 cm to keep all 4 tires planted over fast hills & station seams;
      // ballistic airborne state triggers ONLY on genuine steep jump crests where clearance > 0.16 m!
      const groundH = ground?.height ?? 0;
      const isOffRoad = Boolean(ground?.offRoad);
      const yBallistic = this.y + this.vz * h - 0.5 * g * h * h;
      const droopThreshold = this.airborne ? 0.03 : 0.16;

      if (!isOffRoad && yBallistic > groundH + droopThreshold) {
        this.airborne = true;
        this._wasAirborne = true;
        this.y = yBallistic;
        this.vz -= g * h;
      } else {
        if (this._wasAirborne && this.vz < -0.7) {
          const imp = clamp((-this.vz - 0.35) * 0.62, 0, 3.6);
          for (let i = 0; i < 4; i++) this.suspVel[i] += imp;
          this._lastImpactVz = -this.vz;
          this.landingImpact = Math.max(this.landingImpact, clamp((-this.vz - 0.7) / 5.5, 0.1, 1.0));
        }
        this._wasAirborne = false;
        this.airborne = false;
        // Only build upward crest launch velocity on genuine steep climbs (> 0.08 rad ~4.6 deg) at high speed;
        // smooth gently so gentle rolling hills at 150+ km/h stay 100% planted with full steering grip!
        const slopeFwd = ground?.slopeForward ?? 0;
        const targetVz = (!isOffRoad && slopeFwd > 0.08 && this.vx > 14)
          ? clamp(this.vx * Math.sin(slopeFwd), 0, 6.2)
          : 0;
        this.vz += (targetVz - this.vz) * clamp(h * 18, 0, 1);
        this.y = isOffRoad ? this.y + (groundH - this.y) * clamp(h * 28, 0, 1) : groundH;
        if (this.y < groundH) this.y = groundH;
      }

      if (launchHold) {
        // Hold chassis motionless on start line; calm ECU idle regulation when off-throttle, free-rev when pressing gas
        const omegaCrank = (this.rpm * 2 * Math.PI) / 60;
        const omegaIdle = (ENGINE.idleRpm * 2 * Math.PI) / 60;
        const idleRegTorque = throttleIn < 0.03 ? (omegaIdle - omegaCrank) * 0.95 : 0;
        const dOmega = (eng.torqueNm + idleRegTorque - (omegaCrank - omegaIdle) * 0.08) / ENGINE.crankInertia;
        this.rpm = (clamp(omegaCrank + dOmega * h, (850 * 2 * Math.PI) / 60, ((this.ecu.revLimiter.hardCutRpm ?? 8200) * 2 * Math.PI) / 60) * 60) / (2 * Math.PI);
        this.vx = this.vy = this.vyaw = this.ax = this.ay = 0;
        this.wheelOmega.fill(0);
        this.wheelSlip.fill(0);
        this.clutch = 0;
        continue;
      }

      // 2. Aerodynamic drag & downforce
      const vSq = this.vx * this.vx + this.vy * this.vy;
      const speed = Math.sqrt(vSq);
      const qAero = 0.5 * airDensity * aeroArea * vSq;
      const fDrag = qAero * aeroCd;
      const fDown = qAero * aeroCl;

      // 3. 4-Corner Dynamic Vertical Loads (static + aero + longitudinal & lateral transfer)
      if (this.airborne) {
        this.fz[0] = this.fz[1] = this.fz[2] = this.fz[3] = 0;
      } else {
        const staticFront = mass * g * (cgRear / wheelbase) + fDown * aeroFrontSplit;
        const staticRear = mass * g * (cgFront / wheelbase) + fDown * (1 - aeroFrontSplit);
        const dFzLong = (mass * this.ax * cgHeight) / wheelbase;
        const fzFrontAxle = Math.max(200, staticFront - dFzLong);
        const fzRearAxle = Math.max(200, staticRear + dFzLong);

        const dFzLatTot = (mass * this.ay * cgHeight) / track;
        const dFzLatF = dFzLatTot * rollStiffFront;
        const dFzLatR = dFzLatTot * (1 - rollStiffFront);

        // Positive vy/ay is left -> right wheels load up
        this.fz[0] = Math.max(80, 0.5 * fzFrontAxle - dFzLatF); // FL
        this.fz[1] = Math.max(80, 0.5 * fzFrontAxle + dFzLatF); // FR
        this.fz[2] = Math.max(80, 0.5 * fzRearAxle - dFzLatR);  // RL
        this.fz[3] = Math.max(80, 0.5 * fzRearAxle + dFzLatR);  // RR
      }

      // 4. Clutch engagement & AWD Differential Torque Distribution
      const omegaFront = 0.5 * (this.wheelOmega[0] + this.wheelOmega[1]);
      const omegaRear = 0.5 * (this.wheelOmega[2] + this.wheelOmega[3]);
      // WRC hydraulic center diff decouples cleanly when handbrake is pulled
      const centerCoupled = 1 - handbrakeIn;
      const omegaProp = centerCoupled > 0.1
        ? this.diff.centerBiasFront * omegaFront + (1 - this.diff.centerBiasFront) * omegaRear
        : omegaFront;

      const pedalClutch = clamp(input.clutchPedal ?? 0, 0, 1);
      // Automatic WRC anti-stall & launch clutch modulation:
      // Fully disengages when braking to a stop without throttle; bites smoothly on launch.
      const drivenRpm = (Math.abs(omegaProp * totalRatio) * 60) / (2 * Math.PI);
      let launchSlip = 0;
      if (inGear) {
        if (throttleIn < 0.05 && drivenRpm < 1350 && (brakeIn > 0.15 || drivenRpm < 950)) {
          launchSlip = 0;
        } else {
          launchSlip = clamp(drivenRpm / 1900, 0.85 * throttleIn, 1.0);
        }
      }
      this.clutch = inGear ? (1 - pedalClutch) * launchSlip : 0;

      const omegaCrank = (this.rpm * 2 * Math.PI) / 60;
      const omegaDriven = omegaProp * totalRatio;

      // Pronounced off-throttle engine + AWD driveline overrun braking on the engine side:
      // Smoothly decelerates wheels & crank together, pitching weight onto the front axle (dFzLong < 0)
      // for crisp, predictable lift-off turn-in without numerical driveline oscillation!
      const isLiftOff = inGear && this.clutch > 0.35 && throttleIn < 0.15 && this.vx > 2.5 && totalRatio > 0 && !this.ecu.als.enabled;
      let tEngineEff = eng.torqueNm;
      if (isLiftOff) {
        const liftFrac = clamp((0.15 - throttleIn) / 0.15, 0, 1);
        const rpmFrac = clamp((this.rpm - 1100) / 5500, 0.15, 1.25);
        tEngineEff -= (42 + 78 * rpmFrac) * liftFrac;
      }

      // Torque transmitted across clutch (unconditionally stable implicit-damped coupling across all gears!)
      let tClutch = 0;
      if (inGear && this.clutch > 0.01) {
        const slipOmega = omegaCrank - omegaDriven;
        const kRaw = 12.0 * this.clutch;
        const invInertiaEff = (1 / ENGINE.crankInertia) + (totalRatio * totalRatio * GEARBOX.efficiency) / (4 * wheelInertia);
        const kStable = kRaw / (1 + kRaw * h * invInertiaEff);
        tClutch = clamp(tEngineEff * this.clutch + slipOmega * kStable, -750, 950);
      }

      // Update crankshaft RPM from net effective engine - clutch torque
      const dOmegaCrank = (tEngineEff - tClutch) / ENGINE.crankInertia;
      const nextOmegaCrank = clamp(omegaCrank + dOmegaCrank * h, (750 * 2 * Math.PI) / 60, (9200 * 2 * Math.PI) / 60);
      this.rpm = (nextOmegaCrank * 60) / (2 * Math.PI);

      // Total torque at center differential output
      const tDriveline = tClutch * totalRatio * GEARBOX.efficiency;

      // Center differential torque split + active throttle-progressive 1.5-way ramp locking torque
      // On power: planted AWD traction that tightens gently under high throttle for composed corner exits;
      // on lift-off coast: rear-biased engine-braking drag frees front lateral bite for sharp apex rotation.
      const isCoasting = tDriveline < -20;
      const frontFrac = centerCoupled > 0.1
        ? (isCoasting ? 0.32 : this.diff.centerBiasFront)
        : 1.0;
      const rearFrac = centerCoupled > 0.1 ? (1 - frontFrac) : 0.0;
      const centerActiveLock = isCoasting ? 0.50 : (0.88 + 0.28 * throttleIn);
      const tCenterLock = centerCoupled * this.diff.centerLock * centerActiveLock * 460 * clamp(omegaRear - omegaFront, -25, 25);
      const tAxleFront = tDriveline * frontFrac + tCenterLock;
      const tAxleRear = tDriveline * rearFrac - tCenterLock;

      // Front & Rear 1.5-Way Limited-Slip Differentials (freer coast ramp aids crisp lift-off turn-in,
      // firmer power ramp stabilizes acceleration out of corners)
      const rearCoastScale = isCoasting ? 0.42 : 1.0;
      const tFrontLock = this.diff.frontLock * 340 * clamp(this.wheelOmega[1] - this.wheelOmega[0], -20, 20);
      const tRearLock = this.diff.rearLock * rearCoastScale * 380 * clamp(this.wheelOmega[3] - this.wheelOmega[2], -20, 20);

      const tDrive = [
        0.5 * tAxleFront + tFrontLock,
        0.5 * tAxleFront - tFrontLock,
        0.5 * tAxleRear + tRearLock,
        0.5 * tAxleRear - tRearLock,
      ];

      // 5. Tire Forces & Wheel Rotational Integration (4 corners)
      const halfT = 0.5 * track;
      const corners = [
        { rx: cgFront, ry: halfT, steer: this.wheelSteer, isRear: false },  // FL
        { rx: cgFront, ry: -halfT, steer: this.wheelSteer, isRear: false }, // FR
        { rx: -cgRear, ry: halfT, steer: 0, isRear: true },                 // RL
        { rx: -cgRear, ry: -halfT, steer: 0, isRear: true },                // RR
      ];

      let sumFx = 0;
      let sumFy = 0;
      let sumMz = 0;

      for (let i = 0; i < 4; i++) {
        const c = corners[i];
        // Corner velocity in body frame (yaw CCW -> v_x_i = vx - vyaw*ry, v_y_i = vy + vyaw*rx)
        const vbx = this.vx - this.vyaw * c.ry;
        const vby = this.vy + this.vyaw * c.rx;

        // Rotate into wheel frame
        const cs = Math.cos(c.steer);
        const sn = Math.sin(c.steer);
        const vwx = vbx * cs + vby * sn;
        const vwy = -vbx * sn + vby * cs;

        // Longitudinal slip kappa & slip angle alpha with physical pneumatic tire relaxation length (Pacejka Ch. 7)
        const vWheelLong = this.wheelOmega[i] * wheelRadius;
        const vDenom = Math.max(Math.abs(vwx), Math.abs(vWheelLong), 1.2);
        const kappaRaw = clamp((vWheelLong - vwx) / vDenom, -1.5, 1.5);
        const alphaRaw = Math.atan2(vwy, Math.max(Math.abs(vwx), 1.5));
        const relaxRate = Math.max(Math.abs(vwx), 6.0) / 0.20; // sigma = 0.20 m carcass relaxation length
        const relaxBlend = clamp(h * relaxRate, 0.12, 1.0);
        const kappa = this.wheelSlip[i] + (kappaRaw - this.wheelSlip[i]) * relaxBlend;
        const alpha = this.wheelAlpha[i] + (alphaRaw - this.wheelAlpha[i]) * relaxBlend;

        // Per-wheel verge / snowbank surface transition: wheels off the road lose grip & gain drag,
        // creating genuine asymmetric tug in the steering wheel when cutting a corner too deep!
        const wheelIsOff = Array.isArray(ground?.wheelOffRoad) ? Boolean(ground.wheelOffRoad[i]) : false;
        const cornerGripMult = wheelIsOff
          ? tireGripMult * (surf.name === 'snow' ? 0.62 : 0.74)
          : tireGripMult * (1 - 0.10 * this.chassisDamage);
        const tire = computeTireForce(kappa, alpha, this.fz[i], surf, cornerGripMult);
        this.wheelSlip[i] = kappa;
        this.wheelAlpha[i] = alpha;

        // Brake + Handbrake + Rolling Resistance (implicit Coulomb clamping: can arrest spin, never reverse it)
        const tBrakeMag = brakeIn * brakeMaxTorque * (c.isRear ? (1 - brakeBiasFront) : brakeBiasFront)
          + (c.isRear ? handbrakeIn * handbrakeTorque : 0);
        const cornerRollRes = surf.rollRes + (wheelIsOff ? (surf.name === 'snow' ? 0.095 : 0.072) : 0);
        const tRollMag = cornerRollRes * this.fz[i] * wheelRadius;

        const omegaFree = this.wheelOmega[i] + ((tDrive[i] - tire.fx * wheelRadius) / wheelInertia) * h;
        const maxBrakeDelta = ((tBrakeMag + tRollMag) / wheelInertia) * h;
        if (Math.abs(omegaFree) <= maxBrakeDelta) {
          this.wheelOmega[i] = 0;
        } else {
          this.wheelOmega[i] = clamp(omegaFree - Math.sign(omegaFree) * maxBrakeDelta, -120, 260);
        }

        // Rotate tire force back to body frame (+ direct ditch/snowbank soil-plowing drag on off-road corners!)
        const fVergePlow = (wheelIsOff && Math.abs(vwx) > 1.0)
          ? -Math.sign(vwx) * this.fz[i] * (surf.name === 'snow' ? 0.24 : 0.18)
          : 0;
        const fbx = (tire.fx + fVergePlow) * cs - tire.fy * sn;
        const fby = (tire.fx + fVergePlow) * sn + tire.fy * cs;
        sumFx += fbx;
        sumFy += fby;
        sumMz += c.rx * fby - c.ry * fbx;
      }

      // Add aerodynamic drag & road slope gravity projection
      if (speed > 0.05) {
        sumFx -= fDrag * (this.vx / speed);
        sumFy -= fDrag * (this.vy / speed);
      }
      if (ground?.slopeForward) sumFx -= mass * g * Math.sin(ground.slopeForward);
      if (ground?.slopeRight) sumFy -= mass * g * Math.sin(ground.slopeRight);

      // 6. Integrate body linear & yaw dynamics (including Coriolis cross-terms)
      const axBody = sumFx / mass;
      const ayBody = sumFy / mass;
      this.ax = axBody;
      this.ay = ayBody;

      const dvx = axBody + this.vy * this.vyaw;
      const dvy = ayBody - this.vx * this.vyaw;
      // Progressive rally stability damping: lets crisp lift-off, trail-braking & handbrake hairpin flicks flow,
      // while firmly arresting uncontrolled high-angle spinouts (>18 deg) for planted corner exits.
      const absSlipAngle = speed > 3.5 ? Math.abs(Math.atan2(this.vy, Math.abs(this.vx) + 1.0)) : 0;
      const baseYawDamp = ((surf.name === 'tarmac' || surf.name === 'wet_tarmac') ? 245 : 415) * (1 - 0.72 * handbrakeIn);
      const excessSlip = Math.max(0, absSlipAngle - 0.31); // kicks in progressively above ~18 deg
      const antiSpinGain = 1 + excessSlip * 4.0 * (1 - 0.65 * handbrakeIn);
      const yawDamp = speed > 3.5 ? -this.vyaw * baseYawDamp * antiSpinGain : 0;
      // Lift-off + Trail-Braking nose-bite rotation couple coupled strictly to genuine forward weight transfer
      // (fades out if front wheels lock under panic braking >0.85 so threshold trail-braking feels authentic!)
      const isTrailBraking = !this.airborne && brakeIn > 0.05 && brakeIn < 0.85 && handbrakeIn < 0.2 && speed > 6 && Math.abs(this.wheelSteer) > 0.02;
      const trailWindow = isTrailBraking ? Math.sin(clamp((brakeIn - 0.05) / 0.80, 0, 1) * Math.PI) : 0;
      const liftTurnIn = (isLiftOff && !this.airborne && speed > 6 && Math.abs(this.wheelSteer) > 0.02)
        ? this.wheelSteer * clamp(-this.ax / 2.2, 0, 1.2) * 7400
        : 0;
      const trailTurnIn = isTrailBraking
        ? this.wheelSteer * clamp(-this.ax / 4.5, 0, 1.25) * 4200 * trailWindow
        : 0;
      const dvyaw = (sumMz + yawDamp + liftTurnIn + trailTurnIn) / yawInertia;

      this.vx += dvx * h;
      this.vy += dvy * h;
      this.vyaw += dvyaw * h;

      // Low-speed lateral/yaw damping when nearly stationary
      if (Math.hypot(this.vx, this.vy) < 0.25 && throttleIn < 0.02) {
        this.vx *= Math.max(0, 1 - 12 * h);
        this.vy *= Math.max(0, 1 - 16 * h);
        this.vyaw *= Math.max(0, 1 - 16 * h);
      }

      // Advance world position & heading (+Z forward when yaw = 0, +X left/east per CCW yaw)
      this.yaw += this.vyaw * h;
      const cy = Math.cos(this.yaw);
      const sy = Math.sin(this.yaw);
      const vWorldX = this.vx * sy + this.vy * cy;
      const vWorldZ = this.vx * cy - this.vy * sy;
      this.x += vWorldX * h;
      this.z += vWorldZ * h;

      // 4-Corner asymmetric WRC coilover spring-damper integration + progressive rubber bump-stops
      const { suspStiffness, suspDamping, suspTravel } = this.spec;
      const cornerMass = mass * 0.25;
      const roughSurface = surf.name === 'gravel' || surf.name === 'mud';
      const gravelBump = (!this.airborne && roughSurface && speed > 4)
        ? Math.sin(this.x * 1.9 + this.z * 2.3) * (surf.name === 'mud' ? 0.011 : 0.008) * clamp(speed / 25, 0, 1)
        : 0;
      const bumpStopStart = suspTravel * 0.78;
      for (let i = 0; i < 4; i++) {
        const targetComp = this.airborne ? -0.09 : clamp(this.fz[i] / suspStiffness + (i % 2 ? gravelBump : -gravelBump), -0.06, suspTravel);
        const compExcess = Math.max(0, this.suspComp[i] - bumpStopStart);
        const fBumpStop = compExcess > 0 ? -suspStiffness * 3.2 * compExcess : 0;
        const fSpring = suspStiffness * (targetComp - this.suspComp[i]) + fBumpStop;
        // Asymmetric rally valving: softer bump compression (0.82x) absorbs impacts, firmer rebound (1.30x) kills pogo!
        const dampRate = this.suspVel[i] >= 0 ? suspDamping * 0.82 : suspDamping * 1.30;
        const fDamp = -dampRate * this.suspVel[i];
        this.suspVel[i] += ((fSpring + fDamp) / cornerMass) * h;
        this.suspComp[i] = clamp(this.suspComp[i] + this.suspVel[i] * h, -0.10, suspTravel);
      }
      const frontAvg = 0.5 * (this.suspComp[0] + this.suspComp[1]);
      const rearAvg = 0.5 * (this.suspComp[2] + this.suspComp[3]);
      const leftAvg = 0.5 * (this.suspComp[0] + this.suspComp[2]);
      const rightAvg = 0.5 * (this.suspComp[1] + this.suspComp[3]);
      const staticComp = (mass * g * 0.25) / suspStiffness;
      this.bodyHeave = clamp(staticComp - 0.5 * (frontAvg + rearAvg), -0.06, 0.065);
      // Positive pitch = nose down; positive roll = left up / right down
      this.pitch = clamp((frontAvg - rearAvg) / wheelbase, -0.09, 0.09);
      this.roll = clamp((rightAvg - leftAvg) / track, -0.10, 0.10);
    }

    return this.getTelemetry();
  }

  /**
   * Physical rigid-body collision response against tree trunks, boulders, barriers & guardrails.
   * Pushes chassis cleanly out along outward unit normal (nx, nz), resolves glancing vs head-on impact
   * with realistic deflection, yaw spin & speed absorption (never launches skyward or creates NaN).
   * @param {number} nx Outward unit normal X (pointing from obstacle toward car)
   * @param {number} nz Outward unit normal Z
   * @param {number} penetration Overlap distance [m] (> 0)
   * @param {number} stiffness Restitution/hardness factor (0.2 = soft bush/snowbank, 0.9 = rock/tree)
   */
  applyObstacleCollision(nx, nz, penetration, stiffness = 0.78) {
    if (!Number.isFinite(nx) || !Number.isFinite(nz) || !Number.isFinite(penetration) || penetration <= 0) {
      return { hit: false, impactSpeed: 0, severity: 0 };
    }
    const nLen = Math.hypot(nx, nz);
    if (nLen < 1e-5) return { hit: false, impactSpeed: 0, severity: 0 };
    const ux = nx / nLen;
    const uz = nz / nLen;

    // 1. Positional separation (clamped so car never teleports)
    const push = Math.min(penetration + 0.04, 1.4);
    this.x += ux * push;
    this.z += uz * push;
    this.vz = Math.min(this.vz, 0); // Never launch car skyward on impact

    // 2. Transform body velocity to world velocity (+Z forward when yaw = 0, +X left)
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const vWorldX = this.vx * sy + this.vy * cy;
    const vWorldZ = this.vx * cy - this.vy * sy;

    const vn = vWorldX * ux + vWorldZ * uz; // < 0 means moving into obstacle
    if (vn >= 0) {
      return { hit: true, impactSpeed: 0, severity: 0 };
    }

    const impactSpeed = -vn;
    const hardness = clamp(stiffness, 0.15, 1.0);
    const restitution = 0.12 + 0.14 * hardness;
    const tangDamp = clamp(1 - (0.14 + 0.22 * hardness) * clamp(impactSpeed / 18, 0.2, 1), 0.45, 0.92);

    // Split into normal & tangential components
    const tx = -uz;
    const tz = ux;
    const vt = vWorldX * tx + vWorldZ * tz;

    const newVn = impactSpeed * restitution;
    const newVt = vt * tangDamp;
    const newWorldX = ux * newVn + tx * newVt;
    const newWorldZ = uz * newVn + tz * newVt;

    // Transform back to body frame
    this.vx = newWorldX * sy + newWorldZ * cy;
    this.vy = newWorldX * cy - newWorldZ * sy;

    // Glancing corner impacts impart realistic yaw spin proportional to cross(forward, normal)
    const forwardDotNorm = sy * ux + cy * uz; // -1 = head-on, 0 = side scrape
    const sideCross = sy * uz - cy * ux;
    const yawKick = clamp(sideCross * impactSpeed * (0.14 + 0.12 * hardness) * (1 - 0.5 * Math.abs(forwardDotNorm)), -2.6, 2.6);
    this.vyaw = clamp(this.vyaw * 0.65 + yawKick, -3.5, 3.5);

    // Match wheel speeds down gently on severe head-on impacts so engine doesn't surge
    const speedAfter = Math.hypot(this.vx, this.vy);
    const targetW = speedAfter / this.spec.wheelRadius;
    if (impactSpeed > 4.0) {
      for (let i = 0; i < 4; i++) {
        this.wheelOmega[i] = this.wheelOmega[i] * 0.5 + targetW * 0.5;
      }
      // Subtle suspension jolt on impact
      const jolt = clamp(impactSpeed * 0.12, 0.2, 2.2);
      for (let i = 0; i < 4; i++) this.suspVel[i] += jolt;
    }

    const severity = clamp((impactSpeed - 1.2) / 20, 0, 1);
    if (impactSpeed > 6.5 && hardness >= 0.65) {
      // Accumulate mechanical chassis & cooling damage on heavy obstacle hits (repaired in Service Park)
      const dmgAdd = clamp((impactSpeed - 6.5) * 0.0085 * hardness, 0, 0.14);
      this.chassisDamage = clamp(this.chassisDamage + dmgAdd, 0, 0.85);
    }
    return { hit: true, impactSpeed, severity, chassisDamage: this.chassisDamage };
  }

  getTelemetry() {
    const speedMs = Math.hypot(this.vx, this.vy);
    const avgSlip = (Math.abs(this.wheelSlip[0]) + Math.abs(this.wheelSlip[1]) +
      Math.abs(this.wheelSlip[2]) + Math.abs(this.wheelSlip[3])) * 0.25;
    const driftAngleDeg = speedMs > 2.0 ? (Math.atan2(this.vy, Math.abs(this.vx) + 0.5) * 180) / Math.PI : 0;

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      bodyHeave: this.bodyHeave,
      suspComp: [...this.suspComp],
      vx: this.vx,
      vy: this.vy,
      vyaw: this.vyaw,
      ax: this.ax,
      ay: this.ay,
      speedMs,
      speedKmh: speedMs * 3.6,
      driftAngleDeg,
      gearIndex: this.gearIndex,
      gearName: this.gearName,
      shifting: this.shiftTimer > 0,
      rpm: this.rpm,
      clutch: this.clutch,
      wheelOmega: [...this.wheelOmega],
      wheelSlip: [...this.wheelSlip],
      fz: [...this.fz],
      avgSlip,
      airborne: this.airborne,
      landingImpact: this.landingImpact,
      wheelSteer: this.wheelSteer,
      surface: this.surfaceName,
      cylinders: this.ecu.spec?.engine?.cylinders ?? ENGINE.cylinders,
      redlineRpm: this.ecu.spec?.engine?.redlineRpm ?? ENGINE.redlineRpm,
      chassisDamage: this.chassisDamage,
      engine: this.lastEngine,
    };
  }
}
