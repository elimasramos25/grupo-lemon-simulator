import { Sim, money } from './sim/Sim';
import { ECON, KINDS, LEVELS, MACHINES, SHELF_SLOTS, type MachineKind } from './sim/config';
import type { Rot } from './sim/types';
import { GameRenderer, type Quality } from './render/GameRenderer';

export type Mode = 'none' | 'build' | 'demolish' | 'drain' | 'move';
export type QualitySetting = 'auto' | Quality;
export interface Toast { id: number; kind: 'info' | 'good' | 'bad'; text: string }

export interface OrderView {
  id: number; client: string; product: string; qty: number; loaded: number; picked: number;
  state: string; reward: number; secondsLeft: number; late: boolean; offerLeft: number; timeLimit: number; canAccept: boolean;
}

export interface Snapshot {
  money: number; day: number; clock: string; reputation: number;
  levelName: string; levelId: number; levelCount: number;
  nextLevel: { name: string; cost: number } | null;
  workers: number; maxWorkers: number;
  operators: number; forklifts: number; maxForklifts: number; forkQueue: number; forkliftCost: number; operatorHire: number;
  palletSlotsUsed: number; palletSlotsTotal: number;
  orders: OrderView[]; offersCount: number; activeCount: number;
  ordersDone: number; ordersLate: number; ordersFailed: number;
  slotsUsed: number; slotsTotal: number; shelves: number;
  trucks: number; boxesStored: number; trucksHandled: number; trucksRejected: number;
  lastReport: Sim['s']['lastReport'];
  speed: number; mode: Mode; rot: Rot;
  pending: boolean; hint: string; hintBad: boolean;
  quality: QualitySetting; fps: number;
  drainingShelves: number;
  coldBuild: boolean; moving: boolean; night: boolean; palletCap: number;
  machines: { kind: MachineKind; name: string; cost: number; owned: number; cap: number; driver: string; info: string; canBuy: boolean }[];
  machineCount: number; machineMax: number; operatedCount: number; operatedMax: number;
  fleet: { id: number; kind: MachineKind; name: string; state: string; battery: number; repair: number }[];
  conveyors: number; docksCount: number; conveyorCost: number; coldShelfCost: number; moveFee: number;
  rules: { autoAccept: boolean; minPerBox: number; maxActive: number };
  contracts: { id: number; client: string; product: string; qty: number; everyDays: number; cycles: number; state: string; fails: number; price: number; offerLeft: number }[];
  stats: { breakdowns: number; avarias: number; returnsHandled: number };
  shelfCost: number; hireCost: number; rentDay: number; salaryDay: number;
  toasts: Toast[]; touch: boolean;
}

const isTouch = () => matchMedia('(pointer: coarse)').matches;

export class Game {
  readonly sim = new Sim(Date.now() % 100000);
  readonly view: GameRenderer;
  private speed = 1;
  private mode: Mode = 'none';
  private rot: Rot = 0;
  private coldBuild = false;
  private movingId: number | null = null;
  private cell: { x: number; z: number } | null = null;   // alvo atual (fantasma / demolição)
  private pending = false;                                  // toque: aguardando confirmação
  private hint = ''; private hintBad = false;
  private qualitySetting: QualitySetting;
  private toasts: Toast[] = [];
  private toastId = 1;
  private listeners = new Set<() => void>();
  private snap!: Snapshot;
  private raf = 0; private last = performance.now(); private emitAcc = 0;
  private frames = 0; private frameAcc = 0; private fps = 60; private lowCd = 6;
  private touch = isTouch();

  constructor(host: HTMLElement) {
    const saved = (localStorage.getItem('lemon.quality') as QualitySetting) || 'auto';
    this.qualitySetting = saved;
    this.view = new GameRenderer(host, this.sim, this.initialQuality(saved));
    this.view.onHover = c => { if (!this.pending) { this.cell = c; this.refreshTarget(); } };
    this.view.onTap = (c, type) => this.handleTap(c, type);
    window.addEventListener('keydown', this.onKey);
    this.refresh();
    this.last = performance.now();
    this.loop();
  }

  private initialQuality(s: QualitySetting): Quality {
    if (s !== 'auto') return s;
    return this.touch ? 'medium' : 'high';
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;

  // ---------- comandos da interface ----------
  setSpeed(v: number) { this.speed = v; this.refresh(); }
  togglePause() { this.speed = this.speed === 0 ? 1 : 0; this.refresh(); }
  setMode(m: Mode) {
    this.mode = this.mode === m ? 'none' : m;
    this.cell = null; this.pending = false; this.hint = ''; this.movingId = null;
    this.refreshTarget(); this.refresh();
  }
  rotate() { this.rot = this.rot === 0 ? 1 : 0; this.refreshTarget(); this.refresh(); }
  confirm() { if (this.pending && this.cell) this.act(this.cell); }
  cancel() { this.mode = 'none'; this.cell = null; this.pending = false; this.hint = ''; this.movingId = null; this.refreshTarget(); this.refresh(); }
  toggleCold() { this.coldBuild = !this.coldBuild; this.refreshTarget(); this.refresh(); }
  buyMachine(k: MachineKind) { const e = this.sim.buyMachine(k); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  buyConveyor() { const e = this.sim.buyConveyor(); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  toggleNight() { this.sim.toggleNight(); this.flush(); this.refresh(); }
  setRules(r: Partial<Snapshot['rules']>) { this.sim.setRules(r); this.refresh(); }
  acceptContract(id: number) { const e = this.sim.acceptContract(id); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  declineContract(id: number) { this.sim.declineContract(id); this.refresh(); }
  hire() { const e = this.sim.hireWorker(); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  hireOperator() { const e = this.sim.hireOperator(); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  buyForklift() { const e = this.sim.buyForklift(); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  acceptOrder(id: number) { const e = this.sim.acceptOrder(id); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  declineOrder(id: number) { this.sim.declineOrder(id); this.refresh(); }
  expand() { const e = this.sim.expand(); if (e) this.toast('bad', e); this.flush(); this.refresh(); }
  resetCamera() { this.view.resetCamera(); }
  setQuality(q: QualitySetting) {
    this.qualitySetting = q; localStorage.setItem('lemon.quality', q);
    this.view.setQuality(this.initialQuality(q)); this.refresh();
  }
  dismissToast(id: number) { this.toasts = this.toasts.filter(t => t.id !== id); this.refresh(); }

  // ---------- construção ----------
  private handleTap(c: { x: number; z: number }, type: string) {
    if (this.mode === 'none') return;
    if (type === 'mouse') { this.cell = c; this.act(c); return; }
    if (this.pending && this.cell && this.cell.x === c.x && this.cell.z === c.z) { this.act(c); return; }
    this.cell = c; this.pending = true; this.refreshTarget(); this.refresh();
  }

  private act(c: { x: number; z: number }) {
    if (this.mode === 'build') {
      const e = this.sim.placeShelf(c.x, c.z, this.rot, this.coldBuild);
      if (e) this.toast('bad', e); else this.toast('good', `Prateleira ${this.coldBuild ? 'refrigerada ' : ''}instalada (-${money(this.coldBuild ? ECON.coldShelfCost : ECON.shelfCost)})`);
    } else if (this.mode === 'move') {
      if (this.movingId === null) {
        const sh = this.sim.shelfAt(c.x, c.z);
        if (!sh) this.toast('bad', 'Nenhuma prateleira aqui');
        else if (sh.slots.some(Boolean) || sh.reserved.some(Boolean)) this.toast('bad', 'Esvazie a prateleira antes de mover (botão Esvaziar)');
        else { this.movingId = sh.id; this.rot = sh.rot; this.cell = { x: sh.x, z: sh.z }; this.pending = false; this.refreshTarget(); this.refresh(); return; }
      } else {
        const e = this.sim.moveShelf(this.movingId, c.x, c.z, this.rot);
        if (e) this.toast('bad', e); else { this.toast('good', `Prateleira reposicionada (-${money(ECON.moveShelfFee)})`); this.movingId = null; }
      }
    } else if (this.mode === 'demolish') {
      const sh = this.sim.shelfAt(c.x, c.z);
      if (!sh) this.toast('bad', 'Nenhuma prateleira aqui');
      else { const e = this.sim.removeShelf(sh.id); if (e) this.toast('bad', e); else this.toast('info', 'Prateleira vendida'); }
    } else if (this.mode === 'drain') {
      const sh = this.sim.shelfAt(c.x, c.z);
      if (!sh) this.toast('bad', 'Nenhuma prateleira aqui');
      else this.sim.toggleDrain(sh.id);
    }
    this.pending = false;
    this.flush(); this.refreshTarget(); this.refresh();
  }

  private refreshTarget() {
    const c = this.cell;
    if (this.mode === 'build' && c) {
      const why = this.sim.checkShelfPlacement(c.x, c.z, this.rot);
      const poor = this.sim.s.money < (this.coldBuild ? ECON.coldShelfCost : ECON.shelfCost);
      const valid = !why && !poor;
      this.view.setGhost({ x: c.x, z: c.z, rot: this.rot, valid });
      this.view.setHighlight(null);
      this.hint = why ?? (poor ? 'Saldo insuficiente' : this.touch ? 'Toque de novo (ou ✔) para instalar' : 'Clique para instalar');
      this.hintBad = !valid;
    } else if (this.mode === 'move') {
      if (this.movingId !== null && c) {
        const why = this.sim.checkShelfPlacement(c.x, c.z, this.rot, this.movingId);
        const poor = this.sim.s.money < ECON.moveShelfFee;
        this.view.setGhost({ x: c.x, z: c.z, rot: this.rot, valid: !why && !poor });
        this.view.setHighlight(null);
        this.hint = why ?? (poor ? 'Saldo insuficiente' : this.touch ? 'Toque de novo (ou ✔) para posicionar · botão Girar' : 'Clique para posicionar · R gira');
        this.hintBad = !!why || poor;
      } else {
        this.view.setGhost(null);
        const sh = c ? this.sim.shelfAt(c.x, c.z) : null;
        this.view.setHighlight(sh ? [{ x: sh.x, z: sh.z }, sh.rot === 0 ? { x: sh.x + 1, z: sh.z } : { x: sh.x, z: sh.z + 1 }] : null, 0x40a8ff);
        this.hint = sh ? ((sh.slots.some(Boolean) || sh.reserved.some(Boolean)) ? 'Esvazie primeiro (botão Esvaziar)' : (this.touch ? 'Toque de novo (ou ✔) para pegar esta prateleira' : 'Clique para pegar e mover/girar')) : 'Escolha uma prateleira VAZIA para mover ou girar';
        this.hintBad = !!sh && (sh.slots.some(Boolean) || sh.reserved.some(Boolean));
      }
    } else if (this.mode === 'drain') {
      this.view.setGhost(null);
      const sh = c ? this.sim.shelfAt(c.x, c.z) : null;
      this.view.setHighlight(sh ? [{ x: sh.x, z: sh.z }, sh.rot === 0 ? { x: sh.x + 1, z: sh.z } : { x: sh.x, z: sh.z + 1 }] : null, 0xffa000);
      this.hint = sh ? (sh.draining ? (this.touch ? 'Toque de novo (ou ✔) para LIBERAR a prateleira' : 'Clique para LIBERAR a prateleira') : (this.touch ? 'Toque de novo (ou ✔) para ESVAZIAR' : 'Clique para ESVAZIAR (não recebe mais mercadoria)')) : 'Selecione uma prateleira';
      this.hintBad = false;
    } else if (this.mode === 'demolish') {
      this.view.setGhost(null);
      const sh = c ? this.sim.shelfAt(c.x, c.z) : null;
      this.view.setHighlight(sh ? [{ x: sh.x, z: sh.z }, sh.rot === 0 ? { x: sh.x + 1, z: sh.z } : { x: sh.x, z: sh.z + 1 }] : null);
      this.hint = sh ? (this.touch ? 'Toque de novo (ou ✔) para vender' : 'Clique para vender') : 'Selecione uma prateleira vazia';
      this.hintBad = false;
    } else {
      this.view.setGhost(null); this.view.setHighlight(null);
      this.hint = this.mode === 'build' ? (this.touch ? 'Toque no chão para posicionar' : 'Mova o mouse sobre o galpão') : '';
      this.hintBad = false;
    }
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    switch (e.code) {
      case 'Space': e.preventDefault(); this.togglePause(); break;
      case 'KeyR': this.rotate(); break;
      case 'KeyB': this.setMode('build'); break;
      case 'KeyX': this.setMode('demolish'); break;
      case 'KeyV': this.setMode('drain'); break;
      case 'KeyM': this.setMode('move'); break;
      case 'KeyC': if (this.mode === 'build') this.toggleCold(); break;
      case 'Escape': this.cancel(); break;
      case 'Enter': this.confirm(); break;
      case 'Digit1': this.setSpeed(1); break;
      case 'Digit2': this.setSpeed(2); break;
      case 'Digit3': this.setSpeed(4); break;
      case 'Home': this.resetCamera(); break;
    }
  };

  // ---------- loop ----------
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.sim.update(dt * this.speed);
    this.flush();
    this.view.update(dt);

    this.frames++; this.frameAcc += dt;
    if (this.frameAcc >= 1) {
      this.fps = this.frames / this.frameAcc; this.frames = 0; this.frameAcc = 0;
      this.lowCd -= 1;
      if (this.qualitySetting === 'auto' && this.fps < 38 && this.lowCd <= 0) {
        const q = this.view.getQuality();
        const next = q === 'high' ? 'medium' : q === 'medium' ? 'low' : null;
        if (next) { this.view.setQuality(next); this.lowCd = 6; }
      }
    }
    this.emitAcc += dt;
    if (this.emitAcc > 0.2) { this.emitAcc = 0; if (this.mode === 'build') this.refreshTarget(); this.refresh(); }
  };

  private flush() { for (const ev of this.sim.drainEvents()) this.toast(ev.kind, ev.text); }
  private toast(kind: Toast['kind'], text: string) {
    this.toasts.push({ id: this.toastId++, kind, text });
    if (this.toasts.length > 4) this.toasts.shift();
    const id = this.toastId - 1;
    setTimeout(() => this.dismissToast(id), 4500);
  }

  private refresh() {
    const s = this.sim.s, sl = this.sim.slotsInfo(), nx = this.sim.nextLevel;
    const orders: OrderView[] = s.orders.slice().reverse().map(o => ({
      id: o.id, client: o.client, product: KINDS[o.kind], qty: o.qty, loaded: o.loaded, picked: o.picked,
      state: o.state, reward: o.reward, secondsLeft: Math.round(o.deadline - s.time), late: o.late,
      offerLeft: Math.max(0, Math.round(o.offerExpires - s.time)), timeLimit: o.timeLimit,
      canAccept: o.state === 'offer' && this.sim.available(o.kind) >= o.qty
    }));
    this.snap = {
      money: s.money, day: s.day, clock: this.sim.clock(), reputation: s.reputation,
      levelName: this.sim.level.name, levelId: s.level, levelCount: LEVELS.length,
      nextLevel: nx ? { name: nx.name, cost: nx.cost } : null,
      workers: this.sim.auxCount, maxWorkers: this.sim.level.maxWorkers,
      operators: this.sim.operatorCount, forklifts: s.forklifts.length, maxForklifts: this.sim.level.maxForklifts,
      forkQueue: this.sim.forkQueueLength(), forkliftCost: ECON.forkliftCost, operatorHire: ECON.operatorHire,
      palletSlotsUsed: sl.palletUsed, palletSlotsTotal: sl.palletTotal,
      orders, offersCount: orders.filter(o => o.state === 'offer').length, activeCount: orders.filter(o => o.state === 'active').length,
      ordersDone: s.stats.ordersDone, ordersLate: s.stats.ordersLate, ordersFailed: s.stats.ordersFailed,
      slotsUsed: sl.used, slotsTotal: sl.total, shelves: s.shelves.length,
      trucks: s.trucks.length, boxesStored: s.stats.boxesStored, trucksHandled: s.stats.trucksHandled, trucksRejected: s.stats.trucksRejected,
      lastReport: s.lastReport, speed: this.speed, mode: this.mode, rot: this.rot,
      pending: this.pending, hint: this.hint, hintBad: this.hintBad,
      quality: this.qualitySetting, fps: Math.round(this.fps),
      drainingShelves: s.shelves.filter(x => x.draining).length,
      coldBuild: this.coldBuild, moving: this.movingId !== null, night: s.night, palletCap: this.sim.palletCap(),
      machines: (Object.keys(MACHINES) as MachineKind[]).map(k => {
        const d = MACHINES[k];
        return {
          kind: k, name: d.name, cost: d.cost, owned: s.forklifts.filter(f => f.kind === k).length, cap: d.cap,
          driver: d.driver === 'operator' ? 'operador' : d.driver === 'aux' ? 'auxiliar' : 'autônomo',
          info: `alcance: nível ${d.cap + 1}${d.truck ? ' · descarrega caminhão' : ''}${d.fuel ? ' · combustível' : d.battery ? ' · bateria' : ''} · manut. R$ ${d.maint}/dia`,
          canBuy: s.money >= d.cost
        };
      }),
      machineCount: s.forklifts.length, machineMax: this.sim.level.maxForklifts * 2,
      operatedCount: s.forklifts.filter(f => MACHINES[f.kind].driver === 'operator').length, operatedMax: this.sim.level.maxForklifts,
      fleet: s.forklifts.map(f => ({
        id: f.id, kind: f.kind, name: MACHINES[f.kind].name, battery: Math.round(f.battery), repair: Math.ceil(f.repair),
        state: f.repair > 0 ? 'em conserto' : f.task ? 'trabalhando' : 'parada'
      })),
      conveyors: s.conveyors.length, docksCount: this.sim.docks.length, conveyorCost: ECON.conveyorCost, coldShelfCost: ECON.coldShelfCost, moveFee: ECON.moveShelfFee,
      rules: { ...s.rules },
      contracts: s.contracts.slice().reverse().map(c => ({
        id: c.id, client: c.client, product: KINDS[c.kind], qty: c.qty, everyDays: c.everyDays, cycles: c.cycles, state: c.state,
        fails: c.fails, price: c.perBoxPrice, offerLeft: Math.max(0, Math.round(c.offerExpires - s.time))
      })),
      stats: { breakdowns: s.stats.breakdowns, avarias: s.stats.avarias, returnsHandled: s.stats.returnsHandled },
      shelfCost: ECON.shelfCost, hireCost: ECON.hireCost, rentDay: this.sim.level.rent, salaryDay: ECON.salaryDay,
      toasts: this.toasts.slice(), touch: this.touch
    };
    this.listeners.forEach(f => f());
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    this.view.dispose();
  }
}
export { SHELF_SLOTS };
