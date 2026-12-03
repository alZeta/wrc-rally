/**
 * Phase 3 Procedural WRC Sound Synthesizer (Pure Vanilla ES Modules + Web Audio API)
 * Zero external audio files, zero build steps, safe in headless/Node environments.
 */

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

function makeSaturationCurve(amount = 4.2, samples = 512) {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(amount);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(amount * (x + 0.08 * x * x)) / norm;
  }
  return curve;
}

function createNoiseBuffer(ctx, durationSec = 2.0) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0, last = 0; i < len; i++) {
    last = 0.85 * (Math.random() * 2 - 1) + 0.15 * last;
    data[i] = last;
  }
  return buf;
}

export class RallyAudio {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.volume = 0.75;
    this.muted = false;
    this._prevBoost = 0;
    this._bovCooldown = 0;
    this._alsTimer = 0;
    this._patterTimer = 0;
    this._noiseBuffer = null;
    this._stoppables = [];
    this.cockpitFilter = null;
    this.whineOsc = null;
    this.whineFilter = null;
    this.whineGain = null;
  }

  init() {
    if (this.initialized) return true;
    const AudioCtx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    this.ctx = ctx;
    this._noiseBuffer = createNoiseBuffer(ctx, 2.0);

    // Master chain: busGain -> cockpitFilter -> compressor -> masterGain -> destination
    this.busGain = ctx.createGain();
    this.cockpitFilter = ctx.createBiquadFilter();
    this.cockpitFilter.type = 'lowpass';
    this.cockpitFilter.frequency.setValueAtTime(18000, now);
    this.cockpitFilter.Q.setValueAtTime(0.75, now);
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.setValueAtTime(-14, now);
    this.compressor.knee.setValueAtTime(12, now);
    this.compressor.ratio.setValueAtTime(5, now);
    this.compressor.attack.setValueAtTime(0.003, now);
    this.compressor.release.setValueAtTime(0.12, now);
    this.masterGain = ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volume, now);
    this.busGain.connect(this.cockpitFilter);
    this.cockpitFilter.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // 1. 4-Cylinder WRC Engine (0.5*f1, 1*f1, 2*f1, 3*f1 orders + waveshaper + formant filter)
    this.engDrive = ctx.createGain();
    this.engDrive.gain.setValueAtTime(0.4, now);
    this.engShaper = ctx.createWaveShaper();
    this.engShaper.curve = makeSaturationCurve(4.2);
    this.engShaper.oversample = '2x';
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'bandpass';
    this.engFilter.frequency.setValueAtTime(260, now);
    this.engFilter.Q.setValueAtTime(1.4, now);
    this.engCutGain = ctx.createGain();
    this.engCutGain.gain.setValueAtTime(0.25, now);

    const makeOsc = (type, freq, level, dest) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(level, now);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      this._stoppables.push(osc);
      return osc;
    };
    this.engOsc1 = makeOsc('triangle', 40, 0.55, this.engDrive); // 1st order growl (0.5 * f1)
    this.engOsc2 = makeOsc('sawtooth', 40, 0.90, this.engDrive); // 2nd order firing (f1)
    this.engOsc4 = makeOsc('sawtooth', 40, 0.42, this.engDrive); // 4th order (2 * f1)
    this.engOsc6 = makeOsc('triangle', 40, 0.22, this.engDrive); // 6th order (3 * f1)
    this.engDrive.connect(this.engShaper);
    this.engShaper.connect(this.engFilter);
    this.engFilter.connect(this.engCutGain);
    this.engCutGain.connect(this.busGain);

    // 2. Turbocharger Spool Whine (sine + triangle whistle)
    this.turboGain = ctx.createGain();
    this.turboGain.gain.setValueAtTime(0, now);
    this.turboSine = makeOsc('sine', 950, 1.0, this.turboGain);
    this.turboTri = makeOsc('triangle', 950, 0.28, this.turboGain);
    this.turboGain.connect(this.busGain);

    // 2b. Straight-Cut Sequential Dogbox Transmission Whine (triangle -> bandpass Q=4.0 -> whineGain -> busGain)
    this.whineFilter = ctx.createBiquadFilter();
    this.whineFilter.type = 'bandpass';
    this.whineFilter.frequency.setValueAtTime(420, now);
    this.whineFilter.Q.setValueAtTime(4.0, now);
    this.whineGain = ctx.createGain();
    this.whineGain.gain.setValueAtTime(0, now);
    this.whineOsc = makeOsc('triangle', 420, 1.0, this.whineFilter);
    this.whineFilter.connect(this.whineGain);
    this.whineGain.connect(this.busGain);

    // 4. Surface Tire Scrub / Gravel Spray + Dual-Osc Tire Squeal + Off-Road Rumble
    this.tireNoise = ctx.createBufferSource();
    this.tireNoise.buffer = this._noiseBuffer;
    this.tireNoise.loop = true;
    this.tireFilter = ctx.createBiquadFilter();
    this.tireFilter.type = 'bandpass';
    this.tireFilter.frequency.setValueAtTime(900, now);
    this.tireFilter.Q.setValueAtTime(1.4, now);
    this.tireGain = ctx.createGain();
    this.tireGain.gain.setValueAtTime(0, now);
    this.tireNoise.connect(this.tireFilter);
    this.tireFilter.connect(this.tireGain);
    this.tireGain.connect(this.busGain);

    // Off-road low-mid dirt/grass rumble branch
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'bandpass';
    this.rumbleFilter.frequency.setValueAtTime(165, now);
    this.rumbleFilter.Q.setValueAtTime(0.9, now);
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.setValueAtTime(0, now);
    this.tireNoise.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain);
    this.rumbleGain.connect(this.busGain);

    // Dedicated dual-oscillator resonant tire squeal / skid screech
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.setValueAtTime(1380, now);
    this.squealFilter.Q.setValueAtTime(6.0, now);
    this.squealGain = ctx.createGain();
    this.squealGain.gain.setValueAtTime(0, now);
    this.squealOsc1 = makeOsc('sawtooth', 920, 0.55, this.squealFilter);
    this.squealOsc2 = makeOsc('triangle', 1375, 0.45, this.squealFilter);
    this.squealFilter.connect(this.squealGain);
    this.squealGain.connect(this.busGain);

    this.tireNoise.start(now);
    this._stoppables.push(this.tireNoise);

    this.initialized = true;
    return true;
  }

  async resume() {
    if (!this.init() || !this.ctx) return false;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx.state === 'running';
  }

  setVolume(v) {
    this.volume = clamp(Number.isFinite(v) ? v : 0.75, 0, 1);
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMuted(bool) {
    this.muted = Boolean(bool);
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  update(telemetry, dt = 1 / 60) {
    if (!this.initialized || !this.ctx || !telemetry || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const safeDt = clamp(dt, 1e-4, 0.1);
    const eng = telemetry.engine ?? {};
    const ecu = eng.ecu ?? {};
    const rpm = clamp(telemetry.rpm ?? 1100, 600, 9500);

    // 1. Multi-Cylinder WRC Engine (4-cyl = 2.0*N, Audi S1 E2 5-cyl = 2.5*N iconic Group B warble!)
    const cylinders = clamp(telemetry.cylinders ?? 4, 3, 8);
    const f1 = ((cylinders * 0.5) * rpm) / 60;
    this.engOsc1.frequency.setTargetAtTime(0.5 * f1, now, 0.015);
    this.engOsc2.frequency.setTargetAtTime(f1, now, 0.015);
    this.engOsc4.frequency.setTargetAtTime((cylinders === 5 ? 1.5 : 2.0) * f1, now, 0.015);
    this.engOsc6.frequency.setTargetAtTime((cylinders === 5 ? 2.5 : 3.0) * f1, now, 0.015);

    const pMaxBar = clamp(eng.pMaxBar ?? 20, 5, 160);
    const boostGauge = clamp(eng.boostBarGauge ?? 0, -0.8, 2.2);
    const loadNorm = clamp((pMaxBar - 12) / 115, 0, 1);
    const boostNorm = clamp((boostGauge + 0.5) / 2.2, 0, 1);

    this.engDrive.gain.setTargetAtTime(0.42 + 1.35 * loadNorm + 0.45 * boostNorm, now, 0.025);
    this.engFilter.frequency.setTargetAtTime(clamp(170 + f1 * 2.1 + loadNorm * 420 + boostNorm * 220, 160, 1450), now, 0.025);
    this.engFilter.Q.setTargetAtTime(1.1 + 1.4 * loadNorm, now, 0.03);

    const cutActive = Boolean(telemetry.shifting || ecu.revCut);
    const cutMod = cutActive ? (((now * 34) % 1) < 0.48 ? 0.08 : 1.15) : 1.0;
    this.engCutGain.gain.setTargetAtTime((0.22 + 0.18 * loadNorm) * cutMod, now, cutActive ? 0.005 : 0.02);

    // 2. Turbocharger Spool Whine (25k..210k rpm -> 950..7200 Hz) & Blow-off Flutter
    const turboRpm = clamp(eng.turboRpm ?? 25000, 25000, 210000);
    const turboNorm = (turboRpm - 25000) / (210000 - 25000);
    const turboFreq = 950 + turboNorm * (7200 - 950);
    const whineGain = clamp((boostGauge + 0.15) / 1.85, 0, 1) * (0.015 + 0.075 * turboNorm);
    this.turboSine.frequency.setTargetAtTime(turboFreq, now, 0.025);
    this.turboTri.frequency.setTargetAtTime(turboFreq * 1.003, now, 0.025);
    this.turboGain.gain.setTargetAtTime(whineGain, now, 0.03);

    this._bovCooldown = Math.max(0, this._bovCooldown - safeDt);
    const boostDropRate = (this._prevBoost - boostGauge) / safeDt;
    if (this._prevBoost > 0.6 && boostDropRate > 1.6 && this._bovCooldown <= 0) {
      this._triggerBovFlutter(now, clamp(this._prevBoost / 1.6, 0.4, 1.0));
      this._bovCooldown = 0.36;
    }
    this._prevBoost = boostGauge;

    // 3. Anti-Lag (ALS) Exhaust Bangs & Pops
    if (ecu.alsActive && rpm > 2600) {
      const egtNorm = clamp(((eng.egtC ?? 650) - 450) / 600, 0.15, 1.0);
      this._alsTimer -= safeDt * (4.5 + egtNorm * 9.5);
      if (this._alsTimer <= 0) {
        this._alsTimer = 0.5 + Math.random() * 0.9;
        this._triggerAlsBang(now, egtNorm);
      }
    } else {
      this._alsTimer = 0;
    }

    // 4. Surface Tire Scrub / Gravel Spray, Resonant Tire Squeal, Off-Road Rumble & Landing Thud
    if ((telemetry.landingImpact ?? 0) > 0.12) {
      this.playLandingThud(telemetry.landingImpact);
    }
    const speedMs = Math.max(0, telemetry.speedMs ?? 0);
    const avgSlip = clamp(telemetry.avgSlip ?? 0, 0, 1.5);
    const driftDeg = Math.abs(telemetry.driftAngleDeg ?? 0);
    const offRoad = Boolean(telemetry.offRoad);

    if (telemetry.airborne || speedMs < 0.8) {
      this.tireGain.gain.setTargetAtTime(0, now, 0.04);
      this.squealGain.gain.setTargetAtTime(0, now, 0.04);
      this.rumbleGain.gain.setTargetAtTime(0, now, 0.04);
    } else {
      const speedNorm = clamp(speedMs / 35, 0, 1);
      const speedFade = clamp(speedMs / 6, 0, 1);

      // Off-road heavier low-mid dirt rumble (and mud slip rumble)
      if (offRoad) {
        const dirtActivity = clamp(0.35 * speedNorm + 0.65 * clamp(avgSlip + driftDeg / 35, 0, 1), 0, 1);
        this.rumbleFilter.frequency.setTargetAtTime(145 + speedNorm * 110 + dirtActivity * 70, now, 0.035);
        this.rumbleGain.gain.setTargetAtTime((0.12 + 0.18 * dirtActivity) * speedFade, now, 0.035);
      } else if (telemetry.surface === 'mud') {
        const mudSlip = clamp(avgSlip * 1.15 + driftDeg / 32, 0, 1);
        this.rumbleFilter.frequency.setTargetAtTime(135 + speedNorm * 85 + mudSlip * 75, now, 0.035);
        this.rumbleGain.gain.setTargetAtTime((0.05 + 0.19 * mudSlip) * speedFade, now, 0.035);
      } else {
        this.rumbleGain.gain.setTargetAtTime(0, now, 0.04);
      }

      // Noise-based surface scrub / spray
      if (telemetry.surface === 'tarmac' && !offRoad) {
        const slide = clamp(avgSlip * 1.5 + (driftDeg - 4) / 28, 0, 1);
        const scrubGain = slide > 0.1 ? 0.11 * slide : 0.012 * clamp(speedMs / 30, 0, 1);
        this.tireFilter.frequency.setTargetAtTime(1120 + clamp(slide * 380 + speedMs * 3.5, 0, 480), now, 0.03);
        this.tireFilter.Q.setTargetAtTime(3.6 + slide * 2.4, now, 0.04);
        this.tireGain.gain.setTargetAtTime(scrubGain, now, 0.03);
      } else if (telemetry.surface === 'wet_tarmac' && !offRoad) {
        const activity = clamp(0.35 * speedNorm + 0.65 * clamp(avgSlip * 1.2 + driftDeg / 30, 0, 1), 0, 1);
        this.tireFilter.frequency.setTargetAtTime(1750 + speedNorm * 580 + activity * 320, now, 0.035);
        this.tireFilter.Q.setTargetAtTime(0.85, now, 0.04);
        this.tireGain.gain.setTargetAtTime((0.035 + 0.15 * activity) * speedFade, now, 0.035);
      } else if (telemetry.surface === 'mud' && !offRoad) {
        const activity = clamp(0.25 * speedNorm + 0.75 * clamp(avgSlip * 1.15 + driftDeg / 32, 0, 1), 0, 1);
        this.tireFilter.frequency.setTargetAtTime(460 + speedNorm * 220 + activity * 200, now, 0.035);
        this.tireFilter.Q.setTargetAtTime(0.9, now, 0.04);
        this.tireGain.gain.setTargetAtTime((0.045 + 0.18 * activity) * speedFade, now, 0.035);
      } else if (telemetry.surface === 'snow' && !offRoad) {
        const activity = clamp(0.2 * speedNorm + 0.8 * clamp(avgSlip + driftDeg / 35, 0, 1), 0, 1);
        this.tireFilter.frequency.setTargetAtTime(1400 + speedNorm * 650, now, 0.04);
        this.tireFilter.Q.setTargetAtTime(0.85, now, 0.04);
        this.tireGain.gain.setTargetAtTime((0.025 + 0.13 * activity) * speedFade, now, 0.04);
      } else {
        const activity = clamp(0.25 * speedNorm + 0.75 * clamp(avgSlip * 1.1 + driftDeg / 35, 0, 1), 0, 1);
        const offMult = offRoad ? 1.25 : 1.0;
        this.tireFilter.frequency.setTargetAtTime((offRoad ? 420 : 580) + speedNorm * 420 + activity * 280, now, 0.035);
        this.tireFilter.Q.setTargetAtTime(offRoad ? 0.95 : 1.15, now, 0.04);
        this.tireGain.gain.setTargetAtTime((0.04 + 0.19 * activity) * speedFade * offMult, now, 0.035);
      }

      // Dual-oscillator resonant rubber tire squeal / skid screech
      let squealLevel = 0;
      let squealBaseHz = 920;
      if (telemetry.surface === 'tarmac' && !offRoad) {
        const slide = clamp(avgSlip * 1.55 + Math.max(0, driftDeg - 3.5) / 24, 0, 1);
        if (slide > 0.08 && speedMs > 2.2) {
          squealLevel = 0.15 * Math.pow(slide, 0.85) * clamp(speedMs / 7, 0, 1);
          squealBaseHz = 860 + clamp(speedMs * 9.5 + slide * 320, 0, 720) + Math.sin(now * 28) * 16 * slide;
        }
      } else if (telemetry.surface === 'wet_tarmac' && !offRoad) {
        if ((driftDeg > 7 || avgSlip > 0.22) && speedMs > 2.5) {
          const wetSlide = clamp(Math.max((driftDeg - 7) / 22, (avgSlip - 0.22) / 0.78), 0, 1);
          squealLevel = 0.105 * Math.pow(wetSlide, 0.9) * clamp(speedMs / 7, 0, 1);
          squealBaseHz = 1040 + clamp(speedMs * 10.5 + wetSlide * 360, 0, 760) + Math.sin(now * 32) * 18 * wetSlide;
        }
      } else if (!offRoad && telemetry.surface !== 'snow' && telemetry.surface !== 'mud' && (driftDeg > 11 || avgSlip > 0.35) && speedMs > 4.0) {
        const gravelBite = clamp(Math.max((driftDeg - 11) / 26, (avgSlip - 0.35) / 0.65), 0, 1);
        squealLevel = 0.045 * gravelBite * clamp(speedMs / 10, 0, 1);
        squealBaseHz = 760 + clamp(speedMs * 7.0 + gravelBite * 220, 0, 520);
      }

      if (squealLevel > 0.001) {
        this.squealOsc1.frequency.setTargetAtTime(squealBaseHz, now, 0.025);
        this.squealOsc2.frequency.setTargetAtTime(squealBaseHz * 1.495, now, 0.025);
        this.squealFilter.frequency.setTargetAtTime(squealBaseHz * 1.35, now, 0.03);
        this.squealFilter.Q.setTargetAtTime(5.5 + clamp(squealLevel * 28, 0, 4.5), now, 0.03);
        this.squealGain.gain.setTargetAtTime(squealLevel, now, 0.025);
      } else {
        this.squealGain.gain.setTargetAtTime(0, now, 0.035);
      }
    }

    // 5. Straight-Cut Sequential Dogbox Transmission Whine
    if (this.whineOsc && this.whineFilter && this.whineGain) {
      const whineFreq = clamp(420 + speedMs * 64, 400, 3400);
      const inNeutral = telemetry.gearIndex === 1 || telemetry.gearName === 'N';
      const speedWhineNorm = clamp((speedMs - 1.2) / 36, 0, 1);
      const overrunLoad = clamp(speedMs / 16, 0, 1) * 0.42;
      const driveLoad = Math.max(loadNorm, overrunLoad);
      const shiftMult = telemetry.shifting ? 0.45 : 1.0;
      const dogboxGain = inNeutral || speedMs < 1.2 ? 0 : speedWhineNorm * (0.022 + 0.058 * driveLoad) * shiftMult;
      this.whineOsc.frequency.setTargetAtTime(whineFreq, now, 0.025);
      this.whineFilter.frequency.setTargetAtTime(whineFreq, now, 0.025);
      this.whineGain.gain.setTargetAtTime(dogboxGain, now, 0.03);
    }

    // 6. Underbody Gravel/Stone Patter (12–22 ms floorpan pings on gravel, mud, or off-road > 6 m/s)
    const isLooseSurface = offRoad || telemetry.surface === 'gravel' || telemetry.surface === 'mud';
    if (!telemetry.airborne && speedMs > 6 && isLooseSurface) {
      const slideActivity = clamp(avgSlip * 1.1 + driftDeg / 32, 0, 1);
      const speedActivity = clamp((speedMs - 6) / 30, 0.1, 1);
      const patterRate = 6 + speedActivity * 18 + slideActivity * 16;
      this._patterTimer -= safeDt * patterRate;
      if (this._patterTimer <= 0) {
        this._patterTimer = 0.45 + Math.random() * 0.9;
        this._triggerStonePatter(now, clamp(0.35 * speedActivity + 0.65 * slideActivity, 0.15, 1.0));
      }
    } else {
      this._patterTimer = 0;
    }

    // 7. 1P Cockpit Acoustic Filter (enclosed cabin lowpass)
    if (this.cockpitFilter) {
      const targetCutoff = telemetry.inCockpit === true ? 2800 : 18000;
      this.cockpitFilter.frequency.setTargetAtTime(targetCutoff, now, 0.06);
    }
  }

  playSectorChime(isFaster = true) {
    if (!this.initialized || !this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = isFaster
      ? [
          { freq: 880, start: 0.0, dur: 0.075, peak: 0.16 },
          { freq: 1320, start: 0.065, dur: 0.14, peak: 0.18 },
        ]
      : [
          { freq: 620, start: 0.0, dur: 0.085, peak: 0.14 },
          { freq: 520, start: 0.075, dur: 0.15, peak: 0.13 },
        ];
    for (const n of notes) {
      const t0 = now + n.start;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(n.peak, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + n.dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + n.dur + 0.015);
    }
  }

  playCountdownBeep(isGo = false) {
    if (!this.initialized || !this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isGo ? 1180 : 620, now);
    const dur = isGo ? 0.34 : 0.14;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isGo ? 0.24 : 0.17, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playLandingThud(intensity = 0.5) {
    if (!this.initialized || !this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const str = clamp(intensity, 0.15, 1.0);
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(105, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32 * str, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.busGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playCrashThud(intensity = 0.6) {
    if (!this.initialized || !this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const str = clamp(Number.isFinite(intensity) ? intensity : 0.6, 0.15, 1.0);

    // Low-end chassis impact punch (triangle + sine sub sweep 135 Hz -> 28 Hz over 0.18 s)
    const punchOsc = this.ctx.createOscillator();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime(135, now);
    punchOsc.frequency.exponentialRampToValueAtTime(28, now + 0.18);

    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(135, now);
    subOsc.frequency.exponentialRampToValueAtTime(28, now + 0.18);

    const punchGain = this.ctx.createGain();
    punchGain.gain.setValueAtTime(0.001, now);
    punchGain.gain.linearRampToValueAtTime(0.40 * str, now + 0.005);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    const triLevel = this.ctx.createGain();
    triLevel.gain.setValueAtTime(0.65, now);
    const subLevel = this.ctx.createGain();
    subLevel.gain.setValueAtTime(0.55, now);

    punchOsc.connect(triLevel);
    subOsc.connect(subLevel);
    triLevel.connect(punchGain);
    subLevel.connect(punchGain);
    punchGain.connect(this.busGain);

    punchOsc.start(now);
    subOsc.start(now);
    punchOsc.stop(now + 0.20);
    subOsc.stop(now + 0.20);

    // Filtered noise crunch/scrape (bandpass 420–950 Hz, 0.14–0.24 s decay scaled by intensity)
    if (this._noiseBuffer) {
      const noiseDur = 0.14 + 0.10 * str;
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      src.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(420 + 530 * str, now);
      bp.frequency.exponentialRampToValueAtTime(420, now + noiseDur);
      bp.Q.setValueAtTime(1.25, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.32 * str, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + noiseDur);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.busGain);

      src.start(now, Math.random());
      src.stop(now + noiseDur + 0.015);
    }
  }

  _runUiSound(fn) {
    if (this.muted) return;
    if (this.initialized && this.ctx && this.ctx.state === 'running') {
      fn(this.ctx.currentTime);
      return;
    }
    this.resume().then((ok) => {
      if (ok && this.ctx && !this.muted) fn(this.ctx.currentTime);
    }).catch(() => { /* no-op in headless/blocked environments */ });
  }

  playUiClick() {
    this._runUiSound((now) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.035);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.15, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.04);
    });
  }

  playUiHover() {
    this._runUiSound((now) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.045, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.022);
    });
  }

  playUiConfirm() {
    this._runUiSound((now) => {
      const notes = [
        { freq: 520, start: 0, dur: 0.09, peak: 0.14 },
        { freq: 780, start: 0.07, dur: 0.17, peak: 0.18 },
      ];
      for (const n of notes) {
        const t0 = now + n.start;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.freq, t0);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(n.peak, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + n.dur);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + n.dur + 0.015);
      }
    });
  }

  playVictoryFanfare() {
    this._runUiSound((now) => {
      const arpeggio = [
        { freq: 523.25, start: 0.00, dur: 0.14, peak: 0.14 }, // C5
        { freq: 659.25, start: 0.09, dur: 0.14, peak: 0.15 }, // E5
        { freq: 783.99, start: 0.18, dur: 0.16, peak: 0.16 }, // G5
        { freq: 1046.50, start: 0.27, dur: 0.42, peak: 0.20 }, // C6
      ];
      for (const n of arpeggio) {
        const t0 = now + n.start;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.freq, t0);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(n.peak, t0 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + n.dur);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + n.dur + 0.02);
      }
    });
  }

  _triggerBovFlutter(now, strength) {
    const ctx = this.ctx;
    const pulses = 4, spacing = 0.056, dur = pulses * spacing + 0.05;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(5.2, now);
    filter.frequency.setValueAtTime(2100, now);
    filter.frequency.exponentialRampToValueAtTime(1050, now + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    for (let i = 0; i < pulses; i++) {
      const t0 = now + i * spacing;
      gain.gain.linearRampToValueAtTime(0.18 * strength * Math.pow(0.68, i), t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + spacing * 0.92);
    }
    src.connect(filter); filter.connect(gain); gain.connect(this.busGain);
    src.start(now, Math.random());
    src.stop(now + dur);
  }

  _triggerAlsBang(now, egtNorm) {
    const ctx = this.ctx;
    const dur = 0.09 + Math.random() * 0.05;
    const amp = (0.20 + 0.25 * egtNorm) * (0.75 + 0.5 * Math.random());
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320 + Math.random() * 480, now);
    bp.Q.setValueAtTime(1.1, now);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(amp, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(bp); bp.connect(nGain); nGain.connect(this.busGain);
    src.start(now, Math.random());
    src.stop(now + dur);

    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(125 + Math.random() * 30, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.075);
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(amp * 0.85, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    thump.connect(tGain); tGain.connect(this.busGain);
    thump.start(now);
    thump.stop(now + 0.085);
  }

  _triggerStonePatter(now, intensity) {
    if (!this._noiseBuffer) return;
    const ctx = this.ctx;
    const dur = 0.012 + Math.random() * 0.010;
    const amp = (0.045 + 0.085 * intensity) * (0.65 + 0.7 * Math.random());
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer;
    src.loop = true;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800 + Math.random() * 2400, now);
    bp.Q.setValueAtTime(3.2 + Math.random() * 2.8, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.busGain);
    src.start(now, Math.random());
    src.stop(now + dur + 0.005);
  }

  dispose() {
    if (!this.initialized) return;
    for (const node of this._stoppables) {
      try { node.stop(); } catch (_) { /* already stopped */ }
      try { node.disconnect(); } catch (_) { /* ignore */ }
    }
    this._stoppables = [];
    this._patterTimer = 0;
    this.cockpitFilter = null;
    this.whineOsc = null;
    this.whineFilter = null;
    this.whineGain = null;
    try { this.ctx?.close(); } catch (_) { /* ignore */ }
    this.ctx = null;
    this.initialized = false;
  }
}
