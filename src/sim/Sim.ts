import { Grid, findPath, reachable } from './grid';
import { Rng } from './rng';
import {
  BAY_ROW, PAL_ROW, CLIENTS, DAY_LENGTH, ECON, HAND_MAX_LEVEL, KINDS, LEVELS, MACHINES, MAX_TRUCK_BOXES, MAX_TRUCK_PALLETS,
  PALLET_QTY, PARK_COLS, PRODUCTS, SHELF_LEVEL_Y, SHELF_SLOTS, STEP, WORKER_NAMES, type LevelDef, type MachineKind
} from './config';
import type {
  Bay, BeltItem, Cell, Contract, DayAccum, ForkTask, Forklift, Order, Rot, Shelf, SimEvent, SimState, Truck, Unit, Worker
} from './types';

const emptyAcc = (): DayAccum => ({
  handling: 0, storage: 0, outbound: 0, salaries: 0, rent: 0, maintenance: 0, fuel: 0, penalties: 0,
  boxesIn: 0, boxesOut: 0, trucks: 0, orders: 0, energy: 0
});

export const TRUCK_START_Z = -34;
export const TRUCK_DOCK_Z = -0.35;
export const RESERVED_MSG = 'Área reservada (doca, separação ou estacionamento)';
export const money = (v: number) => `R$ ${Math.round(v).toLocaleString('pt-BR')}`;

export function footprint(x: number, z: number, rot: Rot): Cell[] {
  return rot === 0 ? [{ x, z }, { x: x + 1, z }] : [{ x, z }, { x, z: z + 1 }];
}
export function shelfCenter(s: { x: number; z: number; rot: Rot }): { x: number; z: number } {
  return s.rot === 0 ? { x: s.x + 1, z: s.z + 0.5 } : { x: s.x + 0.5, z: s.z + 1 };
}
/** Posição (mundo) do centro de uma vaga da prateleira. */
export function slotWorld(s: { x: number; z: number; rot: Rot }, i: number): { x: number; z: number } {
  const c = shelfCenter(s), sx = (i & 1) - 0.5;
  return s.rot === 0 ? { x: c.x + sx, z: c.z } : { x: c.x, z: c.z - sx };
}
export const slotCell = (s: { x: number; z: number; rot: Rot }, i: number): Cell => {
  const p = slotWorld(s, i); return { x: Math.floor(p.x), z: Math.floor(p.z) };
};
/** Altura (m) em que o palete/caixa repousa na vaga. */
export const slotDeckY = (i: number) => SHELF_LEVEL_Y[i >> 1] + 0.09;
export const parkCell = (idx: number): Cell => ({ x: 1 + (idx % PARK_COLS), z: 1 + Math.floor(idx / PARK_COLS) });

const wrapPi = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export class Sim {
  s: SimState;
  events: SimEvent[] = [];
  private rng: Rng;
  private acc = 0;
  private nextId = 1;
  private fullWarnCd = 0;
  private planCd = 0;
  private drainNotified = new Set<number>();
  private beltCd: number[] = [];
  private contractCd = 90;

  constructor(seed = 1234, opts: { workers?: number; shelves?: boolean } = {}) {
    this.rng = new Rng(seed);
    const L = LEVELS[0];
    this.s = {
      time: 0, day: 1, dayTime: 0,
      money: ECON.startMoney, reputation: 50,
      level: 1, grid: new Grid(L.w, L.h),
      shelves: [], trucks: [], workers: [], forklifts: [], bays: [], orders: [], forkQueue: [],
      conveyors: [], belt: [], contracts: [], rules: { autoAccept: false, minPerBox: 90, maxActive: 4 }, night: false, returns: [],
      nextTruckIn: 5, nextOrderIn: 60, shelvesVersion: 1, levelVersion: 1,
      stats: { boxesStored: 0, palletsStored: 0, trucksHandled: 0, trucksRejected: 0, ordersDone: 0, ordersLate: 0, ordersFailed: 0, breakdowns: 0, avarias: 0, returnsHandled: 0 },
      acc: emptyAcc(), lastReport: null
    };
    this.setupLevelStructures();
    const nw = opts.workers ?? 2;
    for (let i = 0; i < nw; i++) this.addWorker('aux');
    if (opts.shelves !== false) {
      this.addShelfUnchecked(4, 5, 0);
      this.addShelfUnchecked(4, 8, 0);
    }
  }

  get level(): LevelDef { return LEVELS[this.s.level - 1]; }
  get nextLevel(): LevelDef | null { return LEVELS[this.s.level] ?? null; }
  get docks(): number[] { return this.level.docks; }
  get auxCount() { return this.s.workers.filter(w => w.role === 'aux').length; }
  get operatorCount() { return this.s.workers.filter(w => w.role === 'operator').length; }

  private emit(kind: SimEvent['kind'], text: string) { this.events.push({ kind, text }); }
  drainEvents(): SimEvent[] { const e = this.events; this.events = []; return e; }

  private setupLevelStructures() {
    const s = this.s;
    this.docks.forEach((d, di) => {
      if (s.bays.some(b => b.dock === di)) return;
      for (let x = d - 2; x <= d + 2; x++) {
        s.bays.push({ id: this.nextId++, x, z: BAY_ROW, dock: di, type: 'sep', incoming: 0, rkind: null, unit: null, lock: false, picks: 0, idle: 0 });
        s.grid.setBlocked(x, BAY_ROW, true);
      }
      for (const x of [d - 3, d - 2, d + 2, d + 3]) {
        s.bays.push({ id: this.nextId++, x, z: PAL_ROW, dock: di, type: 'pal', incoming: 0, rkind: null, unit: null, lock: false, picks: 0, idle: 0 });
        s.grid.setBlocked(x, PAL_ROW, true);
      }
    });
  }

  // ---------- Passo de tempo ----------
  update(dt: number) {
    this.acc += dt;
    let guard = 0;
    while (this.acc >= STEP && guard++ < 200) { this.step(STEP); this.acc -= STEP; }
    if (guard >= 200) this.acc = 0;
  }

  private step(dt: number) {
    const s = this.s;
    s.time += dt; s.dayTime += dt;
    this.fullWarnCd = Math.max(0, this.fullWarnCd - dt);
    this.spawnTrucks(dt);
    this.genOrders(dt);
    this.genContracts(dt);
    this.updateBelts(dt);
    this.applyRules();
    this.planCd -= dt;
    if (this.planCd <= 0) { this.planCd = 0.5; this.planReplenish(); this.planReturns(0.5); }
    for (const t of s.trucks.slice()) this.updateTruck(t, dt);
    this.updateOrders();
    this.assignWorkers();
    this.assignForklifts();
    for (const w of s.workers) this.updateWorker(w, dt);
    for (const f of s.forklifts) {
      const d0 = f.dist;
      this.updateForklift(f, dt);
      if (f.kind === 'elec') f.battery = Math.max(0, f.battery - (f.dist - d0) * 0.55);
    }
    if (s.dayTime >= DAY_LENGTH) this.endDay();
  }

  // ---------- Estoque ----------
  stockOf(kind: number): number {
    let n = 0;
    for (const sh of this.s.shelves) for (const u of sh.slots) if (u && u.kind === kind) n += u.qty;
    for (const b of this.s.bays) if (b.unit && b.unit.kind === kind) n += b.unit.qty;
    for (const f of this.s.forklifts) if (f.load && f.load.kind === kind) n += f.load.qty;
    return n;
  }
  /** Caixas que pedidos ativos ainda precisam tirar do estoque. */
  committed(kind: number): number {
    let n = 0;
    for (const o of this.s.orders) if (o.state === 'active' && o.kind === kind) n += o.qty - o.picked;
    return n;
  }
  available(kind: number) { return this.stockOf(kind) - this.committed(kind); }

  private coverage(kind: number): number {
    let n = 0;
    for (const sh of this.s.shelves) sh.slots.forEach((u, i) => {
      if (u && !u.pallet && u.kind === kind && !sh.reserved[i] && (i >> 1) <= HAND_MAX_LEVEL) n += 1;
    });
    for (const b of this.s.bays) if (b.type === 'sep' && b.unit && b.unit.kind === kind) n += b.unit.qty - b.picks;
    for (const t of this.s.forkQueue) if (t.type === 'repl' && t.kind === kind) n += t.qty;
    for (const f of this.s.forklifts) if (f.task?.type === 'repl' && f.task.kind === kind) n += f.task.qty;
    return n;
  }

  slotsInfo() {
    let total = 0, used = 0, palletTotal = 0, palletUsed = 0;
    for (const sh of this.s.shelves) {
      for (let i = 0; i < SHELF_SLOTS; i++) {
        const u = sh.slots[i];
        total++; if (u) used++;
        if ((i >> 1) > HAND_MAX_LEVEL) { palletTotal++; if (u) palletUsed++; }
      }
    }
    return { total, used, palletTotal, palletUsed };
  }

  // ---------- Caminhões ----------
  private freeDocks(): number[] {
    return this.docks.map((_, i) => i).filter(i => !this.s.trucks.some(t => t.dock === i));
  }

  private spawnTrucks(dt: number) {
    const s = this.s;
    // expedição tem prioridade sobre recebimento
    const waitingOut = s.orders.filter(o => o.state === 'active' && o.truckId === null);
    for (const o of waitingOut) {
      const free = this.freeDocks();
      if (!free.length) break;
      const dock = free[0];
      const t: Truck = {
        id: this.nextId++, dock, state: 'arriving', dir: 'out', pallets: false, orderId: o.id, loaded: 0,
        z: TRUCK_START_Z, speed: 6, cargo: [], total: o.qty, assigned: 0, doorTimer: 1.5, waited: 0, patience: Infinity
      };
      s.trucks.push(t); o.truckId = t.id;
      this.emit('info', `Caminhão de expedição a caminho da Doca ${dock + 1} (${o.client})`);
    }
    s.nextTruckIn -= dt;
    if (s.nextTruckIn > 0) return;
    if (waitingOut.some(o => o.truckId === null)) { s.nextTruckIn = 4; return; }
    const free = this.freeDocks();
    if (!free.length) { s.nextTruckIn = 5; return; }
    const dock = free[this.rng.int(0, free.length - 1)];
    const lv = s.level;
    let pallets = false, n = 0, cargo: number[] = [], note = '';
    const ret = s.returns.shift();
    if (ret) {
      n = Math.min(ret.qty, MAX_TRUCK_BOXES); cargo = new Array(n).fill(ret.kind);
      note = `Devolução de cliente: ${n} cx de ${KINDS[ret.kind]} a caminho da Doca ${dock + 1}`; s.stats.returnsHandled++;
    } else {
      const coldKinds = this.allowedKinds(false, true);
      const coldTruck = s.shelves.some(x => x.cold) && coldKinds.length > 0 && this.rng.next() < 0.22;
      pallets = !coldTruck && this.truckService() && this.rng.next() < 0.35;
      if (coldTruck) {
        n = Math.min(MAX_TRUCK_BOXES, this.rng.int(4 + lv, 7 + lv * 2));
        cargo = new Array(n).fill(coldKinds[this.rng.int(0, coldKinds.length - 1)]);
        note = `Caminhão refrigerado com ${n} cx a caminho da Doca ${dock + 1}`;
      } else {
        const pool = this.allowedKinds(pallets, false);
        n = pallets ? Math.min(MAX_TRUCK_PALLETS, this.rng.int(2, 3 + lv)) : Math.min(MAX_TRUCK_BOXES, this.rng.int(5 + lv * 2, 8 + lv * 4));
        for (let k = 0; k < n; k++) cargo.push(pool[this.rng.int(0, pool.length - 1)]);
      }
    }
    s.trucks.push({
      id: this.nextId++, dock, state: 'arriving', dir: 'in', pallets, orderId: null, loaded: 0,
      z: TRUCK_START_Z, speed: 6, cargo, total: n, assigned: 0, doorTimer: 1.5, waited: 0,
      patience: pallets ? 90 + 20 * n : 70 + 12 * n
    });
    s.acc.trucks++;
    this.emit('info', note || (pallets
      ? `Caminhão com ${n} paletes a caminho da Doca ${dock + 1}`
      : `Caminhão com ${n} caixas a caminho da Doca ${dock + 1}`));
    const base = 60 - 0.4 * s.reputation;
    s.nextTruckIn = (base / Math.sqrt(this.docks.length)) * (0.8 + this.rng.next() * 0.4) * (s.night ? ECON.nightTrafficFactor : 1);
  }

  private updateTruck(t: Truck, dt: number) {
    const s = this.s;
    if (t.state === 'arriving') {
      t.speed = Math.max(1.2, Math.min(7, 1.2 + (TRUCK_DOCK_Z - t.z) * 0.9));
      t.z += t.speed * dt;
      if (t.z >= TRUCK_DOCK_Z) { t.z = TRUCK_DOCK_Z; t.speed = 0; t.state = 'docked'; }
    } else if (t.state === 'docked') {
      if (t.doorTimer > 0) { t.doorTimer -= dt; return; }
      if (t.dir === 'out') { this.updateOutboundTruck(t); return; }
      t.waited += dt;
      if (t.cargo.length === 0 && t.assigned === 0) {
        t.state = 'leaving'; t.speed = 0;
        s.stats.trucksHandled++;
        s.reputation = Math.min(100, s.reputation + 0.8);
        this.emit('good', `Doca ${t.dock + 1} liberada: ${t.total} ${t.pallets ? 'paletes' : 'caixas'} recebidos`);
      } else if (t.waited > t.patience) {
        const rejected = t.cargo.length;
        const fine = rejected * (t.pallets ? ECON.palletRejectPenalty : ECON.rejectPenalty);
        s.money -= fine; s.acc.penalties += fine;
        s.stats.trucksRejected++;
        s.reputation = Math.max(0, s.reputation - 4);
        for (const w of s.workers) {
          if (w.task && w.task.type === 'in' && w.task.truckId === t.id && (w.state === 'toPickup' || w.state === 'pickup')) this.cancelWorkerTask(w);
        }
        for (const f of s.forklifts) {
          if (f.task?.type === 'in' && f.task.truckId === t.id && (f.state === 'toSrc' || f.state === 'raiseSrc')) this.cancelForkTask(f);
        }
        t.cargo = []; t.assigned = 0; t.state = 'leaving'; t.speed = 0;
        this.emit('bad', `Caminhão desistiu: ${rejected} ${t.pallets ? 'paletes' : 'caixas'} recusados (multa ${money(fine)})`);
      }
    } else {
      t.speed = Math.min(9, t.speed + 4 * dt);
      t.z -= t.speed * dt;
      if (t.z < TRUCK_START_Z) s.trucks.splice(s.trucks.indexOf(t), 1);
    }
  }

  private updateOutboundTruck(t: Truck) {
    const o = this.s.orders.find(x => x.id === t.orderId);
    if (!o || o.state !== 'active') { t.state = 'leaving'; t.speed = 0; return; }
    if (o.loaded >= o.qty) { this.settleOrder(o, t); return; }
    // tem que aguardar tarefas em andamento; falha se estourar prazo + tolerância
    if (this.s.time > o.deadline + ECON.orderGrace) this.failOrder(o, t);
  }

  // ---------- Pedidos ----------
  private genOrders(dt: number) {
    const s = this.s;
    s.nextOrderIn -= dt;
    if (s.nextOrderIn > 0) return;
    s.nextOrderIn = (25 + this.rng.next() * 25) * (s.night ? ECON.nightTrafficFactor : 1);
    const offers = s.orders.filter(o => o.state === 'offer').length;
    if (offers >= 2 + s.level) return;
    const kinds = KINDS.map((_, k) => k).filter(k => this.available(k) >= 2);
    if (!kinds.length) return;
    const kind = kinds[this.rng.int(0, kinds.length - 1)];
    const maxQ = Math.min(this.available(kind), 3 + s.level * 2);
    const qty = this.rng.int(2, Math.max(2, maxQ));
    const timeLimit = 70 + qty * 18 + this.rng.int(0, 40);
    const rush = timeLimit < 120 ? 0.25 : 0;
    const o: Order = {
      id: this.nextId++, client: CLIENTS[this.rng.int(0, CLIENTS.length - 1)], kind, qty, state: 'offer',
      reward: Math.round(qty * ECON.outFeeBox * (1 + rush)), timeLimit, offerExpires: s.time + 150,
      deadline: 0, late: false, picked: 0, pending: 0, loaded: 0, truckId: null, contractId: null
    };
    s.orders.push(o);
    this.emit('info', `Novo pedido: ${o.client} quer ${qty} cx de ${KINDS[kind]} (${money(o.reward)})`);
  }

  acceptOrder(id: number): string | null {
    const s = this.s;
    const o = s.orders.find(x => x.id === id);
    if (!o || o.state !== 'offer') return 'Pedido indisponível';
    if (this.available(o.kind) < o.qty) return `Estoque insuficiente de ${KINDS[o.kind]}`;
    if (s.orders.filter(x => x.state === 'active').length >= 3 + s.level) return 'Muitos pedidos em andamento';
    o.state = 'active'; o.deadline = s.time + o.timeLimit;
    s.acc.orders++;
    this.emit('good', `Pedido aceito: ${o.client} (${o.qty} cx de ${KINDS[o.kind]})`);
    return null;
  }
  declineOrder(id: number) {
    const o = this.s.orders.find(x => x.id === id);
    if (o && o.state === 'offer') o.state = 'expired';
  }

  private updateOrders() {
    const s = this.s;
    for (const o of s.orders) {
      if (o.state === 'offer' && s.time > o.offerExpires) o.state = 'expired';
      if (o.state === 'active' && !o.late && s.time > o.deadline) {
        o.late = true;
        this.emit('bad', `Pedido de ${o.client} está atrasado!`);
      }
    }
    const done = s.orders.filter(o => o.state !== 'offer' && o.state !== 'active');
    if (done.length > 8) {
      const drop = new Set(done.slice(0, done.length - 8).map(o => o.id));
      s.orders = s.orders.filter(o => !drop.has(o.id));
    }
  }

  private settleOrder(o: Order, t: Truck) {
    const s = this.s;
    const pay = Math.round(o.reward * (o.late ? ECON.lateFactor : 1));
    s.money += pay; s.acc.outbound += pay; s.acc.boxesOut += o.qty;
    if (o.late) { o.state = 'late'; s.stats.ordersLate++; s.reputation = Math.max(0, s.reputation - 2); }
    else { o.state = 'done'; s.stats.ordersDone++; s.reputation = Math.min(100, s.reputation + 1.5); }
    t.state = 'leaving'; t.speed = 0;
    this.emit(o.late ? 'info' : 'good', `Pedido entregue${o.late ? ' com atraso' : ''}: ${o.client} (+${money(pay)})`);
    if (o.contractId !== null) this.contractResult(o, true);
    if (!PRODUCTS[o.kind].heavy && this.rng.next() < ECON.returnChance) s.returns.push({ kind: o.kind, qty: Math.max(1, Math.floor(o.qty / 3)) });
  }

  private failOrder(o: Order, t: Truck | null) {
    const s = this.s;
    const fine = Math.round(o.reward * ECON.failPenaltyFactor);
    s.money -= fine; s.acc.penalties += fine;
    o.state = 'failed'; s.stats.ordersFailed++;
    s.reputation = Math.max(0, s.reputation - 6);
    for (const w of s.workers) if (w.task?.orderId === o.id) this.cancelWorkerTask(w);
    if (t) { t.state = 'leaving'; t.speed = 0; }
    this.emit('bad', `Pedido de ${o.client} falhou (multa ${money(fine)})`);
    if (o.contractId !== null) this.contractResult(o, false);
  }

  // ---------- Funcionários ----------
  private addWorker(role: 'aux' | 'operator'): Worker {
    const s = this.s;
    const dockX = this.docks[0];
    const id = this.nextId++;
    const n = this.auxCount, m = this.operatorCount;
    const w: Worker = {
      id, name: WORKER_NAMES[s.workers.length % WORKER_NAMES.length], role, driving: false, drivingKind: null, rest: null,
      x: role === 'aux' ? dockX + 0.5 + (n % 3 - 1) * 0.9 : 1.5 + (m % PARK_COLS),
      z: role === 'aux' ? 1.5 + Math.floor(n / 3) * 0.9 : 2.5,
      heading: Math.PI, state: 'idle', path: [], pi: 0, carrying: null, task: null,
      timer: 0, cooldown: 0, moving: false,
      vest: role === 'operator' ? 1 : n % 2, skin: s.workers.length % 3
    };
    s.workers.push(w);
    return w;
  }

  hireWorker(): string | null {
    const s = this.s;
    if (this.auxCount >= this.level.maxWorkers) return 'Limite de funcionários deste galpão atingido';
    if (s.money < ECON.hireCost) return 'Saldo insuficiente';
    s.money -= ECON.hireCost;
    const w = this.addWorker('aux');
    this.emit('good', `${w.name} contratado(a)`);
    return null;
  }
  hireOperator(): string | null {
    const s = this.s;
    if (this.operatorCount >= this.level.maxForklifts) return 'Limite de operadores deste galpão atingido';
    if (s.money < ECON.operatorHire) return 'Saldo insuficiente';
    s.money -= ECON.operatorHire;
    const w = this.addWorker('operator');
    this.emit('good', `Operador ${w.name} habilitado e contratado`);
    return null;
  }
  buyForklift(): string | null { return this.buyMachine('fork'); }
  buyMachine(kind: MachineKind): string | null {
    const s = this.s, def = MACHINES[kind];
    if (def.driver === 'operator' && s.forklifts.filter(f => MACHINES[f.kind].driver === 'operator').length >= this.level.maxForklifts)
      return 'Limite de empilhadeiras deste galpão atingido';
    if (s.forklifts.length >= this.level.maxForklifts * 2) return 'Limite de máquinas deste galpão atingido';
    if (s.money < def.cost) return 'Saldo insuficiente';
    s.money -= def.cost;
    const idx = s.forklifts.length, pc = parkCell(idx);
    s.forklifts.push({
      id: this.nextId++, kind, battery: 100, repair: 0, x: pc.x + 0.5, z: pc.z + 0.5, heading: Math.PI, state: 'idle', path: [], pi: 0,
      load: null, forkH: 0.15, forkTarget: 0.15, timer: 0, wait: 0, operatorId: null, task: null, parkIdx: idx, moving: false, dist: 0
    });
    this.emit('good', def.driver === 'operator' ? `${def.name} comprada (precisa de um operador)`
      : def.driver === 'aux' ? `${def.name} comprada (usa um auxiliar livre)` : `${def.name} comprado (trabalha sozinho)`);
    return null;
  }

  private cellOf(w: { x: number; z: number }): Cell { return { x: Math.floor(w.x), z: Math.floor(w.z) }; }
  /** Auxiliares usam as laterais da porta (d±1); a empilhadeira usa o centro (d). */
  private dockCellFor(truck: Truck, id: number, fork = false): Cell {
    return { x: this.docks[truck.dock] + (fork ? 0 : (id % 2 === 0 ? -1 : 1)), z: 0 };
  }

  private accessCellsOf(fp: Cell[], extra?: Set<number>): Cell[] {
    const g = this.s.grid;
    const own = new Set(fp.map(c => g.idx(c.x, c.z)));
    const out = new Map<number, Cell>();
    for (const c of fp) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = c.x + dx, nz = c.z + dz;
        if (!g.isFree(nx, nz)) continue;
        const i = g.idx(nx, nz);
        if (own.has(i) || (extra && extra.has(i))) continue;
        out.set(i, { x: nx, z: nz });
      }
    }
    return [...out.values()];
  }

  private findFreeSlot(from: Cell, pallet: boolean, kind?: number, cap?: number): { shelf: Shelf; i: number } | null {
    const cold = kind !== undefined && !!PRODUCTS[kind]?.cold;
    const capMax = cap ?? this.palletCap();
    let best: { shelf: Shelf; i: number } | null = null, bestScore = Infinity;
    for (const sh of this.s.shelves) {
      if (sh.draining) continue;                 // esvaziando: não recebe nada até ser liberada
      if (sh.cold !== cold) continue;            // produto refrigerado só em prateleira refrigerada (e vice-versa)
      const c = shelfCenter(sh);
      const d = Math.hypot(c.x - from.x, c.z - from.z);
      for (let i = 0; i < SHELF_SLOTS; i++) {
        if (sh.slots[i] || sh.reserved[i]) continue;
        const lvl = i >> 1;
        if (!pallet && lvl > HAND_MAX_LEVEL) continue;       // nível alto: só empilhadeira
        if (pallet && lvl > capMax) continue;                // além do alcance das máquinas disponíveis
        const score = d + (pallet ? (capMax - lvl) * 3 : lvl * 0.3);   // paletes preferem o alto; caixas, o chão
        if (score < bestScore) { bestScore = score; best = { shelf: sh, i }; }
      }
    }
    return best;
  }

  private findBoxSource(kind: number, from: Cell):
    { bay: Bay } | { shelf: Shelf; i: number } | null {
    let best: { bay: Bay } | { shelf: Shelf; i: number } | null = null, bestScore = Infinity;
    for (const b of this.s.bays) {
      if (b.type !== 'sep' || !b.unit || b.unit.kind !== kind || b.unit.qty - b.picks <= 0) continue;
      const sc = Math.hypot(b.x - from.x, b.z - from.z) - 3;
      if (sc < bestScore) { bestScore = sc; best = { bay: b }; }
    }
    for (const sh of this.s.shelves) {
      sh.slots.forEach((u, i) => {
        if (!u || u.pallet || u.kind !== kind || sh.reserved[i] || (i >> 1) > HAND_MAX_LEVEL) return;
        const c = slotWorld(sh, i);
        const sc = Math.hypot(c.x - from.x, c.z - from.z) - (sh.draining ? 6 : 0);
        if (sc < bestScore) { bestScore = sc; best = { shelf: sh, i }; }
      });
    }
    return best;
  }

  /** Máquinas que realmente podem trabalhar (têm quem as conduza). */
  private usable(f: Forklift): boolean {
    const d = MACHINES[f.kind];
    return d.driver === 'none' || (d.driver === 'operator' ? this.operatorCount > 0 : this.auxCount > 0);
  }
  private forkService(): boolean { return this.s.forklifts.some(f => this.usable(f)); }
  /** Pode descarregar paletes de caminhão (empilhadeiras com operador). */
  private truckService(): boolean { return this.s.forklifts.some(f => MACHINES[f.kind].truck && this.usable(f)); }
  /** Maior nível de prateleira alcançado pelas máquinas disponíveis (-1 = nenhuma). */
  palletCap(): number { let c = -1; for (const f of this.s.forklifts) if (this.usable(f)) c = Math.max(c, MACHINES[f.kind].cap); return c; }
  private allowedKinds(pallets: boolean, cold: boolean): number[] {
    const out: number[] = [];
    PRODUCTS.forEach((p, i) => { if (p.minLevel <= this.s.level && p.cold === cold && (!p.heavy || pallets)) out.push(i); });
    return out;
  }

  /** Baia de paletização: a que já monta palete do mesmo produto, ou uma vazia. */
  private findPalBay(kind: number, from: Cell): Bay | null {
    let best: Bay | null = null, bs = Infinity;
    for (const b of this.s.bays) {
      if (b.type !== 'pal' || b.lock) continue;
      const k = b.unit ? b.unit.kind : b.rkind;
      const qty = (b.unit?.qty ?? 0) + b.incoming;
      let sc = Math.hypot(b.x - from.x, b.z - from.z);
      if (k === null) { /* vazia */ }
      else if (k === kind && qty < PALLET_QTY) sc -= 20;
      else continue;
      if (sc < bs) { bs = sc; best = b; }
    }
    return best;
  }
  private palBayAny(): boolean {
    return this.s.bays.some(b => b.type === 'pal' && !b.lock && (b.unit ? (b.unit.qty + b.incoming) < PALLET_QTY : b.rkind === null));
  }

  private assignWorkers() {
    const s = this.s;
    for (const w of s.workers) {
      if (w.role !== 'aux' || (w.state !== 'idle' && w.state !== 'toRest') || w.cooldown > 0) continue;
      // candidato de recebimento (caixas)
      let inTruck: Truck | null = null, inRem = 0;
      for (const t of s.trucks) {
        if (t.dir !== 'in' || t.pallets || t.state !== 'docked' || t.doorTimer > 0) continue;
        const r = t.cargo.length - t.assigned;
        if (r > inRem) { inRem = r; inTruck = t; }
      }
      // candidato de expedição
      let outOrder: Order | null = null, outTruck: Truck | null = null;
      for (const o of s.orders) {
        if (o.state !== 'active' || o.truckId === null || o.qty - o.picked - o.pending <= 0) continue;
        const t = s.trucks.find(x => x.id === o.truckId);
        if (!t || t.state !== 'docked' || t.doorTimer > 0) continue;
        if (!outOrder || o.deadline < outOrder.deadline) { outOrder = o; outTruck = t; }
      }
      const inUrg = inTruck ? inTruck.patience - inTruck.waited : Infinity;
      const outUrg = outOrder ? outOrder.deadline + ECON.orderGrace - s.time : Infinity;
      let done = false;
      if (outOrder && outTruck && outUrg <= inUrg) done = this.startOutTask(w, outOrder, outTruck);
      if (!done && inTruck) done = this.startInTask(w, inTruck);
      if (!done && outOrder && outTruck && outUrg > inUrg) done = this.startOutTask(w, outOrder, outTruck);
      if (!done) done = this.startRelTask(w);            // sem urgência: esvazia prateleiras marcadas
      if (!done) { w.cooldown = 0.6; if (w.state === 'idle') this.sendToRest(w); }
    }
  }

  // ----- área de espera: auxiliares sem tarefa saem das faixas de circulação -----
  private isLaneCell(x: number, z: number): boolean {
    for (const d of this.docks) if (z <= BAY_ROW + 1 && Math.abs(x - d) <= 3) return true;
    return x <= PARK_COLS + 1 && z <= BAY_ROW + 1;
  }
  private restCellFor(w: Worker): Cell | null {
    const g = this.s.grid, taken = new Set<number>();
    for (const o of this.s.workers) if (o !== w && o.rest) taken.add(g.idx(o.rest.x, o.rest.z));
    const ref = { x: this.docks[0], z: 0 };
    let best: Cell | null = null, bs = Infinity;
    for (let z = 0; z <= 2; z++) for (let x = 0; x < g.w; x++) {
      if (!g.isFree(x, z) || this.isLaneCell(x, z) || taken.has(g.idx(x, z))) continue;
      const sc = Math.hypot(x - ref.x, z - ref.z) + z * 0.8;
      if (sc < bs) { bs = sc; best = { x, z }; }
    }
    return best;
  }
  private sendToRest(w: Worker) {
    const g = this.s.grid, me = this.cellOf(w);
    if (w.rest && (!g.isFree(w.rest.x, w.rest.z) || this.isLaneCell(w.rest.x, w.rest.z))) w.rest = null;
    if (!w.rest) w.rest = this.restCellFor(w);
    if (!w.rest || (me.x === w.rest.x && me.z === w.rest.z)) return;
    const path = findPath(g, me, [w.rest]);
    if (path && path.length > 1) { w.path = path; w.pi = 1; w.state = 'toRest'; }
  }
  /** Libera o caminho da empilhadeira: o auxiliar parado dá um passo para o lado. */
  private yieldWorker(w: Worker, keep: Set<number>) {
    const g = this.s.grid, me = this.cellOf(w);
    const busy = this.stationaryCells();
    for (let r = 1; r <= 3; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = me.x + dx, z = me.z + dz;
      if (!g.isFree(x, z)) continue;
      const i = g.idx(x, z);
      if (keep.has(i) || busy.has(i)) continue;
      const path = findPath(g, me, [{ x, z }]);
      if (!path || path.length < 2) continue;
      w.rest = { x, z }; w.path = path; w.pi = 1; w.state = 'toRest';
      return;
    }
  }
  private stationaryCells(): Set<number> {
    const set = new Set<number>(), g = this.s.grid;
    for (const w of this.s.workers) {
      if (w.role !== 'aux' || w.driving) continue;
      if (w.state === 'idle' || w.state === 'pickup' || w.state === 'store' || w.state === 'pickSrc' || w.state === 'loadOut') {
        const c = this.cellOf(w); if (g.inside(c.x, c.z)) set.add(g.idx(c.x, c.z));
      }
    }
    return set;
  }

  private startInTask(w: Worker, truck: Truck): boolean {
    const s = this.s;
    const pickup = this.dockCellFor(truck, w.id);
    let slot: { shelf: Shelf; i: number } | null = null;
    const palMode = this.forkService() && this.palBayAny();     // com empilhadeira: monta palete no chão
    if (!palMode) {
      slot = this.findFreeSlot(pickup, false, truck.cargo[truck.cargo.length - 1 - truck.assigned]);
      if (!slot) {
        if (this.fullWarnCd <= 0) { this.emit('bad', 'Armazenagem manual cheia: construa mais prateleiras'); this.fullWarnCd = 25; }
        return false;
      }
    }
    const path = findPath(s.grid, this.cellOf(w), [pickup]);
    if (!path) return false;
    if (slot) slot.shelf.reserved[slot.i] = true;
    truck.assigned++;
    w.task = {
      type: 'in', truckId: truck.id, shelfId: slot ? slot.shelf.id : 0, slot: slot ? slot.i : -1, bayId: null, orderId: null,
      pickup, dstBayId: null, dstShelfId: null, dstSlot: 0
    };
    w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toPickup';
    return true;
  }

  private startOutTask(w: Worker, o: Order, truck: Truck): boolean {
    const s = this.s;
    const dockCell = this.dockCellFor(truck, w.id);
    const src = this.findBoxSource(o.kind, dockCell);
    if (!src) return false;
    let goals: Cell[];
    if ('bay' in src) goals = this.accessCellsOf([{ x: src.bay.x, z: src.bay.z }]);
    else goals = this.accessCellsOf([slotCell(src.shelf, src.i)]);
    const path = findPath(s.grid, this.cellOf(w), goals);
    if (!path) return false;
    if ('bay' in src) src.bay.picks++; else src.shelf.reserved[src.i] = true;
    o.pending++;
    w.task = {
      type: 'out', truckId: truck.id, orderId: o.id,
      shelfId: 'bay' in src ? 0 : src.shelf.id, slot: 'bay' in src ? 0 : src.i, bayId: 'bay' in src ? src.bay.id : null,
      pickup: dockCell, dstBayId: null, dstShelfId: null, dstSlot: 0
    };
    w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toSrc';
    return true;
  }

  /** Remanejamento: leva caixas soltas de uma prateleira em esvaziamento para outro lugar. */
  private startRelTask(w: Worker): boolean {
    const s = this.s;
    for (const sh of s.shelves) {
      if (!sh.draining) continue;
      for (let i = 0; i < SHELF_SLOTS; i++) {
        const u = sh.slots[i];
        if (!u || u.pallet || sh.reserved[i]) continue;
        const from = { x: sh.x, z: sh.z };
        const dstBay = this.forkService() ? this.findPalBay(u.kind, from) : null;
        const dst = dstBay ? null : this.findFreeSlot(from, false, u.kind);
        if (!dstBay && !dst) {
          if (this.fullWarnCd <= 0) { this.emit('bad', 'Sem espaço para esvaziar a prateleira: construa outra ou libere vagas'); this.fullWarnCd = 25; }
          return false;
        }
        const path = findPath(s.grid, this.cellOf(w), this.accessCellsOf([slotCell(sh, i)]));
        if (!path) continue;
        sh.reserved[i] = true;
        if (dstBay) { dstBay.incoming++; dstBay.rkind = u.kind; } else dst!.shelf.reserved[dst!.i] = true;
        w.task = {
          type: 'rel', truckId: 0, shelfId: sh.id, slot: i, bayId: null, orderId: null, pickup: { x: 0, z: 0 },
          dstBayId: dstBay ? dstBay.id : null, dstShelfId: dst ? dst.shelf.id : null, dstSlot: dst ? dst.i : 0
        };
        w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toSrc';
        return true;
      }
    }
    return false;
  }

  private releaseRelDst(t: { dstBayId: number | null; dstShelfId: number | null; dstSlot: number }) {
    if (t.dstBayId !== null) {
      const b = this.s.bays.find(x => x.id === t.dstBayId);
      if (b) { b.incoming = Math.max(0, b.incoming - 1); if (b.incoming === 0) b.rkind = null; }
    } else if (t.dstShelfId !== null) {
      const sh = this.s.shelves.find(x => x.id === t.dstShelfId); if (sh) sh.reserved[t.dstSlot] = false;
    }
  }

  private cancelWorkerTask(w: Worker) {
    const t = w.task;
    if (t) {
      if (t.type === 'in') {
        if (t.slot >= 0) { const sh = this.s.shelves.find(x => x.id === t.shelfId); if (sh) sh.reserved[t.slot] = false; }
        const tr = this.s.trucks.find(x => x.id === t.truckId);
        if (tr && (w.state === 'toPickup' || w.state === 'pickup')) tr.assigned = Math.max(0, tr.assigned - 1);
      } else if (t.type === 'rel') {
        const sh = this.s.shelves.find(x => x.id === t.shelfId);
        if (sh) {
          if (w.carrying !== null && !sh.slots[t.slot]) sh.slots[t.slot] = { kind: w.carrying, qty: 1, pallet: false, storedDay: this.s.day };
          sh.reserved[t.slot] = false;
        }
        this.releaseRelDst(t);
        this.s.shelvesVersion++;
        w.carrying = null;
      } else {
        const o = this.s.orders.find(x => x.id === t.orderId);
        if (w.state === 'toSrc' || w.state === 'pickSrc') {
          if (t.bayId !== null) { const b = this.s.bays.find(x => x.id === t.bayId); if (b) b.picks = Math.max(0, b.picks - 1); }
          else { const sh = this.s.shelves.find(x => x.id === t.shelfId); if (sh) sh.reserved[t.slot] = false; }
          if (o) o.pending = Math.max(0, o.pending - 1);
        }
        w.carrying = null;
      }
    }
    w.task = null; w.state = 'idle'; w.path = []; w.pi = 0; w.cooldown = 1; w.moving = false;
  }

  private turnTo(w: { heading: number }, desired: number, dt: number, rate = 9) {
    const d = wrapPi(desired - w.heading);
    const m = rate * dt;
    w.heading = wrapPi(w.heading + Math.max(-m, Math.min(m, d)));
  }

  private moveAlong(w: Worker, dt: number): boolean {
    if (w.pi >= w.path.length) { w.moving = false; return true; }
    const tx = w.path[w.pi].x + 0.5, tz = w.path[w.pi].z + 0.5;
    const dx = tx - w.x, dz = tz - w.z;
    const dist = Math.hypot(dx, dz);
    const step = ECON.workerSpeed * dt;
    if (dist > 0.001) this.turnTo(w, Math.atan2(dx, dz), dt);
    if (dist <= step) { w.x = tx; w.z = tz; w.pi++; }
    else { w.x += (dx / dist) * step; w.z += (dz / dist) * step; }
    w.moving = true;
    if (w.pi >= w.path.length) { w.moving = false; return true; }
    return false;
  }

  private updateWorker(w: Worker, dt: number) {
    const s = this.s;
    w.cooldown = Math.max(0, w.cooldown - dt);
    switch (w.state) {
      case 'idle': w.moving = false; break;
      // ----- recebimento -----
      case 'toPickup':
        if (this.moveAlong(w, dt)) { w.state = 'pickup'; w.timer = 0.8; }
        break;
      case 'pickup': {
        w.moving = false;
        this.turnTo(w, Math.PI, dt);
        w.timer -= dt;
        if (w.timer > 0) break;
        const t = s.trucks.find(x => x.id === w.task!.truckId);
        if (!t || t.state !== 'docked' || t.cargo.length === 0) { this.cancelWorkerTask(w); break; }
        const task = w.task!;
        const kind = t.cargo[t.cargo.length - 1];
        let goals: Cell[];
        if (task.slot < 0) {
          // modo paletização: decide agora (o produto já é conhecido) em qual palete montar
          const pb = this.findPalBay(kind, this.cellOf(w));
          if (pb) { goals = this.accessCellsOf([{ x: pb.x, z: pb.z }]); task.dstBayId = pb.id; }
          else {
            const slot = this.findFreeSlot(this.cellOf(w), false, kind);
            if (!slot) { this.cancelWorkerTask(w); w.cooldown = 2; break; }
            task.shelfId = slot.shelf.id; task.slot = slot.i; slot.shelf.reserved[slot.i] = true;
            goals = this.accessCellsOf([slotCell(slot.shelf, slot.i)]);
          }
        } else {
          goals = this.accessCellsOf([slotCell(this.shelfOf(task.shelfId), task.slot)]);
        }
        const path = findPath(s.grid, this.cellOf(w), goals);
        if (!path) { this.cancelWorkerTask(w); w.cooldown = 2; break; }
        if (task.dstBayId !== null) { const pb = this.bayOf(task.dstBayId); pb.incoming++; pb.rkind = kind; }
        w.carrying = t.cargo.pop()!;
        t.assigned--;
        w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toShelf';
        break;
      }
      case 'toShelf':
        if (this.moveAlong(w, dt)) { w.state = 'store'; w.timer = 0.8; }
        break;
      case 'store': {
        w.moving = false;
        const task = w.task!;
        const c = task.dstBayId !== null
          ? { x: this.bayOf(task.dstBayId).x + 0.5, z: this.bayOf(task.dstBayId).z + 0.5 }
          : slotWorld(this.shelfOf(task.shelfId), task.slot);
        this.turnTo(w, Math.atan2(c.x - w.x, c.z - w.z), dt);
        w.timer -= dt;
        if (w.timer > 0) break;
        if (task.dstBayId !== null) this.depositInBay(this.bayOf(task.dstBayId), w.carrying ?? 0);
        else {
          const sh = this.shelfOf(task.shelfId);
          sh.slots[task.slot] = { kind: w.carrying ?? 0, qty: 1, pallet: false, storedDay: s.day };
          sh.reserved[task.slot] = false;
        }
        w.carrying = null; w.task = null; w.state = 'idle'; w.path = []; w.pi = 0;
        s.money += ECON.handlingFee; s.acc.handling += ECON.handlingFee; s.acc.boxesIn++;
        s.stats.boxesStored++;
        s.shelvesVersion++;
        break;
      }
      case 'toRest':
        if (this.moveAlong(w, dt)) { w.state = 'idle'; w.cooldown = 0.3; }
        break;
      // ----- separação e carregamento -----
      case 'toSrc':
        if (this.moveAlong(w, dt)) { w.state = 'pickSrc'; w.timer = 0.8; }
        break;
      case 'pickSrc': {
        w.moving = false;
        if (w.task!.type === 'rel') { this.relPick(w, dt); break; }
        const t = w.task!;
        const o = s.orders.find(x => x.id === t.orderId);
        let target: { x: number; z: number };
        if (t.bayId !== null) { const b = s.bays.find(x => x.id === t.bayId)!; target = { x: b.x + 0.5, z: b.z + 0.5 }; }
        else target = slotWorld(s.shelves.find(x => x.id === t.shelfId)!, t.slot);
        this.turnTo(w, Math.atan2(target.x - w.x, target.z - w.z), dt);
        w.timer -= dt;
        if (w.timer > 0) break;
        if (!o || o.state !== 'active') { this.cancelWorkerTask(w); break; }
        let kind = o.kind;
        if (t.bayId !== null) {
          const b = s.bays.find(x => x.id === t.bayId)!;
          if (!b.unit) { this.cancelWorkerTask(w); break; }
          kind = b.unit.kind; b.unit.qty--; b.picks = Math.max(0, b.picks - 1);
          if (b.unit.qty <= 0) b.unit = null;
        } else {
          const sh = s.shelves.find(x => x.id === t.shelfId)!;
          const u = sh.slots[t.slot];
          if (!u) { this.cancelWorkerTask(w); break; }
          kind = u.kind; sh.slots[t.slot] = null; sh.reserved[t.slot] = false;
        }
        s.shelvesVersion++;
        o.picked++; o.pending--;
        w.carrying = kind;
        const path = findPath(s.grid, this.cellOf(w), [t.pickup]);
        if (!path) { w.carrying = null; w.task = null; w.state = 'idle'; w.cooldown = 1; break; }
        w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toDock';
        break;
      }
      case 'toDock':
        if (this.moveAlong(w, dt)) { w.state = 'loadOut'; w.timer = 0.8; }
        break;
      case 'loadOut': {
        w.moving = false;
        if (w.task!.type === 'rel') { this.relDeposit(w, dt); break; }
        this.turnTo(w, Math.PI, dt);
        w.timer -= dt;
        if (w.timer > 0) break;
        const t = w.task!;
        const o = s.orders.find(x => x.id === t.orderId);
        const tr = s.trucks.find(x => x.id === t.truckId);
        if (o && o.state === 'active' && tr) { o.loaded++; tr.loaded++; }
        w.carrying = null; w.task = null; w.state = 'idle'; w.path = []; w.pi = 0;
        break;
      }
    }
  }

  private depositInBay(b: Bay, kind: number) {
    const s = this.s;
    if (b.unit) b.unit.qty++; else b.unit = { kind, qty: 1 };
    b.incoming = Math.max(0, b.incoming - 1);
    if (b.incoming === 0) b.rkind = null;
    b.idle = 0; s.shelvesVersion++;
  }

  private relPick(w: Worker, dt: number) {
    const s = this.s, t = w.task!;
    const sh = this.shelfOf(t.shelfId);
    const c = slotWorld(sh, t.slot);
    this.turnTo(w, Math.atan2(c.x - w.x, c.z - w.z), dt);
    w.timer -= dt;
    if (w.timer > 0) return;
    const u = sh.slots[t.slot];
    if (!u) { this.cancelWorkerTask(w); return; }
    sh.slots[t.slot] = null; sh.reserved[t.slot] = false; s.shelvesVersion++;
    w.carrying = u.kind;
    const goals = t.dstBayId !== null
      ? this.accessCellsOf([{ x: this.bayOf(t.dstBayId).x, z: this.bayOf(t.dstBayId).z }])
      : this.accessCellsOf([slotCell(this.shelfOf(t.dstShelfId!), t.dstSlot)]);
    const path = findPath(s.grid, this.cellOf(w), goals);
    if (!path) { this.cancelWorkerTask(w); return; }
    w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toDock';
  }

  private relDeposit(w: Worker, dt: number) {
    const s = this.s, t = w.task!;
    const c = t.dstBayId !== null
      ? { x: this.bayOf(t.dstBayId).x + 0.5, z: this.bayOf(t.dstBayId).z + 0.5 }
      : slotWorld(this.shelfOf(t.dstShelfId!), t.dstSlot);
    this.turnTo(w, Math.atan2(c.x - w.x, c.z - w.z), dt);
    w.timer -= dt;
    if (w.timer > 0) return;
    if (t.dstBayId !== null) this.depositInBay(this.bayOf(t.dstBayId), w.carrying ?? 0);
    else {
      const dst = this.shelfOf(t.dstShelfId!);
      dst.slots[t.dstSlot] = { kind: w.carrying ?? 0, qty: 1, pallet: false, storedDay: s.day };
      dst.reserved[t.dstSlot] = false; s.shelvesVersion++;
    }
    w.carrying = null; w.task = null; w.state = 'idle'; w.path = []; w.pi = 0;
  }

  /** Paletes montados no chão seguem para a prateleira (empilhadeira). */
  private planPalletizing(dt: number) {
    const s = this.s;
    for (const b of s.bays) {
      if (b.type !== 'pal' || !b.unit || b.lock) continue;
      if (b.incoming > 0) { b.idle = 0; continue; }
      if (b.unit.qty < PALLET_QTY) { b.idle += dt; if (b.idle < 12) continue; }   // palete incompleto: espera mais caixas por 12 s
      const slot = this.findFreeSlot({ x: b.x, z: b.z }, true, b.unit!.kind);
      if (!slot) continue;
      slot.shelf.reserved[slot.i] = true; b.lock = true; b.idle = 0;
      s.forkQueue.push({
        type: 'ret', truckId: null, shelfId: slot.shelf.id, slot: slot.i, bayId: b.id,
        kind: b.unit.kind, qty: b.unit.qty, pickup: null, dstShelfId: null, dstSlot: 0
      });
    }
  }

  /** Prateleiras em esvaziamento: paletes vão de empilhadeira para outra prateleira. */
  private planDrain() {
    const s = this.s;
    for (const sh of s.shelves) {
      if (!sh.draining) { this.drainNotified.delete(sh.id); continue; }
      if (this.forkService()) {
        for (let i = 0; i < SHELF_SLOTS; i++) {
          const u = sh.slots[i];
          if (!u || !u.pallet || sh.reserved[i]) continue;
          if (s.forkQueue.filter(q => q.type === 'mov').length >= 6) break;
          const dst = this.findFreeSlot({ x: sh.x, z: sh.z }, true, u.kind);
          if (!dst) { if (this.fullWarnCd <= 0) { this.emit('bad', 'Sem vaga para remanejar paletes: construa outra prateleira'); this.fullWarnCd = 25; } break; }
          sh.reserved[i] = true; dst.shelf.reserved[dst.i] = true;
          s.forkQueue.push({
            type: 'mov', truckId: null, shelfId: sh.id, slot: i, bayId: null, kind: u.kind, qty: u.qty,
            pickup: null, dstShelfId: dst.shelf.id, dstSlot: dst.i
          });
        }
      }
      const empty = sh.slots.every(x => x === null) && sh.reserved.every(x => !x);
      if (empty && !this.drainNotified.has(sh.id)) {
        this.drainNotified.add(sh.id);
        this.emit('good', 'Prateleira esvaziada: pode vender ou liberar');
      } else if (!empty) this.drainNotified.delete(sh.id);
    }
  }

  /** Esvaziar/liberar prateleira. Esvaziando: não recebe mercadoria até ser liberada. */
  toggleDrain(id: number): string | null {
    const sh = this.s.shelves.find(x => x.id === id);
    if (!sh) return 'Prateleira não encontrada';
    sh.draining = !sh.draining;
    this.emit('info', sh.draining ? 'Prateleira esvaziando (não recebe mercadoria)' : 'Prateleira liberada para receber mercadoria');
    this.s.shelvesVersion++;
    return null;
  }

  // ---------- Esteiras ----------
  buyConveyor(): string | null {
    const s = this.s;
    const di = this.docks.findIndex((_, i) => !s.conveyors.includes(i));
    if (di < 0) return 'Todas as docas já têm esteira';
    if (s.money < ECON.conveyorCost) return 'Saldo insuficiente';
    const d = this.docks[di], cells = [d - 3, d - 2, d + 2, d + 3];
    if (cells.some(x => !s.grid.isFree(x, 0))) return 'Área da esteira ocupada';
    for (const w of s.workers) if (cells.includes(Math.floor(w.x)) && Math.floor(w.z) === 0) return 'Funcionário no local da esteira';
    s.money -= ECON.conveyorCost;
    s.conveyors.push(di);
    for (const x of cells) s.grid.setBlocked(x, 0, true);
    s.levelVersion++;
    this.repathAll();
    this.emit('good', `Esteira instalada na Doca ${di + 1}: descarrega caixas sozinha para a paletização`);
    return null;
  }

  private updateBelts(dt: number) {
    const s = this.s;
    for (const it of s.belt) it.t += dt;
    for (const it of s.belt) {
      if (it.t < it.dur) continue;
      const b = s.bays.find(x => x.id === it.bayId);
      if (b) {
        this.depositInBay(b, it.kind);
        s.money += ECON.handlingFee; s.acc.handling += ECON.handlingFee; s.acc.boxesIn++; s.stats.boxesStored++;
      }
    }
    s.belt = s.belt.filter(i => i.t < i.dur);
    if (!s.conveyors.length || !this.forkService()) return;
    for (const di of s.conveyors) {
      this.beltCd[di] = (this.beltCd[di] ?? 0) - dt;
      if (this.beltCd[di] > 0) continue;
      const t = s.trucks.find(x => x.dock === di && x.dir === 'in' && !x.pallets && x.state === 'docked' && x.doorTimer <= 0);
      if (!t || t.cargo.length - t.assigned <= 0) continue;
      const kind = t.cargo[t.cargo.length - 1];
      const d = this.docks[di];
      const bay = this.findPalBay(kind, { x: d, z: PAL_ROW });
      if (!bay) continue;
      t.cargo.pop(); bay.incoming++; bay.rkind = kind;
      s.belt.push({ id: this.nextId++, dock: di, kind, bayId: bay.id, t: 0, dur: 1.8 } as BeltItem);
      this.beltCd[di] = ECON.beltInterval;
    }
  }

  // ---------- Regras de gestão, turno e contratos ----------
  setRules(r: Partial<SimState['rules']>) { Object.assign(this.s.rules, r); }
  toggleNight(): string | null {
    const s = this.s;
    s.night = !s.night;
    this.emit('info', s.night ? 'Turno da noite ligado: mais cargas e pedidos, salários +50%' : 'Turno da noite desligado');
    return null;
  }
  private applyRules() {
    const s = this.s;
    if (!s.rules.autoAccept) return;
    let active = s.orders.filter(o => o.state === 'active').length;
    for (const o of s.orders) {
      if (o.state !== 'offer') continue;
      if (active >= s.rules.maxActive) break;
      if (o.reward / o.qty < s.rules.minPerBox) continue;
      if (this.acceptOrder(o.id) === null) active++;
    }
  }

  private genContracts(dt: number) {
    const s = this.s;
    this.contractCd -= dt;
    if (this.contractCd > 0) return;
    this.contractCd = 80 + this.rng.next() * 60;
    if (s.level < 2 || s.contracts.filter(c => c.state === 'offer').length >= 2 || s.contracts.filter(c => c.state === 'active').length >= 3) return;
    const qty = this.rng.int(2, 3 + s.level);
    const kinds = KINDS.map((_, k) => k).filter(k => this.stockOf(k) >= qty);
    if (!kinds.length) return;
    const kind = kinds[this.rng.int(0, kinds.length - 1)];
    const c: Contract = {
      id: this.nextId++, client: CLIENTS[this.rng.int(0, CLIENTS.length - 1)], kind, qty, everyDays: this.rng.int(2, 3),
      cycles: this.rng.int(3, 5), state: 'offer', nextDay: 0, fails: 0, offerExpires: s.time + 220,
      perBoxPrice: Math.round(ECON.outFeeBox * ECON.contractPremium)
    };
    s.contracts.push(c);
    this.emit('info', `Contrato recorrente: ${c.client} quer ${qty} cx de ${KINDS[kind]} a cada ${c.everyDays} dias (${c.cycles}x)`);
  }
  acceptContract(id: number): string | null {
    const c = this.s.contracts.find(x => x.id === id);
    if (!c || c.state !== 'offer') return 'Contrato indisponível';
    c.state = 'active'; c.nextDay = this.s.day + 1;
    this.emit('good', `Contrato fechado com ${c.client}: ${c.qty} cx de ${KINDS[c.kind]} a cada ${c.everyDays} dias`);
    return null;
  }
  declineContract(id: number) { const c = this.s.contracts.find(x => x.id === id); if (c && c.state === 'offer') c.state = 'expired'; }

  private contractResult(o: Order, ok: boolean) {
    const s = this.s, c = s.contracts.find(x => x.id === o.contractId);
    if (!c || c.state !== 'active') return;
    if (ok) {
      c.cycles--;
      if (c.cycles <= 0) { c.state = 'ended'; s.money += 300; s.acc.outbound += 300; this.emit('good', `Contrato com ${c.client} cumprido! Bônus de ${money(300)}`); }
    } else {
      c.fails++;
      const extra = Math.round(o.reward * ECON.contractFailPenalty * 0.4);
      s.money -= extra; s.acc.penalties += extra; s.reputation = Math.max(0, s.reputation - 3);
      if (c.fails >= 2) { c.state = 'ended'; this.emit('bad', `${c.client} cancelou o contrato após falhas repetidas`); }
    }
  }

  /** Eventos que acontecem na virada do dia: ciclos de contrato e avarias. */
  private dailyEvents() {
    const s = this.s;
    for (const c of s.contracts) {
      if (c.state !== 'active' || c.nextDay > s.day) continue;
      c.nextDay = s.day + c.everyDays;
      const reward = Math.round(c.qty * c.perBoxPrice), lim = 60 + c.qty * 16;
      if (this.available(c.kind) < c.qty) {
        const fine = Math.round(reward * ECON.contractFailPenalty * 0.5);
        s.money -= fine; s.acc.penalties += fine; c.fails++; s.reputation = Math.max(0, s.reputation - 3);
        this.emit('bad', `Sem estoque para o contrato de ${c.client} (multa ${money(fine)})`);
        if (c.fails >= 2) { c.state = 'ended'; this.emit('bad', `${c.client} cancelou o contrato`); }
        continue;
      }
      s.orders.push({
        id: this.nextId++, client: c.client, kind: c.kind, qty: c.qty, state: 'active', reward, timeLimit: lim, offerExpires: 0,
        deadline: s.time + lim, late: false, picked: 0, pending: 0, loaded: 0, truckId: null, contractId: c.id
      });
      this.emit('info', `Contrato de ${c.client}: novo pedido de ${c.qty} cx de ${KINDS[c.kind]} (${lim}s)`);
    }
    for (const c of s.contracts) if (c.state === 'offer' && s.time > c.offerExpires) c.state = 'expired';
    s.contracts = s.contracts.filter(c => c.state === 'offer' || c.state === 'active' || (c.state === 'ended')).slice(-8);
    // avaria: uma caixa se perde de vez em quando
    if (this.rng.next() < ECON.avariaChance) {
      const spots: { sh: Shelf; i: number }[] = [];
      for (const sh of s.shelves) sh.slots.forEach((u, i) => { if (u && !sh.reserved[i]) spots.push({ sh, i }); });
      if (spots.length) {
        const { sh, i } = spots[this.rng.int(0, spots.length - 1)], u = sh.slots[i]!;
        u.qty--; if (u.qty <= 0) sh.slots[i] = null;
        s.money -= ECON.avariaCost; s.acc.penalties += ECON.avariaCost; s.stats.avarias++; s.shelvesVersion++;
        this.emit('bad', `Avaria: 1 caixa de ${KINDS[u.kind]} danificada (-${money(ECON.avariaCost)})`);
      }
    }
  }

  // ---------- Empilhadeiras ----------
  private findFreeOperator(): Worker | null {
    return this.s.workers.find(w => w.role === 'operator' && !w.driving && w.state === 'idle') ?? null;
  }

  private planReplenish() {
    const s = this.s;
    for (let kind = 0; kind < KINDS.length; kind++) {
      let need = 0;
      for (const o of s.orders) if (o.state === 'active' && o.kind === kind) need += o.qty - o.picked;
      if (need <= 0 || this.coverage(kind) >= need) continue;
      let best: { shelf: Shelf; i: number } | null = null, bd = Infinity;
      const ref = { x: this.docks[0] + 0.5, z: BAY_ROW + 0.5 };
      for (const sh of s.shelves) sh.slots.forEach((u, i) => {
        if (!u || !u.pallet || u.kind !== kind || sh.reserved[i]) return;
        const c = slotWorld(sh, i), d = Math.hypot(c.x - ref.x, c.z - ref.z) - (sh.draining ? 8 : 0);
        if (d < bd) { bd = d; best = { shelf: sh, i }; }
      });
      const bay = s.bays.find(b => b.type === 'sep' && !b.unit && !b.lock);
      if (!best || !bay) continue;
      const pick = best as { shelf: Shelf; i: number };
      pick.shelf.reserved[pick.i] = true;
      bay.lock = true;
      s.forkQueue.push({
        type: 'repl', truckId: null, shelfId: pick.shelf.id, slot: pick.i, bayId: bay.id,
        kind, qty: pick.shelf.slots[pick.i]!.qty, pickup: null, dstShelfId: null, dstSlot: 0
      });
    }
  }

  /** Palete parcial parado na baia sem demanda volta ao estoque (empilhadeira). */
  private planReturns(dt: number) {
    const s = this.s;
    for (const b of s.bays) {
      if (b.type !== 'sep') continue;
      if (!b.unit || b.lock || b.picks > 0) { if (!b.unit) b.idle = 0; continue; }
      let need = 0;
      for (const o of s.orders) if (o.state === 'active' && o.kind === b.unit.kind) need += o.qty - o.picked;
      if (need > 0) { b.idle = 0; continue; }
      b.idle += dt;
      if (b.idle < 20) continue;
      const slot = this.findFreeSlot({ x: b.x, z: b.z }, true, b.unit!.kind);
      if (!slot) continue;
      slot.shelf.reserved[slot.i] = true;
      b.lock = true; b.idle = 0;
      s.forkQueue.push({
        type: 'ret', truckId: null, shelfId: slot.shelf.id, slot: slot.i, bayId: b.id,
        kind: b.unit.kind, qty: b.unit.qty, pickup: null, dstShelfId: null, dstSlot: 0
      });
    }
    this.planPalletizing(dt);
    this.planDrain();
  }

  /** Quantidade de tarefas de empilhadeira aguardando (fila). */
  forkQueueLength(): number {
    let n = this.s.forkQueue.length;
    for (const t of this.s.trucks) if (t.dir === 'in' && t.pallets && t.state === 'docked') n += Math.max(0, t.cargo.length - t.assigned);
    return n;
  }

  private taskLevel(t: ForkTask): number {
    return t.type === 'mov' ? Math.max(t.slot >> 1, t.dstSlot >> 1) : t.slot >> 1;
  }
  private canDo(f: Forklift, t: ForkTask): boolean {
    const d = MACHINES[f.kind];
    if (t.type === 'in' && !d.truck) return false;
    return this.taskLevel(t) <= d.cap;
  }

  private nextForkTask(f: Forklift): ForkTask | null {
    const s = this.s, def = MACHINES[f.kind];
    if (def.battery && f.battery < 25) return null;       // bateria baixa: vai carregar
    let inTruck: Truck | null = null, rem = 0;
    if (def.truck) for (const t of s.trucks) {
      if (t.dir !== 'in' || !t.pallets || t.state !== 'docked' || t.doorTimer > 0) continue;
      const r = t.cargo.length - t.assigned;
      if (r > rem) { rem = r; inTruck = t; }
    }
    const inUrg = inTruck ? inTruck.patience - inTruck.waited : Infinity;
    const qi = s.forkQueue.findIndex(q => this.canDo(f, q));
    if (inTruck && (inUrg < 45 || qi < 0)) {
      const kind = inTruck.cargo[inTruck.cargo.length - 1 - inTruck.assigned];
      const pickup = this.dockCellFor(inTruck, f.id, true);
      const slot = this.findFreeSlot(pickup, true, kind, def.cap);
      if (slot) {
        slot.shelf.reserved[slot.i] = true;
        inTruck.assigned++;
        return { type: 'in', truckId: inTruck.id, shelfId: slot.shelf.id, slot: slot.i, bayId: null, kind: 0, qty: PALLET_QTY, pickup, dstShelfId: null, dstSlot: 0 };
      }
      if (this.fullWarnCd <= 0) { this.emit('bad', 'Sem vaga para paletes ao alcance das máquinas: construa prateleiras ou compre uma retrátil'); this.fullWarnCd = 25; }
    }
    return qi >= 0 ? s.forkQueue.splice(qi, 1)[0] : null;
  }

  private findFreeAux(): Worker | null {
    return this.s.workers.find(w => w.role === 'aux' && !w.driving && !w.task && (w.state === 'idle' || w.state === 'toRest')) ?? null;
  }

  private assignForklifts() {
    const s = this.s;
    for (const f of s.forklifts) {
      if (f.repair > 0 || f.task || (f.state !== 'idle' && f.state !== 'toPark')) continue;
      const def = MACHINES[f.kind];
      let drv: Worker | null = null;
      if (def.driver !== 'none') {
        drv = f.operatorId !== null ? s.workers.find(w => w.id === f.operatorId) ?? null
          : (def.driver === 'operator' ? this.findFreeOperator() : this.findFreeAux());
        if (!drv) continue;
      }
      const task = this.nextForkTask(f);
      if (!task) {
        // sem trabalho: volta ao estacionamento (carrega a bateria) e libera quem conduzia
        if (f.state === 'idle') {
          const pc = parkCell(f.parkIdx);
          if (Math.floor(f.x) !== pc.x || Math.floor(f.z) !== pc.z) {
            const path = this.forkPath(f, [pc]);
            if (path) { f.path = path; f.pi = path.length > 1 ? 1 : 0; f.state = 'toPark'; }
          } else this.releaseOperator(f);
        }
        continue;
      }
      if (drv) { drv.driving = true; drv.drivingKind = f.kind; drv.task = null; drv.path = []; drv.state = 'idle'; f.operatorId = drv.id; }
      f.task = task;
      const goals = this.forkSrcAccess(task);
      const path = this.forkPath(f, goals);
      if (!path) { this.cancelForkTask(f); continue; }
      f.path = path; f.pi = path.length > 1 ? 1 : 0; f.state = 'toSrc';
    }
  }

  /** Caminho que evita auxiliares parados; se não houver, usa o caminho direto. */
  private forkPath(f: Forklift, goals: Cell[]): Cell[] | null {
    const g = this.s.grid, start = this.cellOf(f);
    const avoid = this.stationaryCells();
    avoid.delete(g.idx(start.x, start.z));
    return findPath(g, start, goals, avoid) ?? findPath(g, start, goals);
  }

  private releaseOperator(f: Forklift) {
    if (f.operatorId === null) return;
    const op = this.s.workers.find(w => w.id === f.operatorId);
    if (op) {
      op.driving = false; op.drivingKind = null; op.state = 'idle'; op.moving = false; op.cooldown = 0.3;
      if (f.kind !== 'jack') { op.x = f.x + 0.9; op.z = f.z; }
    }
    f.operatorId = null;
  }

  private shelfOf(id: number) { return this.s.shelves.find(x => x.id === id)!; }
  private bayOf(id: number) { return this.s.bays.find(x => x.id === id)!; }

  private forkSrcAccess(t: ForkTask): Cell[] {
    if (t.type === 'in') return [t.pickup!];
    if (t.type === 'repl' || t.type === 'mov') return this.accessCellsOf([slotCell(this.shelfOf(t.shelfId), t.slot)]);
    const b = this.bayOf(t.bayId!);
    return this.accessCellsOf([{ x: b.x, z: b.z }]);
  }
  private forkDstAccess(t: ForkTask): Cell[] {
    if (t.type === 'in') return this.accessCellsOf([slotCell(this.shelfOf(t.shelfId), t.slot)]);
    if (t.type === 'repl') { const b = this.bayOf(t.bayId!); return this.accessCellsOf([{ x: b.x, z: b.z }]); }
    if (t.type === 'mov') return this.accessCellsOf([slotCell(this.shelfOf(t.dstShelfId!), t.dstSlot)]);
    return this.accessCellsOf([slotCell(this.shelfOf(t.shelfId), t.slot)]);
  }
  /** Ponto (mundo) que os garfos devem encarar e altura de coleta/entrega. */
  private forkSrcTarget(t: ForkTask): { x: number; z: number; h: number } {
    if (t.type === 'in') return { x: t.pickup!.x + 0.5, z: -1.2, h: 1.03 };
    if (t.type === 'repl' || t.type === 'mov') { const sh = this.shelfOf(t.shelfId); const p = slotWorld(sh, t.slot); return { ...p, h: slotDeckY(t.slot) + 0.04 }; }
    const b = this.bayOf(t.bayId!); return { x: b.x + 0.5, z: b.z + 0.5, h: 0.06 };
  }
  private forkDstTarget(t: ForkTask): { x: number; z: number; h: number } {
    if (t.type === 'mov') { const sh = this.shelfOf(t.dstShelfId!); const p = slotWorld(sh, t.dstSlot); return { ...p, h: slotDeckY(t.dstSlot) + 0.04 }; }
    if (t.type === 'in' || t.type === 'ret') { const sh = this.shelfOf(t.shelfId); const p = slotWorld(sh, t.slot); return { ...p, h: slotDeckY(t.slot) + 0.04 }; }
    const b = this.bayOf(t.bayId!); return { x: b.x + 0.5, z: b.z + 0.5, h: 0.06 };
  }

  private cancelForkTask(f: Forklift) {
    const t = f.task;
    if (t) {
      if (t.type === 'in') {
        const tr = this.s.trucks.find(x => x.id === t.truckId);
        if (tr && f.load === null) tr.assigned = Math.max(0, tr.assigned - 1);
        const sh = this.s.shelves.find(x => x.id === t.shelfId); if (sh) sh.reserved[t.slot] = false;
      } else if (t.type === 'mov') {
        const sh = this.s.shelves.find(x => x.id === t.shelfId); if (sh) sh.reserved[t.slot] = false;
        const dst = this.s.shelves.find(x => x.id === t.dstShelfId); if (dst) dst.reserved[t.dstSlot] = false;
      } else {
        const sh = this.s.shelves.find(x => x.id === t.shelfId); if (sh) sh.reserved[t.slot] = false;
        const b = this.s.bays.find(x => x.id === t.bayId); if (b) b.lock = false;
        if (t.type === 'ret' && b && b.type === 'sep') { /* devolução cancelada: palete segue na baia */ }
      }
    }
    f.task = null; f.state = 'idle'; f.path = []; f.pi = 0; f.forkTarget = 0.15; f.moving = false;
  }

  private driveAlong(f: Forklift, dt: number): boolean {
    if (f.pi >= f.path.length) { f.moving = false; return true; }
    const tx = f.path[f.pi].x + 0.5, tz = f.path[f.pi].z + 0.5;
    // há alguém parado no caminho? espera, pede passagem e, se preciso, recalcula a rota
    const blocker = this.s.workers.find(w => w.role === 'aux' && !w.driving && w.state !== 'toRest'
      && ['idle', 'pickup', 'store', 'pickSrc', 'loadOut'].includes(w.state) && Math.hypot(w.x - tx, w.z - tz) < 0.85);
    if (blocker && f.wait < 8) {
      const was = f.wait; f.wait += dt; f.moving = false;
      const ahead = new Set<number>();
      for (let k = f.pi; k < Math.min(f.path.length, f.pi + 6); k++) ahead.add(this.s.grid.idx(f.path[k].x, f.path[k].z));
      if (blocker.state === 'idle') this.yieldWorker(blocker, ahead);
      if (was < 0.6 && f.wait >= 0.6) {
        const goal = f.path[f.path.length - 1];
        const alt = this.forkPath(f, [goal]);
        if (alt) { f.path = alt; f.pi = alt.length > 1 ? 1 : 0; }
      }
      return false;
    }
    f.wait = blocker ? f.wait : 0;
    const dx = tx - f.x, dz = tz - f.z;
    const dist = Math.hypot(dx, dz);
    let step = MACHINES[f.kind].speed * dt * (f.load ? 0.85 : 1);
    if (dist > 0.001) {
      const diff = Math.abs(wrapPi(Math.atan2(dx, dz) - f.heading));
      step *= 1 - Math.min(1, diff / Math.PI) * 0.7;
      this.turnTo(f, Math.atan2(dx, dz), dt, 5);
    }
    if (dist <= step) { f.dist += dist; f.x = tx; f.z = tz; f.pi++; }
    else { f.dist += step; f.x += (dx / dist) * step; f.z += (dz / dist) * step; }
    f.moving = true;
    if (f.pi >= f.path.length) { f.moving = false; return true; }
    return false;
  }

  private updateForklift(f: Forklift, dt: number) {
    const s = this.s;
    const op = f.operatorId !== null ? s.workers.find(w => w.id === f.operatorId) : null;
    if (op) {
      if (f.kind === 'jack') { op.x = f.x - Math.sin(f.heading) * 0.95; op.z = f.z - Math.cos(f.heading) * 0.95; op.moving = f.moving; }
      else { op.x = f.x; op.z = f.z; op.moving = false; }
      op.heading = f.heading;
    }
    if (f.repair > 0) { f.repair = Math.max(0, f.repair - dt); f.moving = false; return; }
    if (f.kind === 'elec' && f.state === 'idle' && !f.task && f.battery < 100) {
      const pc = parkCell(f.parkIdx);
      if (Math.floor(f.x) === pc.x && Math.floor(f.z) === pc.z) f.battery = Math.min(100, f.battery + 6 * dt);   // recarga
    }
    // garfos
    const dh = f.forkTarget - f.forkH, st = ECON.forkLiftSpeed * dt;
    f.forkH += Math.abs(dh) <= st ? dh : Math.sign(dh) * st;
    const atH = Math.abs(f.forkTarget - f.forkH) < 0.01;
    const t = f.task;
    switch (f.state) {
      case 'idle': f.moving = false; break;
      case 'toPark':
        if (this.driveAlong(f, dt)) { f.state = 'idle'; this.turnTo(f, Math.PI, 1, 9); this.releaseOperator(f); }
        break;
      case 'toSrc':
        if (this.driveAlong(f, dt)) {
          f.state = 'raiseSrc'; f.timer = 0.5; f.forkTarget = this.forkSrcTarget(t!).h;
        }
        break;
      case 'raiseSrc': {
        f.moving = false;
        const tg = this.forkSrcTarget(t!);
        this.turnTo(f, Math.atan2(tg.x - f.x, tg.z - f.z), dt, 6);
        if (atH) f.timer -= dt;
        if (f.timer > 0 || !atH) break;
        // pega o palete
        if (t!.type === 'in') {
          const tr = s.trucks.find(x => x.id === t!.truckId);
          if (!tr || tr.state !== 'docked' || tr.cargo.length === 0) { this.cancelForkTask(f); break; }
          f.load = { kind: tr.cargo.pop()!, qty: PALLET_QTY };
          tr.assigned--;
        } else if (t!.type === 'repl' || t!.type === 'mov') {
          const sh = this.shelfOf(t!.shelfId), u = sh.slots[t!.slot];
          if (!u) { this.cancelForkTask(f); break; }
          f.load = { kind: u.kind, qty: u.qty }; sh.slots[t!.slot] = null; sh.reserved[t!.slot] = false; s.shelvesVersion++;
        } else {
          const b = this.bayOf(t!.bayId!);
          if (!b.unit) { this.cancelForkTask(f); break; }
          f.load = { kind: b.unit.kind, qty: b.unit.qty }; b.unit = null; s.shelvesVersion++;
        }
        const path = this.forkPath(f, this.forkDstAccess(t!));
        f.forkTarget = 0.4;
        if (!path) { this.dropBack(f); break; }
        f.path = path; f.pi = path.length > 1 ? 1 : 0; f.state = 'toDst';
        break;
      }
      case 'toDst':
        if (this.driveAlong(f, dt)) {
          f.state = 'raiseDst'; f.timer = 0.6; f.forkTarget = this.forkDstTarget(t!).h;
        }
        break;
      case 'raiseDst': {
        f.moving = false;
        const tg = this.forkDstTarget(t!);
        this.turnTo(f, Math.atan2(tg.x - f.x, tg.z - f.z), dt, 6);
        if (atH) f.timer -= dt;
        if (f.timer > 0 || !atH) break;
        const ld = f.load!;
        if (t!.type === 'repl') {
          const b = this.bayOf(t!.bayId!); b.unit = { kind: ld.kind, qty: ld.qty }; b.lock = false; b.idle = 0;
        } else if (t!.type === 'mov') {
          const dst = this.shelfOf(t!.dstShelfId!);
          dst.slots[t!.dstSlot] = { kind: ld.kind, qty: ld.qty, pallet: true, storedDay: s.day };
          dst.reserved[t!.dstSlot] = false;
        } else {
          const sh = this.shelfOf(t!.shelfId);
          sh.slots[t!.slot] = { kind: ld.kind, qty: ld.qty, pallet: true, storedDay: s.day } as Unit;
          sh.reserved[t!.slot] = false;
          if (t!.type === 'in') {
            s.money += ECON.palletFee; s.acc.handling += ECON.palletFee; s.stats.palletsStored++;
          } else { this.bayOf(t!.bayId!).lock = false; }
        }
        f.load = null; s.shelvesVersion++;
        f.state = 'lower'; f.forkTarget = 0.15;
        break;
      }
      case 'lower':
        f.moving = false;
        if (atH) { f.task = null; f.state = 'idle'; }
        break;
    }
  }

  /** Falha ao achar caminho com carga: devolve o palete ao lugar de origem (se ainda possível). */
  private dropBack(f: Forklift) {
    const t = f.task!, ld = f.load!;
    if (t.type === 'in') {
      const tr = this.s.trucks.find(x => x.id === t.truckId);
      if (tr) { tr.cargo.push(ld.kind); }
      const sh = this.shelfOf(t.shelfId); sh.reserved[t.slot] = false;
    } else if (t.type === 'mov') {
      const sh = this.shelfOf(t.shelfId); sh.slots[t.slot] = { kind: ld.kind, qty: ld.qty, pallet: true, storedDay: this.s.day };
      sh.reserved[t.slot] = false; this.shelfOf(t.dstShelfId!).reserved[t.dstSlot] = false;
    } else if (t.type === 'repl') {
      const sh = this.shelfOf(t.shelfId); sh.slots[t.slot] = { kind: ld.kind, qty: ld.qty, pallet: true, storedDay: this.s.day };
      sh.reserved[t.slot] = false; this.bayOf(t.bayId!).lock = false;
    } else {
      const b = this.bayOf(t.bayId!); b.unit = { kind: ld.kind, qty: ld.qty }; b.lock = false;
      this.shelfOf(t.shelfId).reserved[t.slot] = false;
    }
    f.load = null; f.task = null; f.state = 'idle'; f.forkTarget = 0.15; this.s.shelvesVersion++;
  }

  private repathAll() {
    const s = this.s;
    for (const w of s.workers) {
      if (!w.task) continue;
      const t = w.task;
      if (w.state === 'toPickup') {
        const p = findPath(s.grid, this.cellOf(w), [t.pickup]);
        if (p) { w.path = p; w.pi = p.length > 1 ? 1 : 0; } else this.cancelWorkerTask(w);
      } else if (w.state === 'toShelf') {
        const goals = t.dstBayId !== null
          ? this.accessCellsOf([{ x: this.bayOf(t.dstBayId).x, z: this.bayOf(t.dstBayId).z }])
          : this.accessCellsOf([slotCell(this.shelfOf(t.shelfId), t.slot)]);
        const p = findPath(s.grid, this.cellOf(w), goals);
        if (p) { w.path = p; w.pi = p.length > 1 ? 1 : 0; }
      } else if (w.state === 'toSrc') {
        const goals = t.bayId !== null
          ? this.accessCellsOf([{ x: this.bayOf(t.bayId).x, z: this.bayOf(t.bayId).z }])
          : this.accessCellsOf([slotCell(this.shelfOf(t.shelfId), t.slot)]);
        const p = findPath(s.grid, this.cellOf(w), goals);
        if (p) { w.path = p; w.pi = p.length > 1 ? 1 : 0; } else this.cancelWorkerTask(w);
      } else if (w.state === 'toDock') {
        const goals = t.type === 'rel'
          ? (t.dstBayId !== null
              ? this.accessCellsOf([{ x: this.bayOf(t.dstBayId).x, z: this.bayOf(t.dstBayId).z }])
              : this.accessCellsOf([slotCell(this.shelfOf(t.dstShelfId!), t.dstSlot)]))
          : [t.pickup];
        const p = findPath(s.grid, this.cellOf(w), goals);
        if (p) { w.path = p; w.pi = p.length > 1 ? 1 : 0; }
      }
    }
    for (const f of s.forklifts) {
      if (!f.task) { if (f.state === 'toPark') { const pc = parkCell(f.parkIdx); const p = findPath(s.grid, this.cellOf(f), [pc]); if (p) { f.path = p; f.pi = p.length > 1 ? 1 : 0; } } continue; }
      if (f.state === 'toSrc' || f.state === 'toDst') {
        const goals = f.state === 'toSrc' ? this.forkSrcAccess(f.task) : this.forkDstAccess(f.task);
        const p = this.forkPath(f, goals);
        if (p) { f.path = p; f.pi = p.length > 1 ? 1 : 0; }
      }
    }
  }

  // ---------- Construção ----------
  shelfAt(x: number, z: number): Shelf | null {
    for (const sh of this.s.shelves) if (footprint(sh.x, sh.z, sh.rot).some(c => c.x === x && c.z === z)) return sh;
    return null;
  }

  private isReservedCell(x: number, z: number): boolean {
    for (const d of this.docks) if (z <= BAY_ROW + 1 && Math.abs(x - d) <= 3) return true;
    return x <= PARK_COLS && z >= 1 && z <= 3;
  }

  /** Valida apenas a geometria/regras (sem checar dinheiro). Retorna motivo ou null se válido. */
  /** `ignoreId`: prateleira que está sendo movida (não conta como obstáculo). */
  checkShelfPlacement(x: number, z: number, rot: Rot, ignoreId?: number): string | null {
    if (ignoreId === undefined) return this.checkCore(x, z, rot);
    const s = this.s, sh = s.shelves.find(q => q.id === ignoreId);
    if (!sh) return 'Prateleira não encontrada';
    const saved = s.shelves, cells = footprint(sh.x, sh.z, sh.rot);
    s.shelves = saved.filter(q => q.id !== ignoreId);
    for (const c of cells) s.grid.setBlocked(c.x, c.z, false);
    try { return this.checkCore(x, z, rot); }
    finally { for (const c of cells) s.grid.setBlocked(c.x, c.z, true); s.shelves = saved; }
  }

  /** Move/gira uma prateleira VAZIA (sem precisar vender). */
  moveShelf(id: number, x: number, z: number, rot: Rot): string | null {
    const s = this.s, sh = s.shelves.find(q => q.id === id);
    if (!sh) return 'Prateleira não encontrada';
    if (sh.slots.some(Boolean) || sh.reserved.some(Boolean)) return 'Esvazie a prateleira antes de mover (botão Esvaziar)';
    if (x === sh.x && z === sh.z && rot === sh.rot) return null;
    const why = this.checkShelfPlacement(x, z, rot, id);
    if (why) return why;
    if (s.money < ECON.moveShelfFee) return 'Saldo insuficiente';
    s.money -= ECON.moveShelfFee;
    for (const c of footprint(sh.x, sh.z, sh.rot)) s.grid.setBlocked(c.x, c.z, false);
    sh.x = x; sh.z = z; sh.rot = rot;
    for (const c of footprint(x, z, rot)) s.grid.setBlocked(c.x, c.z, true);
    s.shelvesVersion++;
    this.repathAll();
    return null;
  }

  private checkCore(x: number, z: number, rot: Rot): string | null {
    const s = this.s, g = s.grid;
    const fp = footprint(x, z, rot);
    for (const c of fp) {
      if (!g.inside(c.x, c.z)) return 'Fora do galpão';
      if (!g.isFree(c.x, c.z)) return 'Espaço ocupado';
      if (this.isReservedCell(c.x, c.z)) return RESERVED_MSG;
      for (const w of s.workers) if (!w.driving && Math.floor(w.x) === c.x && Math.floor(w.z) === c.z) return 'Funcionário no local';
      for (const f of s.forklifts) if (Math.floor(f.x) === c.x && Math.floor(f.z) === c.z) return 'Empilhadeira no local';
    }
    // Conectividade: docas, pessoas e todas as prateleiras precisam continuar acessíveis.
    const extra = new Set(fp.map(c => g.idx(c.x, c.z)));
    const vis = reachable(g, this.docks.map(d => ({ x: d, z: 0 })), extra);
    for (const d of this.docks) if (!vis[g.idx(d, 0)]) return 'Bloqueia o acesso';
    for (const w of s.workers) { const c = this.cellOf(w); if (!w.driving && g.isFree(c.x, c.z) && !vis[g.idx(c.x, c.z)]) return 'Bloqueia o acesso'; }
    for (const f of s.forklifts) { const c = this.cellOf(f); if (g.isFree(c.x, c.z) && !vis[g.idx(c.x, c.z)]) return 'Bloqueia o acesso'; }
    const reachableCells = (cells: Cell[]) => this.accessCellsOf(cells, extra).some(c => vis[g.idx(c.x, c.z)]);
    for (const sh of s.shelves) if (!reachableCells(footprint(sh.x, sh.z, sh.rot))) return 'Bloqueia o acesso';
    if (!reachableCells(fp)) return 'Bloqueia o acesso';
    return null;
  }

  private addShelfUnchecked(x: number, z: number, rot: Rot, cold = false): Shelf {
    const sh: Shelf = {
      id: this.nextId++, x, z, rot, draining: false, cold,
      slots: new Array(SHELF_SLOTS).fill(null), reserved: new Array(SHELF_SLOTS).fill(false)
    };
    for (const c of footprint(x, z, rot)) this.s.grid.setBlocked(c.x, c.z, true);
    this.s.shelves.push(sh);
    this.s.shelvesVersion++;
    return sh;
  }

  placeShelf(x: number, z: number, rot: Rot, cold = false): string | null {
    const why = this.checkShelfPlacement(x, z, rot);
    if (why) return why;
    const cost = cold ? ECON.coldShelfCost : ECON.shelfCost;
    if (this.s.money < cost) return 'Saldo insuficiente';
    this.s.money -= cost;
    this.addShelfUnchecked(x, z, rot, cold);
    this.repathAll();
    return null;
  }

  removeShelf(id: number): string | null {
    const s = this.s;
    const sh = s.shelves.find(x => x.id === id);
    if (!sh) return 'Prateleira não encontrada';
    if (sh.slots.some(Boolean) || sh.reserved.some(Boolean)) return 'Esvazie a prateleira antes de remover';
    for (const c of footprint(sh.x, sh.z, sh.rot)) s.grid.setBlocked(c.x, c.z, false);
    s.shelves.splice(s.shelves.indexOf(sh), 1);
    s.money += Math.round((sh.cold ? ECON.coldShelfCost : ECON.shelfCost) * ECON.shelfRefund);
    s.shelvesVersion++;
    return null;
  }

  // ---------- Expansão ----------
  expand(): string | null {
    const s = this.s;
    const next = this.nextLevel;
    if (!next) return 'Você já tem o maior centro de distribuição';
    if (s.money < next.cost) return 'Saldo insuficiente';
    s.money -= next.cost;
    s.level = next.id;
    s.grid = s.grid.resized(next.w, next.h);
    this.setupLevelStructures();
    s.levelVersion++;
    s.shelvesVersion++;
    this.emit('good', `Expansão concluída: ${next.name}`);
    return null;
  }

  // ---------- Economia diária ----------
  private endDay() {
    const s = this.s;
    let storage = 0;
    const unitFee = (u: { qty: number; pallet?: boolean }) =>
      u.pallet ? ECON.palletStorageDay * (u.qty / PALLET_QTY) : ECON.storageFeeDay * u.qty;
    for (const sh of s.shelves) for (const u of sh.slots) if (u) storage += unitFee(u);
    for (const b of s.bays) if (b.unit) storage += unitFee({ qty: b.unit.qty, pallet: true });
    storage = Math.round(storage);
    const salaries = Math.round((this.auxCount * ECON.salaryDay + this.operatorCount * ECON.operatorSalaryDay) * (s.night ? 1 + ECON.nightSalaryFactor : 1));
    const rent = this.level.rent;
    let maintenance = s.conveyors.length * ECON.conveyorMaintDay;
    let fuel = 0;
    for (const f of s.forklifts) {
      const def = MACHINES[f.kind];
      maintenance += def.maint;
      if (def.fuel) fuel += f.dist * ECON.fuelPerCell;
      // quebra: mais provável quanto mais a máquina trabalhou; só quando está parada
      if (f.repair <= 0 && f.state === 'idle' && !f.task && this.rng.next() < ECON.breakdownBase + f.dist / 2500) {
        const cost = this.rng.int(120, 320);
        f.repair = this.rng.int(40, 70); maintenance += cost; s.stats.breakdowns++;
        this.releaseOperator(f);
        this.emit('bad', `${def.name} quebrou! Conserto de ${money(cost)} (fora de operação por ${Math.round(f.repair)} s)`);
      }
      f.dist = 0;
    }
    fuel = Math.round(fuel);
    const energy = s.shelves.filter(x => x.cold).length * ECON.coldShelfEnergyDay;
    s.money += storage - salaries - rent - maintenance - fuel - energy;
    s.acc.storage = storage; s.acc.salaries = salaries; s.acc.rent = rent; s.acc.maintenance = maintenance; s.acc.fuel = fuel; s.acc.energy = energy;
    const a = s.acc;
    const net = a.handling + a.storage + a.outbound - a.salaries - a.rent - a.maintenance - a.fuel - a.energy - a.penalties;
    s.lastReport = { ...a, day: s.day, net };
    this.emit(net >= 0 ? 'good' : 'bad', `Dia ${s.day} encerrado: resultado ${net >= 0 ? '+' : '-'}${money(Math.abs(net))}`);
    if (s.money < 0) this.emit('bad', 'Caixa negativo! Reduza custos ou receba mais cargas');
    s.acc = emptyAcc();
    s.day++; s.dayTime = 0;
    this.dailyEvents();
  }

  clock(): string {
    const f = this.s.dayTime / DAY_LENGTH;
    const mins = Math.floor(6 * 60 + f * 12 * 60);
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }
}
