/**
 * WRC Career, Rally Hub, Heywood Garage/Shop & Stage Finish Modal Controller
 * Pure Vanilla ES module using Bosch/WRC dark telemetry styling.
 */

import { STAGES, CARS, ENGINES, UPGRADE_PARTS, PART_CATEGORIES, DIVISIONS, SIMPLE_UPGRADES, hasStageGhost } from '../game/career.js';

const SURFACE_BADGE = {
  'GRUS': 'color:var(--amber);background:rgba(250,204,21,.15);border-color:rgba(250,204,21,.45);',
  'SNÖ & IS': 'color:var(--cyan);background:rgba(0,212,255,.15);border-color:rgba(0,212,255,.45);',
  'ASFALT': 'color:#cbd5e1;background:rgba(148,163,184,.18);border-color:rgba(148,163,184,.45);',
  'BERG-GRUS': 'color:var(--orange);background:rgba(255,90,31,.16);border-color:rgba(255,90,31,.48);',
  'LERA & SAVANN': 'color:#fb923c;background:rgba(234,88,12,.18);border-color:rgba(234,88,12,.48);',
  'VÅT ASFALT': 'color:#60a5fa;background:rgba(59,130,246,.18);border-color:rgba(59,130,246,.48);',
  'KANJON-GRUS': 'color:#f59e0b;background:rgba(245,158,11,.16);border-color:rgba(245,158,11,.46);',
  'KUST-GRUS': 'color:#34d399;background:rgba(16,185,129,.16);border-color:rgba(16,185,129,.45);',
};
const MEDAL_META = {
  gold: { icon: '🥇 GULD', color: 'var(--amber)' },
  silver: { icon: '🥈 SILVER', color: '#cbd5e1' },
  bronze: { icon: '🥉 BRONS', color: '#f97316' },
  none: { icon: '🏁 MÅLGÅNG', color: 'var(--cyan)' },
};

const fmtEur = (n) => `€ ${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
const fmtTime = (sec) => {
  if (!Number.isFinite(sec)) return '--:--.-';
  const m = Math.floor(sec / 60), s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${s}`;
};

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById('career-ui-styles')) return;
  const st = document.createElement('style');
  st.id = 'career-ui-styles';
  st.textContent = `.c-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;background:var(--panel);border:1px solid var(--border);border-left:3px solid var(--orange);border-radius:6px;padding:12px 14px;margin-bottom:12px}
.c-specs{display:flex;flex-wrap:wrap;gap:10px;font-family:var(--mono);font-size:11px;color:var(--muted)}.c-specs b{color:var(--text)}
.c-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.c-grid-auto{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:10px}
.c-card{background:var(--panel);border:1px solid var(--border);border-radius:6px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;justify-content:space-between}
.c-card.equipped{border-color:var(--cyan);box-shadow:inset 0 0 0 1px rgba(0,212,255,.22)}.c-card.selected{border-color:var(--orange)}
.c-hdr{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.c-title{font-size:14px;font-weight:800;letter-spacing:.02em}
.c-sub{font-family:var(--mono);font-size:11px;color:var(--muted)}.c-desc{font-size:12px;color:var(--muted);line-height:1.45}
.c-medals{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-family:var(--mono);font-size:11px;background:var(--panel-2);border:1px solid var(--border);border-radius:4px;padding:6px 8px}
.c-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid var(--border)}
.c-btn-go{background:var(--orange);color:#0b0e14;border:1px solid var(--orange);border-radius:4px;padding:7px 14px;font-family:var(--mono);font-size:12px;font-weight:800;cursor:pointer}.c-btn-go:hover{filter:brightness(1.1)}
.c-btn-shop{font-family:var(--mono);font-size:11px;font-weight:700;padding:5px 11px;border-radius:4px;border:1px solid var(--border);background:var(--panel-2);color:var(--text);cursor:pointer}
.c-btn-shop.buy{background:rgba(255,90,31,.16);border-color:var(--orange);color:var(--orange)}.c-btn-shop.equip{background:rgba(0,212,255,.14);border-color:var(--cyan);color:var(--cyan)}
.c-btn-shop.active{background:rgba(34,197,94,.16);border-color:var(--green);color:var(--green);cursor:default}.c-btn-shop:disabled{opacity:.42;cursor:not-allowed}
.c-toast{font-family:var(--mono);font-size:11px;font-weight:700;padding:5px 10px;border-radius:4px;background:rgba(34,197,94,.16);border:1px solid var(--green);color:var(--green)}.c-toast.err{background:rgba(239,68,68,.16);border-color:var(--red);color:var(--red)}
.c-cat-hdr{font-family:var(--mono);font-size:11px;font-weight:800;color:var(--cyan);text-transform:uppercase;letter-spacing:.06em;margin:12px 0 6px}
.c-modal-card{width:min(540px,94vw);background:var(--panel);border:1px solid var(--orange);border-radius:10px;padding:18px 20px;box-shadow:0 24px 60px rgba(0,0,0,.78);display:flex;flex-direction:column;gap:11px;text-align:center;max-height:92vh;overflow-y:auto}
.c-modal-stats{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;text-align:left}.c-modal-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:4px}
.c-grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:14px}
.c-div-card{background:linear-gradient(155deg,rgba(26,33,48,.96),rgba(16,21,31,.98));border:1px solid var(--border);border-top:3px solid var(--cyan);border-radius:8px;padding:13px 14px;display:flex;flex-direction:column;gap:8px;justify-content:space-between}
.c-div-card.locked{opacity:.58;filter:saturate(.55)}
.c-div-card.active-cup{box-shadow:0 0 0 1px rgba(255,90,31,.45),0 10px 28px rgba(255,90,31,.14)}
.c-upg-bar{display:flex;gap:4px;margin:6px 0 4px}.c-upg-pip{flex:1;height:7px;border-radius:2px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.08)}
.c-upg-pip.on{background:linear-gradient(90deg,var(--orange),var(--amber));border-color:var(--amber);box-shadow:0 0 8px rgba(255,90,31,.4)}
.c-standings{width:100%;border-collapse:collapse;font-family:var(--mono);font-size:11px;text-align:left;background:var(--panel-2);border-radius:6px;overflow:hidden}
.c-standings th,.c-standings td{padding:5px 8px;border-bottom:1px solid rgba(255,255,255,.06)}.c-standings th{color:var(--muted);font-size:10px;text-transform:uppercase}
.c-standings tr.me{background:rgba(255,90,31,.18);color:#fff;font-weight:800}
.c-promo-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,.08)}
.c-promo-lbl{font-family:var(--mono);font-size:11px;font-weight:700;color:var(--amber)}
.c-promo-input{background:var(--panel-2);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:5px 9px;font-family:var(--mono);font-size:11px;min-width:225px;outline:none}
.c-promo-input:focus{border-color:var(--cyan)}
@media (max-width:960px){.c-grid-3{grid-template-columns:1fr}}
@media (max-width:860px){.c-grid-2{grid-template-columns:1fr}}`;
  document.head.appendChild(st);
}

export class CareerUI {
  constructor({ career, ecu, chassis, dyno, world3d, audio, elements, onStartStage, onStartCupRace, onNavigate }) {
    this.career = career; this.ecu = ecu; this.chassis = chassis; this.dyno = dyno; this.world3d = world3d; this.audio = audio;
    this.el = elements || {};
    this.onStartStage = onStartStage;
    this.onStartCupRace = onStartCupRace;
    this.onNavigate = onNavigate || this.el.onNavigate;
    this.activeShopTab = 'upgrades';
    this.inCupMode = false;
    this._toast = null; this._toastTimer = null; this._powerCache = null;
    ensureStyles();
    this.refreshAll();
  }

  _navigate(viewId) {
    if (typeof this.onNavigate === 'function') this.onNavigate(viewId);
    else document.querySelector(`.mode-btn[data-view="${viewId}"]`)?.click();
  }

  _flashToast(text, ok = true) {
    this._toast = { text, ok };
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this._toast = null; this.renderGarage(); }, 2400);
  }

  _getBuildSummary(forceMeasure = false) {
    const car = this.career.getCar(), eng = this.career.getEngine();
    const pRest = this.career.getPart('restrictor'), pFuel = this.career.getPart('fuel');
    const pAls = this.career.getPart('als'), pBody = this.career.getPart('chassis');
    const baseRestMm = (eng.spec.restrictorDiameter ?? 0.036) * 1000;
    const effRestMm = Math.max(baseRestMm, pRest?.mod.minRestrictorMm ?? baseRestMm);
    const mass = Math.max(1050, car.mass + (pBody?.mod.weightDelta ?? 0));
    const octane = pFuel?.mod.octane ?? this.ecu?.octane ?? 102;
    const alsLabel = pAls?.mod.alsUnlocked ? `Läge ${pAls.mod.alsMaxMode ?? 2}` : 'Av';
    if (forceMeasure || !this._powerCache) this._powerCache = this.career.measureBuildPower(this.ecu);
    return { car, eng, effRestMm, mass, octane, alsLabel, power: this._powerCache };
  }

  refreshAll() {
    if (this.el.moneyEl) this.el.moneyEl.textContent = fmtEur(this.career.money);
    this._getBuildSummary(true);
    this.renderRallyHub();
    this.renderGarage();
  }

  selectAndStartStage(stageId, isCup = false) {
    this.inCupMode = Boolean(isCup);
    this.career.selectedStageId = stageId;
    this.career.save();
    this.audio?.playUiConfirm?.();
    this.renderRallyHub();
    if (isCup && typeof this.onStartCupRace === 'function') {
      this.onStartCupRace(this.career.getStage(stageId), this.career.activeCup);
    } else {
      this.onStartStage?.(this.career.getStage(stageId), isCup);
    }
  }

  startOrResumeDivisionCup(divId) {
    if (!this.career.isDivisionUnlocked(divId)) {
      this.audio?.playUiClick?.();
      return;
    }
    const existing = this.career.activeCup;
    if (existing && !existing.finished && existing.divId === divId && existing.roundIdx < existing.totalRounds) {
      const stId = existing.stages[existing.roundIdx];
      this.selectAndStartStage(stId, true);
      return;
    }
    const cup = this.career.startCup(divId);
    this.selectAndStartStage(cup.stages[0], true);
  }

  renderRallyHub() {
    const root = this.el.rallyContainer;
    if (!root) return;
    const b = this._getBuildSummary();
    const curDiv = this.career.getDivision();
    const banner = `<section class="c-banner"><div>
        <div class="c-sub">KARRIÄR · <b style="color:${curDiv.color}">${curDiv.name}</b> · ${this.career.careerPoints} POÄNG · ${this.career.cupTrophies.length} TROFÉER</div>
        <div class="c-title">${b.car.name} <span class="badge b-info">${b.car.classLabel}</span> · ${b.eng.name}</div>
        <div class="c-specs" style="margin-top:4px;">
          <span>Effekt: <b style="color:var(--orange)">${Math.round(b.power.peakHp)} hk</b> / <b style="color:var(--cyan)">${Math.round(b.power.peakTq)} Nm</b></span>
          <span>Vikt: <b>${Math.round(b.mass)} kg</b></span><span>Uppgraderingar: <b>Fart ${this.career.upgrades?.topSpeed ?? 0}/5 · Grepp ${this.career.upgrades?.grip ?? 0}/5 · Broms ${this.career.upgrades?.brakes ?? 0}/5</b></span>
        </div></div><div style="display:flex;gap:8px;flex-wrap:wrap;"><button id="rally-open-garage" class="btn btn-cyan">🚗 Garage &amp; Uppgraderingar</button></div></section>`;

    const divCards = DIVISIONS.map((div) => {
      const unlocked = this.career.isDivisionUnlocked(div.id);
      const isOngoing = this.career.activeCup && !this.career.activeCup.finished && this.career.activeCup.divId === div.id;
      const trophies = this.career.cupTrophies.filter((t) => t.divId === div.id).length;
      const stageNames = div.cupStages.map((sid) => this.career.getStage(sid).country).join(' → ');
      const btnLabel = !unlocked
        ? '🔒 LÅST'
        : (isOngoing ? `▶ FORTSÄTT CUP (LOPP ${this.career.activeCup.roundIdx + 1}/${this.career.activeCup.totalRounds})` : `🏆 STARTA ${div.cupStages.length}-LOPPS CUP`);
      return `<article class="c-div-card ${unlocked ? '' : 'locked'} ${isOngoing ? 'active-cup' : ''}" style="border-top-color:${div.color};">
        <div>
          <div class="c-hdr">
            <div><div class="c-sub" style="color:${div.color};font-weight:800;">${div.shortName}</div><div class="c-title">${div.name}</div></div>
            <span class="badge ${unlocked ? 'b-ok' : 'b-crit'}">${unlocked ? (trophies > 0 ? `🏆 ×${trophies}` : 'ÖPPEN') : 'LÅST'}</span>
          </div>
          <p class="c-desc" style="margin:6px 0;">${div.desc}</p>
          <div class="c-sub" style="margin-top:4px;">Sträckor: <b style="color:var(--text)">${stageNames}</b></div>
          <div class="c-sub">Cup-bonus (Topp 3): <b style="color:var(--green)">${fmtEur(div.cupPrize)}</b> · Referenstempo: <b>${Math.round(div.aiPace * 100)}%</b></div>
          ${!unlocked ? `<div class="c-sub" style="color:var(--amber);margin-top:4px;">${div.unlockReqDesc}</div>` : ''}
        </div>
        <div class="c-foot">
          <span class="c-sub">Tidskörning &amp; 👻 PB-Spöke</span>
          <button class="c-btn-go" data-start-cup="${div.id}" ${unlocked ? '' : 'disabled style="opacity:.45;cursor:not-allowed;"'}>${btnLabel}</button>
        </div>
      </article>`;
    }).join('');

    const cards = STAGES.map((st) => {
      const rec = this.career.records[st.id];
      const ghostSaved = hasStageGhost(st.id);
      const recText = rec && Number.isFinite(rec.bestTime)
        ? `${MEDAL_META[rec.medal || 'none'].icon} · <b style="color:var(--cyan)">${fmtTime(rec.bestTime)}</b>`
        : '<span style="color:var(--muted)">Ej körd än (inget spöke)</span>';
      return `<article class="c-card ${st.id === this.career.selectedStageId ? 'selected' : ''}"><div>
          <div class="c-hdr"><div><div class="c-sub">${st.country} · ~12 km (~10 min) · Svårighet: <b>${st.difficulty}</b></div><div class="c-title">${st.name}</div></div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
              <span class="badge" style="${SURFACE_BADGE[st.surfaceLabel] || ''}">${st.surfaceLabel}</span>
              ${ghostSaved ? '<span class="badge b-info">👻 SPÖKE AKTIVT</span>' : ''}
            </div></div>
          <p class="c-desc" style="margin:6px 0 8px;">${st.description}</p>
          <div class="c-medals"><span>🥇 ${fmtTime(st.medals.gold)}</span><span>🥈 ${fmtTime(st.medals.silver)}</span><span>🥉 ${fmtTime(st.medals.bronze)}</span></div>
        </div><div class="c-foot"><div class="c-sub"><div>Rekord: ${recText}</div>
            <div>Prispengar: <b style="color:var(--green)">${fmtEur(st.prizes.gold)}</b> (Guld) / ${fmtEur(st.prizes.finish)}</div></div>
          <button class="c-btn-go" data-start-stage="${st.id}">▶ KÖR STRÄCKA</button></div></article>`;
    }).join('');

    root.innerHTML = `${banner}<div class="c-cat-hdr">🏆 DIVISIONSMÄSTERSKAP (TIDSKÖRNING &amp; PB-SPÖKE)</div><section class="c-grid-3">${divCards}</section><div class="c-cat-hdr">🌍 8 VÄRLDSSTRÄCKOR (~12 KM / ~10 MIN PER BANA)</div><section class="c-grid-2">${cards}</section>`;
    root.querySelector('#rally-open-garage')?.addEventListener('click', () => { this.audio?.playUiClick?.(); this._navigate('view-garage'); });
    root.querySelectorAll('[data-start-cup]').forEach((btn) => {
      btn.addEventListener('click', () => this.startOrResumeDivisionCup(btn.dataset.startCup));
    });
    root.querySelectorAll('[data-start-stage]').forEach((btn) => {
      btn.addEventListener('click', () => this.selectAndStartStage(btn.dataset.startStage, false));
    });
  }

  _renderShopCard({ kind, id, title, badge, specs, desc, price, owned, equipped }) {
    const canAfford = this.career.money >= price;
    const status = equipped ? '<span class="badge b-ok">MONTERAD</span>' : (owned ? '<span class="badge b-info">ÄGD</span>' : `<span class="badge b-warn">${fmtEur(price)}</span>`);
    const btnCls = equipped ? 'active' : (owned ? 'equip' : 'buy');
    const btnLabel = equipped ? 'VALD' : (owned ? 'MONTERA' : `KÖP ${fmtEur(price)}`);
    return `<article class="c-card ${equipped ? 'equipped' : ''}"><div>
        <div class="c-hdr"><div><div class="c-title">${title}</div>${badge ? `<div class="c-sub">${badge}</div>` : ''}</div>${status}</div>
        ${specs ? `<div class="c-specs" style="margin-top:6px;">${specs}</div>` : ''}<p class="c-desc" style="margin-top:6px;">${desc}</p></div>
      <div class="c-foot"><span class="c-sub">${owned ? 'I garaget' : (canAfford ? 'Tillgänglig' : 'Otillräckligt saldo')}</span>
        <button class="c-btn-shop ${btnCls}" data-buy-kind="${kind}" data-buy-id="${id}" ${equipped || (!owned && !canAfford) ? 'disabled' : ''}>${btnLabel}</button></div></article>`;
  }

  _syncSimulationAndDyno() {
    const applied = this.career.applyToSimulation(this.ecu, this.chassis);
    this.world3d?.applyCarLivery?.(applied.car.livery);
    this.world3d?.applyCarStyle?.(applied.car.bodyStyle || 'rally1');
    if (this.dyno) {
      if (this.dyno.el?.octaneSelect) this.dyno.el.octaneSelect.value = String(this.ecu.octane);
      this.dyno.runSweep?.();
      this.dyno._renderEcuTab?.();
    }
  }

  _handleShopAction(kind, id) {
    const res = kind === 'upgrade' ? this.career.buySimpleUpgrade(id)
      : kind === 'car' ? this.career.buyOrEquipCar(id)
      : kind === 'engine' ? this.career.buyOrEquipEngine(id) : this.career.buyOrEquipPart(id);
    if (!res?.ok) { this.audio?.playUiClick?.(); this._flashToast(res?.msg || 'Kunde inte genomföra köp', false); return this.renderGarage(); }

    this.audio?.playUiConfirm?.();
    this._syncSimulationAndDyno();
    this._flashToast(res.msg, true);
    this.refreshAll();
  }

  renderGarage() {
    const root = this.el.garageContainer;
    if (!root) return;
    const b = this._getBuildSummary();
    const toast = this._toast ? `<span class="c-toast ${this._toast.ok ? '' : 'err'}">${this._toast.text}</span>` : '';
    const header = `<section class="c-banner"><div>
        <div class="c-sub">LIVE HEYWOOD-BYGGE · ${b.car.name} + ${b.eng.name}</div>
        <div class="c-specs" style="margin-top:4px;">
          <span>Effekt: <b style="color:var(--orange)">${Math.round(b.power.peakHp)} hk</b> @ ${b.power.peakHpRpm} rpm</span>
          <span>Vrid: <b style="color:var(--cyan)">${Math.round(b.power.peakTq)} Nm</b></span><span>Vikt: <b>${Math.round(b.mass)} kg</b></span>
          <span>Restriktor: <b>${b.effRestMm.toFixed(1)} mm</b></span><span>Oktan: <b>${b.octane} RON</b></span><span>ALS: <b>${b.alsLabel}</b></span>
        </div>
        <div class="c-promo-bar">
          <span class="c-promo-lbl">🎁 Bonus- / Fuskkod</span>
          <input id="garage-code-input" class="c-promo-input" type="text" placeholder="T.ex. GROUPB, HEYWOOD, FULLGARAGE..." autocomplete="off" />
          <button id="garage-code-btn" class="btn btn-cyan" type="button">Lös in</button>
        </div></div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">${toast}<button id="garage-open-dyno" class="btn btn-primary">Testa i Dyno &amp; ECU</button><button id="garage-reset-career" class="btn" title="Börja om från Division 3 &amp; Clubman Rally5">↺ Ny Karriär</button></div></section>
      <div class="ecu-tabs" style="margin-bottom:12px;">
        <button class="tab-btn ${this.activeShopTab === 'upgrades' ? 'active' : ''}" data-shop-tab="upgrades">⚡ Snabbuppgraderingar</button>
        <button class="tab-btn ${this.activeShopTab === 'cars' ? 'active' : ''}" data-shop-tab="cars">Bilar</button>
        <button class="tab-btn ${this.activeShopTab === 'engines' ? 'active' : ''}" data-shop-tab="engines">Motorer (Heywood)</button>
        <button class="tab-btn ${this.activeShopTab === 'parts' ? 'active' : ''}" data-shop-tab="parts">Trimdelar</button>
      </div>`;

    let body = '';
    if (this.activeShopTab === 'upgrades') {
      body = `<section class="c-grid-3">${SIMPLE_UPGRADES.map((u) => {
        const lvl = this.career.upgrades?.[u.key] ?? 0;
        const maxed = lvl >= u.maxLevel;
        const price = maxed ? 0 : u.prices[lvl];
        const canAfford = !maxed && this.career.money >= price;
        const pips = Array.from({ length: u.maxLevel }, (_, idx) => `<span class="c-upg-pip ${idx < lvl ? 'on' : ''}"></span>`).join('');
        return `<article class="c-card ${lvl > 0 ? 'equipped' : ''}"><div>
          <div class="c-hdr"><div><div class="c-title">${u.label}</div><div class="c-sub">Nivå ${lvl} / ${u.maxLevel}</div></div>
            <span class="badge ${maxed ? 'b-ok' : 'b-warn'}">${maxed ? 'MAXAD' : fmtEur(price)}</span></div>
          <div class="c-upg-bar">${pips}</div>
          <p class="c-desc" style="margin-top:6px;">${u.desc}</p></div>
          <div class="c-foot"><span class="c-sub">${maxed ? 'Fullt uppgraderad' : (canAfford ? 'Redo att uppgradera' : 'Kör fler cuper')}</span>
            <button class="c-btn-shop ${maxed ? 'active' : 'buy'}" data-buy-kind="upgrade" data-buy-id="${u.key}" ${maxed || !canAfford ? 'disabled' : ''}>${maxed ? 'MAX' : `UPPGRADERA ${fmtEur(price)}`}</button></div></article>`;
      }).join('')}</section>`;
    } else if (this.activeShopTab === 'cars') {
      body = `<section class="c-grid-auto">${CARS.map((c) => this._renderShopCard({
        kind: 'car', id: c.id, title: c.name, badge: c.classLabel, desc: c.desc, price: c.price,
        owned: this.career.ownedCars.includes(c.id), equipped: this.career.equippedCar === c.id,
        specs: `<span>Vikt <b>${c.mass} kg</b></span><span>Aero C_L <b>${c.aeroCl}</b></span><span>Broms <b>${Math.round(c.brakeMult * 100)}%</b></span><span>Fjädring <b>${Math.round(c.suspMult * 100)}%</b></span>`,
      })).join('')}</section>`;
    } else if (this.activeShopTab === 'engines') {
      body = `<section class="c-grid-auto">${ENGINES.map((e) => {
        const cyl = e.spec.cylinders ?? 4;
        const cc = Math.round(Math.PI * 0.25 * e.spec.bore * e.spec.bore * e.spec.stroke * cyl * 1e6);
        return this._renderShopCard({
          kind: 'engine', id: e.id, title: e.name, badge: `${cyl}-cyl Heywood 0D`, desc: e.desc, price: e.price,
          owned: this.career.ownedEngines.includes(e.id), equipped: this.career.equippedEngine === e.id,
          specs: `<span>Volym <b>${cc} cc (${cyl}-cyl)</b></span><span>r_c <b>${e.spec.rc}</b></span><span>Restriktor <b>${Math.round(e.spec.restrictorDiameter * 1000)} mm</b></span><span>Varvstopp <b>${e.spec.revLimitRpm}</b></span>`,
        });
      }).join('')}</section>`;
    } else {
      body = PART_CATEGORIES.map((cat) => `<div class="c-cat-hdr">${cat.label}</div><section class="c-grid-auto">${
        UPGRADE_PARTS.filter((p) => p.cat === cat.key).map((p) => this._renderShopCard({
          kind: 'part', id: p.id, title: p.name, desc: p.desc, price: p.price,
          owned: this.career.ownedParts.includes(p.id), equipped: this.career.equippedParts[cat.key] === p.id,
        })).join('')
      }</section>`).join('');
    }

    root.innerHTML = header + body;
    const submitPromoCode = () => {
      const val = root.querySelector('#garage-code-input')?.value ?? '';
      const res = this.career.redeemCode(val);
      if (res?.ok) {
        this.audio?.playVictoryFanfare?.();
        this._syncSimulationAndDyno();
        this._flashToast(res.msg, true);
        this.refreshAll();
      } else {
        this.audio?.playUiClick?.();
        this._flashToast(res?.msg || 'Kunde inte lösa in kod', false);
        this.renderGarage();
      }
    };
    root.querySelector('#garage-code-btn')?.addEventListener('click', submitPromoCode);
    root.querySelector('#garage-code-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitPromoCode();
      }
    });
    root.querySelector('#garage-open-dyno')?.addEventListener('click', () => { this.audio?.playUiClick?.(); this._navigate('view-dyno'); });
    root.querySelector('#garage-reset-career')?.addEventListener('click', () => {
      this.audio?.playUiClick?.();
      this.career.resetDefaults();
      this.career.save();
      this._syncSimulationAndDyno();
      this._flashToast('Karriär återställd till Division 3 & 1.4L Rally5!', true);
      this.refreshAll();
    });
    root.querySelectorAll('[data-shop-tab]').forEach((btn) => btn.addEventListener('click', () => { this.audio?.playUiClick?.(); this.activeShopTab = btn.dataset.shopTab; this.renderGarage(); }));
    root.querySelectorAll('[data-buy-kind]').forEach((btn) => btn.addEventListener('click', () => this._handleShopAction(btn.dataset.buyKind, btn.dataset.buyId)));
  }

  showFinishModal(finishData = {}) {
    const modal = this.el.finishModal;
    if (!modal) return;
    const stageId = finishData.stageId ?? this.career.selectedStageId;
    const stage = this.career.getStage(stageId);
    const eng = finishData.tel?.engine;
    const calcHealth = eng ? (1 - Math.max(eng.thermalDamage ?? 0, eng.knockDamage ?? 0)) * 100 : 100;
    const topSpeed = Math.round(finishData.topSpeedKmh ?? 0), healthPct = Math.max(0, Math.round(finishData.engineHealthPct ?? calcHealth));
    const splits = Array.isArray(finishData.splits) ? finishData.splits : [];
    const s1Txt = fmtTime(splits[0]), s2Txt = fmtTime(splits[1]);
    const stIdx = STAGES.findIndex((s) => s.id === stage.id);
    const nextStage = STAGES[(stIdx >= 0 ? stIdx + 1 : 0) % STAGES.length];
    const rivalTimes = Array.isArray(finishData.rivalsSummary)
      ? finishData.rivalsSummary.map((r) => ({ id: r.id, timeSec: r.finishTimeSec }))
      : [];

    const isCupRun = this.inCupMode && this.career.activeCup && !this.career.activeCup.finished;
    let res, cupRes = null;
    if (isCupRun) {
      cupRes = this.career.recordCupRaceResult(stageId, finishData.timeSec ?? 0, undefined, []);
      res = cupRes.stageRes;
      if (cupRes.raceRank <= 3 || cupRes.cupFinished) this.audio?.playVictoryFanfare?.();
    } else {
      res = this.career.awardStageFinish(stageId, finishData.timeSec ?? 0, splits);
      if (res.isNewBest || res.medal === 'gold') this.audio?.playVictoryFanfare?.();
    }

    const medal = MEDAL_META[res.medal] || MEDAL_META.none;
    const totalPrize = res.prize + (cupRes?.podiumBonus ?? 0) + (cupRes?.cupPrizeAwarded ?? 0);
    const unlockedDiv = cupRes?.unlockedNewDivision ? this.career.getDivision(cupRes.unlockedNewDivision) : null;
    const ghostBadge = finishData.ghostSaved
      ? '<span class="badge b-info" style="font-size:12px;padding:4px 9px;">👻 NYTT PB-SPÖKE SPARAT!</span>'
      : '';

    const cupTableHtml = cupRes ? `
      <div style="text-align:left;">
        <div class="c-sub" style="margin-bottom:4px;color:var(--cyan);font-weight:800;">
          ${this.career.getDivision(this.career.activeCup.divId).name} · ${cupRes.cupFinished ? 'SLUTSTÄLLNING (TIDSTABELL)' : `EFTER STRÄCKA ${this.career.activeCup.roundIdx}/${this.career.activeCup.totalRounds}`}
        </div>
        <table class="c-standings">
          <thead><tr><th>#</th><th>Förare (Tidstabell)</th><th>Etapp</th><th>Poäng</th></tr></thead>
          <tbody>${cupRes.standingsTable.slice(0, 5).map((row) => `
            <tr class="${row.isPlayer ? 'me' : ''}"><td>${row.standing}</td><td>${row.name}</td><td>#${row.lastRank}</td><td>${row.points} p</td></tr>`).join('')}
          </tbody>
        </table>
      </div>` : '';

    const unlockBanner = unlockedDiv
      ? `<div class="badge b-ok" style="font-size:12px;padding:6px 10px;">🔓 NY DIVISION UPPLÅST: ${unlockedDiv.name}!</div>`
      : (cupRes?.cupFinished ? `<div class="badge b-info" style="font-size:12px;padding:5px 10px;">🏆 CUP AVSLUTAD — SLUTPLATS #${cupRes.cupStanding} (${cupRes.cupPrizeAwarded > 0 ? `+${fmtEur(cupRes.cupPrizeAwarded)}` : 'Kör igen för topp 3!'})</div>` : '');

    const primaryNextBtn = (cupRes && !cupRes.cupFinished && cupRes.nextStageId)
      ? `<button id="fin-cup-next" class="c-btn-go">▶ NÄSTA STRÄCKA (${this.career.activeCup.roundIdx + 1}/${this.career.activeCup.totalRounds})</button>`
      : `<button id="fin-retry" class="c-btn-go">↻ KÖR MOT DITT SPÖKE</button><button id="fin-next" class="btn btn-primary" title="${nextStage.name}">▶ NÄSTA VÄRLDSBANA</button>`;

    this.refreshAll();
    modal.innerHTML = `<div class="c-modal-card">
        <div class="c-sub">${stage.country} · ${cupRes ? 'DIVISIONS-CUP' : 'MÅLGÅNG'}</div><div class="c-title" style="font-size:18px;">${stage.name}</div>
        <div style="display:flex;justify-content:center;align-items:baseline;gap:14px;flex-wrap:wrap;">
          <span style="font-family:var(--mono);font-size:32px;font-weight:900;color:var(--cyan);">${fmtTime(res.timeSec)}</span>
        </div>
        <div style="display:flex;justify-content:center;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="badge" style="font-size:12px;padding:4px 10px;color:${medal.color};border-color:${medal.color};background:var(--panel-2);">${medal.icon}</span>
          ${cupRes ? `<span class="badge b-warn" style="font-size:12px;padding:4px 9px;">+${cupRes.pointsEarned} POÄNG</span>` : ''}
          ${res.isNewBest ? '<span class="badge b-ok" style="font-size:12px;padding:4px 9px;">NYTT REKORD!</span>' : ''}
          ${ghostBadge}
        </div>
        ${unlockBanner}
        <div class="c-sub" style="display:flex;justify-content:center;gap:14px;">
          <span>S1: <b style="color:var(--text)">${s1Txt}</b></span>
          <span>S2: <b style="color:var(--text)">${s2Txt}</b></span>
        </div>
        <div class="c-modal-stats">
          <div class="t-card"><span class="t-lbl">Prispengar</span><span class="t-val" style="color:var(--green)">+${fmtEur(totalPrize)}</span><span class="t-sub">${res.bonusMsg}</span></div>
          <div class="t-card"><span class="t-lbl">Personligt Bästa</span><span class="t-val" style="color:var(--text)">${fmtTime(res.bestTime)}</span><span class="t-sub">Saldo: ${fmtEur(this.career.money)}</span></div>
          <div class="t-card"><span class="t-lbl">Toppfart</span><span class="t-val" style="color:var(--orange)">${topSpeed} km/h</span></div>
          <div class="t-card"><span class="t-lbl">Motorhälsa</span><span class="t-val" style="color:${healthPct < 60 ? 'var(--red)' : 'var(--green)'}">${healthPct}%</span></div>
        </div>
        ${cupTableHtml}
        <div class="c-modal-actions">
          ${primaryNextBtn}
          <button id="fin-garage" class="btn btn-cyan">🚗 GARAGE</button>
          <button id="fin-rally" class="btn">🏆 DIVISIONER</button>
        </div></div>`;
    modal.style.display = 'flex';
    modal.classList.add('show');
    modal.querySelector('#fin-cup-next')?.addEventListener('click', () => { this.hideFinishModal(); this.selectAndStartStage(cupRes.nextStageId, true); });
    modal.querySelector('#fin-retry')?.addEventListener('click', () => { this.audio?.playUiConfirm?.(); this.hideFinishModal(); this.world3d?.resetStage?.(); });
    modal.querySelector('#fin-next')?.addEventListener('click', () => { this.hideFinishModal(); this.selectAndStartStage(nextStage.id, false); });
    modal.querySelector('#fin-garage')?.addEventListener('click', () => { this.audio?.playUiClick?.(); this.hideFinishModal(); this._navigate('view-garage'); });
    modal.querySelector('#fin-rally')?.addEventListener('click', () => { this.audio?.playUiClick?.(); this.hideFinishModal(); this._navigate('view-rally'); });
  }

  hideFinishModal() {
    const modal = this.el.finishModal;
    if (!modal) return;
    modal.style.display = 'none';
    modal.classList.remove('show', 'active');
  }
}
