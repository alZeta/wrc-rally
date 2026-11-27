import { solveSteadyState, runMbtSweep } from '../engine/ecu.js';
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

    this._bindControls();
    this._syncTrimUi();
    this._renderSeriesToggles();
    this._renderEcuTab();
    this.updateHealth(0, 0);
    this.runSweep();
    window.addEventListener('resize', () => this.renderCharts());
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
    if (el.btnApplyTrim) el.btnApplyTrim.onclick = () => this.applyBenchTrimToMap();
    el.octaneSelect.onchange = () => { this.ecu.octane = Number(el.octaneSelect.value); this.runSweep(); };
    el.btnRunDyno.onclick = () => this.runSweep();
    el.btnResetMap.onclick = () => {
      this.ecu.resetMaps(); this.ecu.als.enabled = false;
      this.throttle = 1.0; this.inspectRpm = 6000;
      this.sparkTrimDeg = 0; this.lambdaOverrideActive = false;
      el.throttleSlider.value = '100'; el.throttleValue.textContent = '100%';
      el.rpmSlider.value = '6000'; el.rpmValue.textContent = '6000';
      this._syncTrimUi();
      this._renderEcuTab(); this.runSweep();
    };
    el.btnAlsTest.onclick = () => {
      this.ecu.als.enabled = true; this.inspectRpm = 5000; this.throttle = 0;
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
      root.querySelector('#als-en').onchange = (e) => { als.enabled = e.target.checked; this.runSweep(); };
      root.querySelector('#als-mode').onchange = (e) => { als.mode = Number(e.target.value); this.runSweep(); };
      root.querySelector('#kc-en').onchange = (e) => { knockControl.enabled = e.target.checked; this.runSweep(); };
      for (const [id, vid, obj, key, fmt] of [['#als-ret', '#als-ret-v', als, 'retardDeg', (v) => `${v}°`], ['#als-byp', '#als-byp-v', als, 'bypassOpening', (v) => v.toFixed(2)], ['#kc-max', '#kc-max-v', knockControl, 'maxRetardDeg', (v) => `${v}°`]]) {
        const inp = root.querySelector(id), lbl = root.querySelector(vid);
        inp.oninput = (e) => { obj[key] = Number(e.target.value); lbl.textContent = fmt(obj[key]); };
        inp.onchange = () => this.runSweep();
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
        inp.parentElement.style.background = heat(val); this.runSweep();
      };
    });
  }
}
