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
      const upshiftRpm = Math.min(7450, (this.ecu.revLimiter.softCutRpm ?? 7800) - 320);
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

    // Effective engine throttle (cut during upshift, smooth idle controller near idle)
    const isUpshiftCut = shifting && this.pendingGear !== null && this.pendingGear > this.gearIndex;
    const isDownshiftBlip = shifting && this.pendingGear !== null && this.pendingGear < this.gearIndex;
    let effThrottle = isUpshiftCut ? 0 : (isDownshiftBlip ? Math.max(throttleIn, 0.35) : throttleIn);
    if (effThrottle < 0.03 && this.rpm < ENGINE.idleRpm + 50 && !this.ecu.als.enabled) {
      effThrottle = clamp((ENGINE.idleRpm + 30 - this.rpm) / 2200, 0, 0.055);
    }

    // Step real Heywood 0D thermodynamic engine + turbo once per frame (with ram-air IC speed)
    const airSpeedMs = Math.hypot(this.vx, this.vy);
    const eng = this.engine.step(this.rpm, effThrottle, safeDt, airSpeedMs);
    this.lastEngine = eng;

    // Speed-sensitive steering lock + TRUE pneumatic-trail caster self-alignment (+slipRad!)
    // Strong self-centering stabilizes corner exits so slides catch naturally without snap spinouts.
    const maxSteerAtSpeed = VEHICLE_SPEC.maxSteerRad / (1 + 0.025 * airSpeedMs);
    const slipRad = airSpeedMs > 2.5 ? Math.atan2(this.vy, Math.abs(this.vx) + 1.5) : 0;
    const casterGain = surf.name === 'tarmac' ? 0.28 : 0.42;
    const casterAssist = clamp(slipRad * casterGain * (1 - 0.45 * Math.abs(steerIn)), -0.26, 0.26);
    const steerTarget = clamp(steerIn * maxSteerAtSpeed + casterAssist, -VEHICLE_SPEC.maxSteerRad, VEHICLE_SPEC.maxSteerRad);
    const rackSpeed = Math.abs(steerIn) > 0.05 ? 14 : 20;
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
      // 1. Vertical ground contact & stable crest-jump detection (NEVER launches on off-road verge steps!)
      const groundH = ground?.height ?? 0;
      const isOffRoad = Boolean(ground?.offRoad);
      const yBallistic = this.y + this.vz * h - 0.5 * g * h * h;

      if (!isOffRoad && yBallistic > groundH + 0.035) {
        this.airborne = true;
        this._wasAirborne = true;
        this.y = yBallistic;
        this.vz -= g * h;
      } else {
        if (this._wasAirborne && this.vz < -0.5) {
          const imp = clamp(-this.vz * 0.65, 0, 4.5);
          for (let i = 0; i < 4; i++) this.suspVel[i] += imp;
          this._lastImpactVz = -this.vz;
          this.landingImpact = Math.max(this.landingImpact, clamp((-this.vz - 0.5) / 5.5, 0.1, 1.0));
        }
        this._wasAirborne = false;
        this.airborne = false;
        // Smooth vertical velocity strictly from longitudinal road slope on-road; zero launch impulse off-road
        this.vz = (!isOffRoad && ground?.slopeForward && this.vx > 8)
          ? clamp(this.vx * Math.sin(ground.slopeForward), -6.0, 5.5)
          : 0;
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

      // Center differential torque split + 1.5-way ramp locking torque
      // On power: planted 45/55 AWD pull; on lift-off coast: rear-biased engine-braking drag keeps front tires
      // 100% free for pure lateral bite while unloading & rotating the rear for crisp lift-off turn-in!
      const isCoasting = tDriveline < -20;
      const frontFrac = centerCoupled > 0.1
        ? (isCoasting ? 0.32 : this.diff.centerBiasFront)
        : 1.0;
      const rearFrac = centerCoupled > 0.1 ? (1 - frontFrac) : 0.0;
      const centerCoastScale = isCoasting ? 0.50 : 1.0;
      const tCenterLock = centerCoupled * this.diff.centerLock * centerCoastScale * 450 * clamp(omegaRear - omegaFront, -25, 25);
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

        const tire = computeTireForce(kappa, alpha, this.fz[i], surf, tireGripMult);
        this.wheelSlip[i] = kappa;
        this.wheelAlpha[i] = alpha;

        // Brake + Handbrake + Rolling Resistance (implicit Coulomb clamping: can arrest spin, never reverse it)
        const tBrakeMag = brakeIn * brakeMaxTorque * (c.isRear ? (1 - brakeBiasFront) : brakeBiasFront)
          + (c.isRear ? handbrakeIn * handbrakeTorque : 0);
        const tRollMag = surf.rollRes * this.fz[i] * wheelRadius;

        const omegaFree = this.wheelOmega[i] + ((tDrive[i] - tire.fx * wheelRadius) / wheelInertia) * h;
        const maxBrakeDelta = ((tBrakeMag + tRollMag) / wheelInertia) * h;
        if (Math.abs(omegaFree) <= maxBrakeDelta) {
          this.wheelOmega[i] = 0;
        } else {
          this.wheelOmega[i] = clamp(omegaFree - Math.sign(omegaFree) * maxBrakeDelta, -120, 260);
        }

        // Rotate tire force back to body frame
        const fbx = tire.fx * cs - tire.fy * sn;
        const fby = tire.fx * sn + tire.fy * cs;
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
      // Progressive rally stability damping: lets crisp lift-off turn-in & handbrake hairpin flicks flow,
      // while firmly arresting uncontrolled high-angle spinouts (>18 deg) for planted corner exits.
      const absSlipAngle = speed > 3.5 ? Math.abs(Math.atan2(this.vy, Math.abs(this.vx) + 1.0)) : 0;
      const baseYawDamp = (surf.name === 'tarmac' ? 240 : 420) * (1 - 0.72 * handbrakeIn);
      const excessSlip = Math.max(0, absSlipAngle - 0.30); // kicks in progressively above ~17 deg
      const antiSpinGain = 1 + excessSlip * 4.0 * (1 - 0.65 * handbrakeIn);
      const yawDamp = speed > 3.5 ? -this.vyaw * baseYawDamp * antiSpinGain : 0;
      // Lift-off / trail-braking nose-bite rotation couple coupled strictly to genuine forward weight transfer
      const liftTurnIn = (isLiftOff && !this.airborne && speed > 6 && Math.abs(this.wheelSteer) > 0.02)
        ? this.wheelSteer * clamp(-this.ax / 2.2, 0, 1.2) * 7400
        : 0;
      const dvyaw = (sumMz + yawDamp + liftTurnIn) / yawInertia;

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

      // 4-Corner spring-damper suspension integration & coupled body pitch/roll/heave
      const { suspStiffness, suspDamping, suspTravel } = this.spec;
      const cornerMass = mass * 0.25;
      const gravelBump = (!this.airborne && surf.name === 'gravel' && speed > 4)
        ? Math.sin(this.x * 1.9 + this.z * 2.3) * 0.008 * clamp(speed / 25, 0, 1)
        : 0;
      for (let i = 0; i < 4; i++) {
        const targetComp = this.airborne ? -0.09 : clamp(this.fz[i] / suspStiffness + (i % 2 ? gravelBump : -gravelBump), -0.06, suspTravel);
        const fSpring = suspStiffness * (targetComp - this.suspComp[i]);
        const fDamp = -suspDamping * this.suspVel[i];
        this.suspVel[i] += ((fSpring + fDamp) / cornerMass) * h;
        this.suspComp[i] = clamp(this.suspComp[i] + this.suspVel[i] * h, -0.10, suspTravel);
      }
      const frontAvg = 0.5 * (this.suspComp[0] + this.suspComp[1]);
      const rearAvg = 0.5 * (this.suspComp[2] + this.suspComp[3]);
      const leftAvg = 0.5 * (this.suspComp[0] + this.suspComp[2]);
      const rightAvg = 0.5 * (this.suspComp[1] + this.suspComp[3]);
      const staticComp = (mass * g * 0.25) / suspStiffness;
      this.bodyHeave = clamp(staticComp - 0.5 * (frontAvg + rearAvg), -0.14, 0.14);
      // Positive pitch = nose down; positive roll = left up / right down
      this.pitch = clamp((frontAvg - rearAvg) / wheelbase, -0.12, 0.12);
      this.roll = clamp((rightAvg - leftAvg) / track, -0.13, 0.13);
    }

    return this.getTelemetry();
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
      engine: this.lastEngine,
    };
  }
}
