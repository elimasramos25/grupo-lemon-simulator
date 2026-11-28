import { Grid, findPath, reachable } from './grid';
import { Rng } from './rng';
import {
  DAY_LENGTH, ECON, LEVELS, MAX_TRUCK_BOXES, SHELF_SLOTS, STEP, WORKER_NAMES, type LevelDef
} from './config';
import type { Cell, DayAccum, Rot, Shelf, SimEvent, SimState, Truck, Worker } from './types';

const emptyAcc = (): DayAccum => ({
  handling: 0, storage: 0, salaries: 0, rent: 0, penalties: 0, boxesIn: 0, boxesOut: 0, trucks: 0
});

export const TRUCK_START_Z = -34;
export const TRUCK_DOCK_Z = -0.35;
export const money = (v: number) => `R$ ${Math.round(v).toLocaleString('pt-BR')}`;

export function footprint(x: number, z: number, rot: Rot): Cell[] {
  return rot === 0 ? [{ x, z }, { x: x + 1, z }] : [{ x, z }, { x, z: z + 1 }];
}
export function shelfCenter(s: { x: number; z: number; rot: Rot }): { x: number; z: number } {
  return s.rot === 0 ? { x: s.x + 1, z: s.z + 0.5 } : { x: s.x + 0.5, z: s.z + 1 };
}
const wrapPi = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export class Sim {
  s: SimState;
  events: SimEvent[] = [];
  private rng: Rng;
  private acc = 0;
  private nextId = 1;
  private fullWarnCd = 0;

  constructor(seed = 1234, opts: { workers?: number; shelves?: boolean } = {}) {
    this.rng = new Rng(seed);
    const L = LEVELS[0];
    this.s = {
      time: 0, day: 1, dayTime: 0,
      money: ECON.startMoney, reputation: 50,
      level: 1, grid: new Grid(L.w, L.h),
      shelves: [], trucks: [], workers: [],
      nextTruckIn: 5, shelvesVersion: 1, levelVersion: 1,
      stats: { boxesStored: 0, trucksHandled: 0, trucksRejected: 0 },
      acc: emptyAcc(), lastReport: null
    };
    const nw = opts.workers ?? 2;
    for (let i = 0; i < nw; i++) this.addWorker();
    if (opts.shelves !== false) {
      this.addShelfUnchecked(4, 5, 0);
      this.addShelfUnchecked(4, 8, 0);
    }
  }

  get level(): LevelDef { return LEVELS[this.s.level - 1]; }
  get nextLevel(): LevelDef | null { return LEVELS[this.s.level] ?? null; }
  get docks(): number[] { return this.level.docks; }

  private emit(kind: SimEvent['kind'], text: string) { this.events.push({ kind, text }); }
  drainEvents(): SimEvent[] { const e = this.events; this.events = []; return e; }

  // ---------- Passo de tempo ----------
  update(dt: number) {
    this.acc += dt;
    let guard = 0;
    while (this.acc >= STEP && guard++ < 200) { this.step(STEP); this.acc -= STEP; }
    if (guard >= 200) this.acc = 0;
  }

  private step(dt: number) {
    const s = this.s;
    s.time += dt;
    s.dayTime += dt;
    this.fullWarnCd = Math.max(0, this.fullWarnCd - dt);
    this.spawnTrucks(dt);
    for (const t of s.trucks.slice()) this.updateTruck(t, dt);
    this.assignTasks();
    for (const w of s.workers) this.updateWorker(w, dt);
    if (s.dayTime >= DAY_LENGTH) this.endDay();
  }

  // ---------- Caminhões ----------
  private spawnTrucks(dt: number) {
    const s = this.s;
    s.nextTruckIn -= dt;
    if (s.nextTruckIn > 0) return;
    const free = this.docks.map((_, i) => i).filter(i => !s.trucks.some(t => t.dock === i));
    if (free.length === 0) { s.nextTruckIn = 5; return; }
    const dock = free[this.rng.int(0, free.length - 1)];
    const lv = s.level;
    const n = Math.min(MAX_TRUCK_BOXES, this.rng.int(5 + lv * 2, 8 + lv * 4));
    const cargo: number[] = [];
    for (let i = 0; i < n; i++) cargo.push(this.rng.int(0, 2));
    s.trucks.push({
      id: this.nextId++, dock, state: 'arriving', z: TRUCK_START_Z, speed: 6,
      cargo, total: n, assigned: 0, doorTimer: 1.5, waited: 0, patience: 70 + 12 * n
    });
    s.acc.trucks++;
    this.emit('info', `Caminhão com ${n} caixas a caminho da Doca ${dock + 1}`);
    const base = 60 - 0.4 * s.reputation;
    s.nextTruckIn = (base / Math.sqrt(this.docks.length)) * (0.8 + this.rng.next() * 0.4);
  }

  private updateTruck(t: Truck, dt: number) {
    const s = this.s;
    if (t.state === 'arriving') {
      t.speed = Math.max(1.2, Math.min(7, 1.2 + (TRUCK_DOCK_Z - t.z) * 0.9));
      t.z += t.speed * dt;
      if (t.z >= TRUCK_DOCK_Z) { t.z = TRUCK_DOCK_Z; t.speed = 0; t.state = 'docked'; }
    } else if (t.state === 'docked') {
      if (t.doorTimer > 0) { t.doorTimer -= dt; return; }
      t.waited += dt;
      if (t.cargo.length === 0 && t.assigned === 0) {
        t.state = 'leaving'; t.speed = 0;
        s.stats.trucksHandled++;
        s.reputation = Math.min(100, s.reputation + 0.8);
        this.emit('good', `Doca ${t.dock + 1} liberada: ${t.total} caixas recebidas`);
      } else if (t.waited > t.patience) {
        const rejected = t.cargo.length;
        const fine = rejected * ECON.rejectPenalty;
        s.money -= fine; s.acc.penalties += fine;
        s.stats.trucksRejected++;
        s.reputation = Math.max(0, s.reputation - 4);
        for (const w of s.workers) {
          if (w.task && w.task.truckId === t.id && (w.state === 'toPickup' || w.state === 'pickup')) this.cancelTask(w);
        }
        t.cargo = []; t.assigned = 0; t.state = 'leaving'; t.speed = 0;
        this.emit('bad', `Caminhão desistiu: ${rejected} caixas recusadas (multa ${money(fine)})`);
      }
    } else {
      t.speed = Math.min(9, t.speed + 4 * dt);
      t.z -= t.speed * dt;
      if (t.z < TRUCK_START_Z) s.trucks.splice(s.trucks.indexOf(t), 1);
    }
  }

  // ---------- Funcionários ----------
  private addWorker(): Worker {
    const s = this.s;
    const dockX = this.docks[0];
    const id = this.nextId++;
    const w: Worker = {
      id, name: WORKER_NAMES[(s.workers.length) % WORKER_NAMES.length],
      x: dockX + 0.5 + (s.workers.length % 3 - 1) * 0.9, z: 2.5 + Math.floor(s.workers.length / 3) * 0.9,
      heading: Math.PI, state: 'idle', path: [], pi: 0, carrying: null, task: null,
      timer: 0, cooldown: 0, moving: false, vest: s.workers.length % 2, skin: s.workers.length % 3
    };
    s.workers.push(w);
    return w;
  }

  hireWorker(): string | null {
    const s = this.s;
    if (s.workers.length >= this.level.maxWorkers) return 'Limite de funcionários deste galpão atingido';
    if (s.money < ECON.hireCost) return 'Saldo insuficiente';
    s.money -= ECON.hireCost;
    const w = this.addWorker();
    this.emit('good', `${w.name} contratado(a)`);
    return null;
  }

  private cellOf(w: { x: number; z: number }): Cell { return { x: Math.floor(w.x), z: Math.floor(w.z) }; }

  private accessCells(fp: Cell[], extra?: Set<number>): Cell[] {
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

  private findFreeSlot(from: Cell): { shelf: Shelf; i: number } | null {
    let best: { shelf: Shelf; i: number } | null = null;
    let bestScore = Infinity;
    for (const sh of this.s.shelves) {
      const c = shelfCenter(sh);
      const d = Math.hypot(c.x - from.x, c.z - from.z);
      for (let i = 0; i < SHELF_SLOTS; i++) {
        if (sh.slots[i] || sh.reserved[i]) continue;
        const score = d + (i >> 1) * 0.3;
        if (score < bestScore) { bestScore = score; best = { shelf: sh, i }; }
      }
    }
    return best;
  }

  private assignTasks() {
    const s = this.s;
    for (const w of s.workers) {
      if (w.state !== 'idle' || w.cooldown > 0) continue;
      let truck: Truck | null = null, rem = 0;
      for (const t of s.trucks) {
        if (t.state !== 'docked' || t.doorTimer > 0) continue;
        const r = t.cargo.length - t.assigned;
        if (r > rem) { rem = r; truck = t; }
      }
      if (!truck) return;
      const pickup: Cell = { x: this.docks[truck.dock] + ((w.id % 3) - 1), z: 0 };
      const slot = this.findFreeSlot(pickup);
      if (!slot) {
        w.cooldown = 1.5;
        if (this.fullWarnCd <= 0) { this.emit('bad', 'Armazenagem cheia: construa mais prateleiras'); this.fullWarnCd = 25; }
        continue;
      }
      const path = findPath(s.grid, this.cellOf(w), [pickup]);
      if (!path) { w.cooldown = 1; continue; }
      slot.shelf.reserved[slot.i] = true;
      truck.assigned++;
      w.task = { truckId: truck.id, shelfId: slot.shelf.id, slot: slot.i, pickup };
      w.path = path; w.pi = path.length > 1 ? 1 : 0; w.state = 'toPickup';
    }
  }

  private cancelTask(w: Worker) {
    if (w.task) {
      const sh = this.s.shelves.find(x => x.id === w.task!.shelfId);
      if (sh) sh.reserved[w.task.slot] = false;
    }
    w.task = null; w.state = 'idle'; w.path = []; w.pi = 0; w.cooldown = 1; w.moving = false;
  }

  private turnTo(w: Worker, desired: number, dt: number) {
    const d = wrapPi(desired - w.heading);
    const maxTurn = 9 * dt;
    w.heading = wrapPi(w.heading + Math.max(-maxTurn, Math.min(maxTurn, d)));
  }

  /** Anda ao longo do caminho; retorna true ao chegar ao fim. */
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
      case 'toPickup':
        if (this.moveAlong(w, dt)) { w.state = 'pickup'; w.timer = 0.8; }
        break;
      case 'pickup': {
        w.moving = false;
        this.turnTo(w, Math.PI, dt);
        w.timer -= dt;
        if (w.timer > 0) break;
        const t = s.trucks.find(x => x.id === w.task!.truckId);
        if (!t || t.state !== 'docked' || t.cargo.length === 0) { this.cancelTask(w); break; }
        const sh = s.shelves.find(x => x.id === w.task!.shelfId)!;
        const goals = this.accessCells(footprint(sh.x, sh.z, sh.rot));
        const path = findPath(s.grid, this.cellOf(w), goals);
        if (!path) { this.cancelTask(w); w.cooldown = 2; break; }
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
        const sh = s.shelves.find(x => x.id === w.task!.shelfId)!;
        const c = shelfCenter(sh);
        this.turnTo(w, Math.atan2(c.x - w.x, c.z - w.z), dt);
        w.timer -= dt;
        if (w.timer > 0) break;
        sh.slots[w.task!.slot] = { kind: w.carrying ?? 0, storedDay: s.day, dwell: 2 + Math.floor(this.rng.next() * 4) };
        sh.reserved[w.task!.slot] = false;
        w.carrying = null; w.task = null; w.state = 'idle'; w.path = []; w.pi = 0;
        s.money += ECON.handlingFee; s.acc.handling += ECON.handlingFee; s.acc.boxesIn++;
        s.stats.boxesStored++;
        s.shelvesVersion++;
        break;
      }
    }
  }

  private repathAll() {
    const s = this.s;
    for (const w of s.workers) {
      if (w.state === 'toPickup' && w.task) {
        const p = findPath(s.grid, this.cellOf(w), [w.task.pickup]);
        if (p) { w.path = p; w.pi = p.length > 1 ? 1 : 0; } else this.cancelTask(w);
      } else if (w.state === 'toShelf' && w.task) {
        const sh = s.shelves.find(x => x.id === w.task!.shelfId)!;
        const p = findPath(s.grid, this.cellOf(w), this.accessCells(footprint(sh.x, sh.z, sh.rot)));
        if (p) { w.path = p; w.pi = p.length > 1 ? 1 : 0; }
      }
    }
  }

  // ---------- Construção ----------
  shelfAt(x: number, z: number): Shelf | null {
    for (const sh of this.s.shelves) if (footprint(sh.x, sh.z, sh.rot).some(c => c.x === x && c.z === z)) return sh;
    return null;
  }

  /** Valida apenas a geometria/regras (sem checar dinheiro). Retorna motivo ou null se válido. */
  checkShelfPlacement(x: number, z: number, rot: Rot): string | null {
    const s = this.s, g = s.grid;
    const fp = footprint(x, z, rot);
    for (const c of fp) {
      if (!g.inside(c.x, c.z)) return 'Fora do galpão';
      if (!g.isFree(c.x, c.z)) return 'Espaço ocupado';
      for (const d of this.docks) if (c.z <= 2 && Math.abs(c.x - d) <= 2) return 'Mantenha a área da doca livre';
      for (const w of s.workers) if (Math.floor(w.x) === c.x && Math.floor(w.z) === c.z) return 'Funcionário no local';
    }
    // Conectividade: docas, funcionários e todas as prateleiras precisam continuar acessíveis.
    const extra = new Set(fp.map(c => g.idx(c.x, c.z)));
    const vis = reachable(g, this.docks.map(d => ({ x: d, z: 0 })), extra);
    for (const d of this.docks) if (!vis[g.idx(d, 0)]) return 'Bloqueia o acesso';
    for (const w of s.workers) { const c = this.cellOf(w); if (g.isFree(c.x, c.z) && !vis[g.idx(c.x, c.z)]) return 'Bloqueia o acesso'; }
    const reachableShelf = (cells: Cell[]) => this.accessCells(cells, extra).some(c => vis[g.idx(c.x, c.z)]);
    for (const sh of s.shelves) if (!reachableShelf(footprint(sh.x, sh.z, sh.rot))) return 'Bloqueia o acesso';
    if (!reachableShelf(fp)) return 'Bloqueia o acesso';
    return null;
  }

  private addShelfUnchecked(x: number, z: number, rot: Rot): Shelf {
    const sh: Shelf = {
      id: this.nextId++, x, z, rot,
      slots: new Array(SHELF_SLOTS).fill(null), reserved: new Array(SHELF_SLOTS).fill(false)
    };
    for (const c of footprint(x, z, rot)) this.s.grid.setBlocked(c.x, c.z, true);
    this.s.shelves.push(sh);
    this.s.shelvesVersion++;
    return sh;
  }

  placeShelf(x: number, z: number, rot: Rot): string | null {
    const why = this.checkShelfPlacement(x, z, rot);
    if (why) return why;
    if (this.s.money < ECON.shelfCost) return 'Saldo insuficiente';
    this.s.money -= ECON.shelfCost;
    this.addShelfUnchecked(x, z, rot);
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
    s.money += Math.round(ECON.shelfCost * ECON.shelfRefund);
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
    s.levelVersion++;
    s.shelvesVersion++;
    this.emit('good', `Expansão concluída: ${next.name}`);
    return null;
  }

  // ---------- Economia diária ----------
  private endDay() {
    const s = this.s;
    let stored = 0;
    for (const sh of s.shelves) for (const sl of sh.slots) if (sl) stored++;
    const storage = stored * ECON.storageFeeDay;
    const salaries = s.workers.length * ECON.salaryDay;
    const rent = this.level.rent;
    s.money += storage - salaries - rent;
    s.acc.storage = storage; s.acc.salaries = salaries; s.acc.rent = rent;
    // Retirada automática pelo cliente (substituída pela expedição em etapas futuras).
    let out = 0;
    for (const sh of s.shelves) {
      for (let i = 0; i < sh.slots.length; i++) {
        const b = sh.slots[i];
        if (b && s.day - b.storedDay >= b.dwell) { sh.slots[i] = null; out++; }
      }
    }
    s.acc.boxesOut = out;
    if (out) s.shelvesVersion++;
    const a = s.acc;
    const net = a.handling + a.storage - a.salaries - a.rent - a.penalties;
    s.lastReport = { ...a, day: s.day, net };
    this.emit(net >= 0 ? 'good' : 'bad', `Dia ${s.day} encerrado: resultado ${net >= 0 ? '+' : '-'}${money(Math.abs(net))}`);
    if (s.money < 0) this.emit('bad', 'Caixa negativo! Reduza custos ou receba mais cargas');
    s.acc = emptyAcc();
    s.day++; s.dayTime = 0;
  }

  // ---------- Consultas para a interface ----------
  slotsInfo() {
    let total = 0, used = 0;
    for (const sh of this.s.shelves) { total += SHELF_SLOTS; for (const sl of sh.slots) if (sl) used++; }
    return { total, used };
  }
  clock(): string {
    const f = this.s.dayTime / DAY_LENGTH;
    const mins = Math.floor(6 * 60 + f * 12 * 60);
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }
}
