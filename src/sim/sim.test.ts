import { describe, it, expect } from 'vitest';
import { Grid, findPath, reachable } from './grid';
import { RESERVED_MSG, Sim, TRUCK_DOCK_Z, footprint, slotWorld } from './Sim';
import { DAY_LENGTH, ECON, LEVELS, PALLET_QTY, PRODUCTS, SHELF_SLOTS } from './config';
import type { Order, Truck } from './types';

const run = (sim: Sim, seconds: number) => { for (let i = 0; i < seconds * 10; i++) sim.update(0.1); };

function palletTruck(id: number, kinds: number[]): Truck {
  return {
    id, dock: 0, state: 'docked', dir: 'in', pallets: true, orderId: null, loaded: 0, z: TRUCK_DOCK_Z, speed: 0,
    cargo: kinds.slice(), total: kinds.length, assigned: 0, doorTimer: 0, waited: 0, patience: 400
  };
}
function offer(sim: Sim, id: number, kind: number, qty: number, timeLimit = 300): Order {
  const o: Order = {
    id, client: 'Cliente Teste', kind, qty, state: 'offer', reward: qty * ECON.outFeeBox, timeLimit,
    offerExpires: 1e9, deadline: 0, late: false, picked: 0, pending: 0, loaded: 0, truckId: null, contractId: null
  };
  sim.s.orders.push(o);
  return o;
}
/** Cenário sem tráfego aleatório. */
function quiet(seed = 1, opts: { workers?: number } = {}) {
  ECON.avariaChance = 0; ECON.returnChance = 0; ECON.breakdownBase = 0;      // eventos aleatórios só quando o teste pede
  const sim = new Sim(seed, opts);
  sim.s.nextTruckIn = 1e9; sim.s.nextOrderIn = 1e9; sim.s.money = 100000;
  return sim;
}

describe('grid / pathfinding', () => {
  it('encontra caminho em grade livre', () => {
    const g = new Grid(10, 10);
    const p = findPath(g, { x: 0, z: 0 }, [{ x: 9, z: 9 }])!;
    expect(p[0]).toEqual({ x: 0, z: 0 });
    expect(p[p.length - 1]).toEqual({ x: 9, z: 9 });
    expect(p.length).toBe(10);
  });
  it('contorna obstáculos', () => {
    const g = new Grid(10, 10);
    for (let z = 0; z < 9; z++) g.setBlocked(5, z, true);
    const p = findPath(g, { x: 0, z: 0 }, [{ x: 9, z: 0 }])!;
    expect(p.some(c => c.z === 9)).toBe(true);
  });
  it('retorna null quando não há caminho', () => {
    const g = new Grid(10, 10);
    for (let z = 0; z < 10; z++) g.setBlocked(5, z, true);
    expect(findPath(g, { x: 0, z: 0 }, [{ x: 9, z: 0 }])).toBeNull();
  });
  it('não corta quinas na diagonal', () => {
    const g = new Grid(3, 3);
    g.setBlocked(1, 0, true); g.setBlocked(0, 1, true);
    expect(findPath(g, { x: 0, z: 0 }, [{ x: 1, z: 1 }])).toBeNull();
  });
  it('reachable respeita bloqueios hipotéticos', () => {
    const g = new Grid(5, 1);
    const vis = reachable(g, [{ x: 0, z: 0 }], new Set([g.idx(2, 0)]));
    expect(vis[g.idx(1, 0)]).toBe(1);
    expect(vis[g.idx(3, 0)]).toBe(0);
  });
});

describe('construção de prateleiras (Etapa 1)', () => {
  it('coloca prateleira e desconta o custo', () => {
    const sim = new Sim(1);
    const before = sim.s.money;
    expect(sim.placeShelf(8, 6, 0)).toBeNull();
    expect(sim.s.money).toBe(before - ECON.shelfCost);
    expect(sim.s.shelves.length).toBe(3);
    expect(sim.s.grid.isFree(8, 6)).toBe(false);
  });
  it('recusa sobreposição, fora do galpão e áreas reservadas', () => {
    const sim = new Sim(1);
    expect(sim.placeShelf(4, 5, 0)).toBe('Espaço ocupado');
    expect(sim.placeShelf(17, 3, 0)).toBe('Fora do galpão');
    expect(sim.placeShelf(8, 1, 0)).toBe(RESERVED_MSG);      // doca
    expect(sim.placeShelf(8, 4, 0)).toBe(RESERVED_MSG);      // aisle da separação
    expect(sim.placeShelf(2, 1, 0)).toBe(RESERVED_MSG);      // estacionamento
  });
  it('recusa saldo insuficiente', () => {
    const sim = new Sim(1);
    sim.s.money = 100;
    expect(sim.placeShelf(8, 6, 0)).toBe('Saldo insuficiente');
  });
  it('recusa construção que isole áreas', () => {
    const fill = new Sim(2, { workers: 0, shelves: false });
    for (let x = 0; x < fill.s.grid.w; x++) { fill.s.grid.setBlocked(x, 5, true); fill.s.grid.setBlocked(x, 6, true); }
    expect(fill.checkShelfPlacement(2, 8, 0)).toBe('Bloqueia o acesso');
  });
  it('remove prateleira vazia com reembolso e não remove cheia', () => {
    const sim = new Sim(1);
    const sh = sim.s.shelves[0];
    sh.slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    expect(sim.removeShelf(sh.id)).toBe('Esvazie a prateleira antes de remover');
    sh.slots[0] = null;
    const m = sim.s.money;
    expect(sim.removeShelf(sh.id)).toBeNull();
    expect(sim.s.money).toBe(m + Math.round(ECON.shelfCost * ECON.shelfRefund));
  });
  it('footprint e posição das vagas respeitam a rotação', () => {
    expect(footprint(3, 4, 0)).toEqual([{ x: 3, z: 4 }, { x: 4, z: 4 }]);
    expect(footprint(3, 4, 1)).toEqual([{ x: 3, z: 4 }, { x: 3, z: 5 }]);
    expect(slotWorld({ x: 3, z: 4, rot: 0 }, 0)).toEqual({ x: 3.5, z: 4.5 });
    expect(slotWorld({ x: 3, z: 4, rot: 0 }, 1)).toEqual({ x: 4.5, z: 4.5 });
    expect(slotWorld({ x: 3, z: 4, rot: 1 }, 0)).toEqual({ x: 3.5, z: 5.5 });
    expect(slotWorld({ x: 3, z: 4, rot: 1 }, 1)).toEqual({ x: 3.5, z: 4.5 });
  });
});

describe('recebimento de caixas (Etapa 1 continua valendo)', () => {
  it('caminhão chega, funcionários guardam só nos níveis 0 e 1 e o caminhão sai', () => {
    const sim = new Sim(7);
    run(sim, 8);
    expect(sim.s.trucks.length).toBe(1);
    run(sim, 250);
    expect(sim.s.stats.boxesStored).toBeGreaterThan(5);
    expect(sim.s.stats.trucksHandled).toBeGreaterThanOrEqual(1);
    for (const sh of sim.s.shelves) for (let i = 4; i < 6; i++) expect(sh.slots[i]).toBeNull(); // nível alto: só empilhadeira
  });
  it('não reserva a mesma vaga duas vezes (todos os tipos de tarefa)', () => {
    const sim = new Sim(3, { workers: 4 });
    sim.s.money = 1e6;
    sim.buyForklift(); sim.hireOperator();
    for (let i = 0; i < 4000; i++) {
      sim.update(0.1);
      const seen = new Set<string>();
      const add = (k: string) => { expect(seen.has(k)).toBe(false); seen.add(k); };
      for (const w of sim.s.workers) if (w.task && w.task.bayId === null && w.task.slot >= 0) add(`${w.task.shelfId}:${w.task.slot}`);
      for (const f of sim.s.forklifts) if (f.task && f.load === null) add(`${f.task.shelfId}:${f.task.slot}`);
      for (const t of sim.s.trucks) expect(t.assigned).toBeGreaterThanOrEqual(0);
    }
  });
  it('sem prateleiras o caminhão desiste, gera multa e perde reputação', () => {
    const sim = new Sim(5, { shelves: false });
    run(sim, 400);
    expect(sim.s.stats.trucksRejected).toBeGreaterThan(0);
    expect(sim.s.reputation).toBeLessThan(50);
  });
  it('é determinística com a mesma semente', () => {
    const a = new Sim(99), b = new Sim(99);
    run(a, 300); run(b, 300);
    expect(a.s.money).toBe(b.s.money);
    expect(a.s.stats).toEqual(b.s.stats);
  });
});

describe('empilhadeiras e paletes', () => {
  it('compra e contratação respeitam saldo e limites', () => {
    const sim = new Sim(1);
    sim.s.money = 100;
    expect(sim.buyForklift()).toBe('Saldo insuficiente');
    expect(sim.hireOperator()).toBe('Saldo insuficiente');
    sim.s.money = 1e6;
    expect(sim.buyForklift()).toBeNull();
    expect(sim.buyForklift()).toBe('Limite de empilhadeiras deste galpão atingido');
    expect(sim.hireOperator()).toBeNull();
    expect(sim.hireOperator()).toBe('Limite de operadores deste galpão atingido');
    expect(sim.s.forklifts.length).toBe(1);
    expect(sim.operatorCount).toBe(1);
  });
  it('sem operador a tarefa fica na fila e nada é movido', () => {
    const sim = quiet();
    sim.buyForklift();
    sim.s.trucks.push(palletTruck(9001, [0, 1]));
    run(sim, 30);
    expect(sim.s.stats.palletsStored).toBe(0);
    expect(sim.forkQueueLength()).toBe(2);
    expect(sim.s.forklifts[0].state).toBe('idle');
  });
  it('sem empilhadeira também espera (e o caminhão acaba desistindo)', () => {
    const sim = quiet();
    sim.hireOperator();
    const t = palletTruck(9001, [0, 1]); t.patience = 40;
    sim.s.trucks.push(t);
    run(sim, 60);
    expect(sim.s.stats.trucksRejected).toBe(1);
    expect(sim.s.stats.palletsStored).toBe(0);
  });
  it('empilhadeira recebe paletes do caminhão e guarda nas vagas altas ou baixas', () => {
    const sim = quiet();
    sim.buyForklift(); sim.hireOperator();
    sim.s.trucks.push(palletTruck(9001, [0, 1, 2]));
    const before = sim.s.money;
    run(sim, 100);                                   // antes do fechamento do dia (120 s)
    expect(sim.s.stats.palletsStored).toBe(3);
    const pallets = sim.s.shelves.flatMap(sh => sh.slots.map((u, i) => ({ u, i }))).filter(x => x.u?.pallet);
    expect(pallets.length).toBe(3);
    // prefere vagas altas
    expect(pallets.every(p => (p.i >> 1) === 2)).toBe(true);
    expect(sim.s.money).toBe(before + 3 * ECON.palletFee);
    expect(sim.s.trucks.some(t => t.id === 9001 && t.state !== 'leaving')).toBe(false);
    // volta ao estacionamento e libera o operador
    run(sim, 40);
    expect(sim.s.forklifts[0].operatorId).toBeNull();
    expect(sim.s.workers.find(w => w.role === 'operator')!.driving).toBe(false);
  });
  it('os garfos sobem de verdade até a altura da vaga antes de soltar o palete', () => {
    const sim = quiet();
    sim.buyForklift(); sim.hireOperator();
    sim.s.trucks.push(palletTruck(9001, [0]));
    let maxH = 0, sawLoad = false;
    for (let i = 0; i < 1200; i++) {
      sim.update(0.1);
      const f = sim.s.forklifts[0];
      maxH = Math.max(maxH, f.forkH);
      if (f.load) sawLoad = true;
    }
    expect(sawLoad).toBe(true);
    expect(maxH).toBeGreaterThan(2.5);
  });
  it('workers não guardam caixas em vagas altas mesmo com a prateleira lotada embaixo', () => {
    const sim = quiet(3, { workers: 3 });
    sim.s.nextTruckIn = 1;
    run(sim, 400);
    for (const sh of sim.s.shelves) for (let i = 4; i < 6; i++) expect(sh.slots[i]).toBeNull();
  });
});

describe('pedidos, separação e expedição', () => {
  it('gera ofertas a partir do estoque e só aceita se houver estoque disponível', () => {
    const sim = quiet(); sim.s.nextOrderIn = 1;
    run(sim, 5);
    expect(sim.s.orders.length).toBe(0); // sem estoque
    const o = offer(sim, 8001, 0, 3);
    expect(sim.acceptOrder(o.id)).toBe('Estoque insuficiente de Alimentos');
    for (let i = 0; i < 3; i++) sim.s.shelves[0].slots[i] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    expect(sim.acceptOrder(o.id)).toBeNull();
    expect(o.state).toBe('active');
    expect(sim.committed(0)).toBe(3);
    expect(sim.available(0)).toBe(0);
  });
  it('pedido de caixas: caminhão de expedição chega, funcionários separam, carregam e o cliente paga', () => {
    const sim = quiet();
    const sh = sim.s.shelves[0];
    for (let i = 0; i < 3; i++) sh.slots[i] = { kind: 1, qty: 1, pallet: false, storedDay: 1 };
    const o = offer(sim, 8001, 1, 3);
    expect(sim.acceptOrder(o.id)).toBeNull();
    const before = sim.s.money;
    run(sim, 120);
    expect(o.state).toBe('done');
    expect(o.loaded).toBe(3);
    expect(sim.s.money).toBe(before + o.reward);
    expect(sim.s.stats.ordersDone).toBe(1);
    expect(sim.s.reputation).toBeGreaterThan(50);
    expect(sh.slots.slice(0, 3).every(x => x === null)).toBe(true);
    expect(sim.s.trucks.length).toBe(0);
  });
  it('pedido que exige palete: empilhadeira leva à baia e funcionários separam as caixas', () => {
    const sim = quiet();
    sim.buyForklift(); sim.hireOperator();
    const sh = sim.s.shelves[0];
    sh.slots[4] = { kind: 2, qty: PALLET_QTY, pallet: true, storedDay: 1 };   // nível alto
    const o = offer(sim, 8001, 2, 5);
    expect(sim.acceptOrder(o.id)).toBeNull();
    const before = sim.s.money;
    let sawBay = false;
    for (let i = 0; i < 2000 && o.state === 'active'; i++) {
      sim.update(0.1);
      if (sim.s.bays.some(b => b.unit)) sawBay = true;
    }
    expect(sawBay).toBe(true);
    expect(o.state).toBe('done');
    expect(sim.s.money).toBeGreaterThan(before + o.reward - 200);   // custo só de combustível no dia
    // sobra do palete (3 caixas) volta ao estoque pela empilhadeira
    run(sim, 120);
    expect(sim.stockOf(2)).toBe(PALLET_QTY - 5);
    const back = sim.s.shelves.flatMap(s => s.slots).find(u => u?.pallet);
    expect(back?.qty).toBe(3);
    expect(sim.s.bays.every(b => !b.unit && !b.lock)).toBe(true);
  });
  it('pedido atrasado paga menos e reduz reputação; pedido não entregue gera multa', () => {
    const late = quiet(); const sh = late.s.shelves[0];
    sh.slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    sh.slots[1] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    const o = offer(late, 8001, 0, 2, 5);                 // prazo curtíssimo
    late.acceptOrder(o.id);
    run(late, 200);
    expect(o.state).toBe('late');
    expect(late.s.stats.ordersLate).toBe(1);
    expect(late.s.reputation).toBeLessThan(50);

    const fail = quiet(2, { workers: 0 });                // ninguém para separar
    fail.s.shelves[0].slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    fail.s.shelves[0].slots[1] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    const o2 = offer(fail, 8002, 0, 2, 30);
    fail.acceptOrder(o2.id);
    const money0 = fail.s.money;
    for (let i = 0; i < 1100 && o2.state === 'active'; i++) fail.update(0.1);
    expect(o2.state).toBe('failed');
    expect(fail.s.money).toBe(money0 - Math.round(o2.reward * ECON.failPenaltyFactor));
    run(fail, 40);
    expect(fail.s.trucks.length).toBe(0);
  });
  it('oferta não aceita expira', () => {
    const sim = quiet();
    const o = offer(sim, 8001, 0, 2); o.offerExpires = 10;
    run(sim, 15);
    expect(o.state).toBe('expired');
  });
});

describe('economia', () => {
  it('fecha o dia cobrando salários, aluguel, manutenção e combustível', () => {
    const sim = quiet(11, { workers: 2 });
    sim.s.shelves = []; sim.s.grid = new Grid(18, 12); (sim as any).setupLevelStructures?.();
    sim.s.money = 20000;
    sim.buyForklift(); sim.hireOperator();
    const m0 = sim.s.money;
    run(sim, DAY_LENGTH + 1);
    const r = sim.s.lastReport!;
    expect(r.salaries).toBe(2 * ECON.salaryDay + ECON.operatorSalaryDay);
    expect(r.rent).toBe(LEVELS[0].rent);
    expect(r.maintenance).toBe(ECON.forkliftMaintDay);
    expect(sim.s.money).toBe(m0 - r.salaries - r.rent - r.maintenance - r.fuel);
  });
  it('armazenagem diária cobra por caixa e por palete', () => {
    const sim = quiet(1, { workers: 0 });
    sim.s.money = 1000;
    sim.s.shelves[0].slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    sim.s.shelves[0].slots[4] = { kind: 0, qty: PALLET_QTY, pallet: true, storedDay: 1 };
    run(sim, DAY_LENGTH + 1);
    expect(sim.s.lastReport!.storage).toBe(ECON.storageFeeDay + ECON.palletStorageDay);
  });
  it('contratação respeita saldo e limite do galpão', () => {
    const sim = new Sim(1, { workers: 0 });
    for (let i = 0; i < LEVELS[0].maxWorkers; i++) expect(sim.hireWorker()).toBeNull();
    expect(sim.hireWorker()).toBe('Limite de funcionários deste galpão atingido');
    const poor = new Sim(1, { workers: 0 });
    poor.s.money = 10;
    expect(poor.hireWorker()).toBe('Saldo insuficiente');
  });
});

describe('progressão', () => {
  it('expande preservando prateleiras e criando baias/docas novas', () => {
    const sim = new Sim(1);
    expect(sim.expand()).toBe('Saldo insuficiente');
    sim.s.money = LEVELS[1].cost + 10;
    expect(sim.expand()).toBeNull();
    expect(sim.s.level).toBe(2);
    expect(sim.s.grid.w).toBe(LEVELS[1].w);
    expect(sim.s.shelves.length).toBe(2);
    expect(sim.s.grid.isFree(4, 5)).toBe(false);
    expect(sim.docks.length).toBe(2);
    expect(sim.s.bays.length).toBe(18);   // 5 de separação + 4 de paletização por doca
    expect(sim.level.maxForklifts).toBe(2);
  });
  it('chega ao centro de distribuição e para no último nível', () => {
    const sim = new Sim(1);
    sim.s.money = 1e7;
    for (let i = 0; i < 4; i++) expect(sim.expand()).toBeNull();
    expect(sim.level.name).toBe('Terminal Logístico');
    expect(sim.docks.length).toBe(5);
    expect(sim.expand()).toBe('Você já tem o maior centro de distribuição');
  });
  it('2 docas: recebimento e expedição operam juntos sem travar', () => {
    const sim = new Sim(4, { workers: 4 });
    sim.s.money = 1e6; sim.expand();
    sim.buyForklift(); sim.hireOperator();
    for (let x = 2; x <= 22; x += 3) for (let z = 7; z <= 13; z += 2) sim.placeShelf(x, z, 0);
    expect(sim.s.shelves.length).toBeGreaterThan(10);
    for (let d = 0; d < 3 * 12; d++) {
      run(sim, 10);
      for (const o of sim.s.orders.filter(x => x.state === 'offer').slice(0, 2)) sim.acceptOrder(o.id);
    }
    expect(sim.s.stats.trucksHandled).toBeGreaterThan(3);
    expect(sim.s.stats.ordersDone + sim.s.stats.ordersLate).toBeGreaterThan(0);
  });
});

function boxTruck(id: number, kinds: number[]): Truck {
  return { ...palletTruck(id, kinds), pallets: false };
}
const inLane = (x: number, z: number, docks = [9]) => docks.some(d => z <= 4 && Math.abs(x - d) <= 3);

describe('paletização: empilhadeira também para caixas pequenas', () => {
  it('com empilhadeira+operador, caixas viram paletes no chão e a empilhadeira leva para a prateleira', () => {
    const sim = quiet(5, { workers: 3 });
    sim.buyForklift(); sim.hireOperator();
    const before = sim.s.money;
    sim.s.trucks.push(boxTruck(9001, [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1]));
    let sawPalBay = false;
    for (let i = 0; i < 1500; i++) { sim.update(0.1); if (sim.s.bays.some(b => b.type === 'pal' && b.unit)) sawPalBay = true; }
    expect(sawPalBay).toBe(true);
    expect(sim.s.stats.boxesStored).toBe(11);
    // nenhuma caixa solta nas prateleiras: tudo foi paletizado
    const units = sim.s.shelves.flatMap(sh => sh.slots).filter(Boolean);
    expect(units.every(u => u!.pallet)).toBe(true);
    expect(units.reduce((n, u) => n + u!.qty, 0)).toBe(11);
    const p0 = units.find(u => u!.kind === 0)!;
    expect(p0.qty).toBe(8);                               // palete completo
    expect(sim.s.bays.every(b => !b.unit && !b.lock && b.incoming === 0 && b.rkind === null)).toBe(true);
    expect(sim.s.money).toBeGreaterThanOrEqual(before + 11 * ECON.handlingFee - 400);
  });
  it('sem empilhadeira o fluxo manual da Etapa 1 continua (caixas direto nas vagas baixas)', () => {
    const sim = quiet(5, { workers: 3 });
    sim.s.trucks.push(boxTruck(9001, [0, 1, 2, 0]));
    run(sim, 100);
    const units = sim.s.shelves.flatMap(sh => sh.slots).filter(Boolean);
    expect(units.length).toBe(4);
    expect(units.every(u => !u!.pallet)).toBe(true);
  });
  it('palete incompleto é levado depois de um tempo sem novas caixas', () => {
    const sim = quiet(5, { workers: 2 });
    sim.buyForklift(); sim.hireOperator();
    sim.s.trucks.push(boxTruck(9001, [2, 2, 2]));
    run(sim, 110);
    const units = sim.s.shelves.flatMap(sh => sh.slots).filter(Boolean);
    expect(units.length).toBe(1);
    expect(units[0]!.pallet).toBe(true);
    expect(units[0]!.qty).toBe(3);
  });
});

describe('esvaziar prateleira', () => {
  it('prateleira em esvaziamento não recebe nada e as caixas vão para outro lugar', () => {
    const sim = quiet(5, { workers: 2 });
    const [a, b] = sim.s.shelves;
    for (let i = 0; i < 2; i++) a.slots[i] = { kind: 1, qty: 1, pallet: false, storedDay: 1 };
    expect(sim.toggleDrain(a.id)).toBeNull();
    expect(a.draining).toBe(true);
    sim.s.trucks.push(boxTruck(9001, [0, 0]));               // chegada nova: não pode entrar na prateleira marcada
    run(sim, 150);
    expect(a.slots.every(x => x === null)).toBe(true);        // esvaziou
    expect(b.slots.filter(Boolean).length).toBe(4);          // 2 remanejadas + 2 novas, tudo na outra (4 vagas manuais)
    expect(sim.removeShelf(a.id)).toBeNull();                // agora pode vender
  });
  it('paletes saem pela empilhadeira; liberar a prateleira volta a receber mercadoria', () => {
    const sim = quiet(5, { workers: 2 });
    sim.buyForklift(); sim.hireOperator();
    const [a, b] = sim.s.shelves;
    a.slots[4] = { kind: 0, qty: PALLET_QTY, pallet: true, storedDay: 1 };
    sim.toggleDrain(a.id);
    run(sim, 100);
    expect(a.slots[4]).toBeNull();
    expect(b.slots.some(u => u?.pallet)).toBe(true);
    expect(sim.stockOf(0)).toBe(PALLET_QTY);
    sim.toggleDrain(a.id);                                   // autoriza de novo
    expect(a.draining).toBe(false);
    sim.s.trucks.push(boxTruck(9002, [1]));
    run(sim, 60);
    expect(sim.stockOf(1)).toBe(1);
  });
  it('sem espaço em outras prateleiras nada é movido (e a mercadoria não se perde)', () => {
    const sim = quiet(5, { workers: 2 });
    const [a, b] = sim.s.shelves;
    for (let i = 0; i < 6; i++) { a.slots[i] = { kind: 0, qty: 1, pallet: false, storedDay: 1 }; b.slots[i] = { kind: 0, qty: 1, pallet: false, storedDay: 1 }; }
    sim.toggleDrain(a.id);
    run(sim, 60);
    expect(sim.stockOf(0)).toBe(12);
  });
  it('avisa quando a prateleira ficou vazia', () => {
    const sim = quiet(5, { workers: 1 });
    sim.s.shelves[0].slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    sim.toggleDrain(sim.s.shelves[0].id);
    run(sim, 60);
    expect(sim.events.concat(sim.drainEvents()).some(e => e.text.includes('esvaziada'))).toBe(true);
  });
});

describe('trânsito: funcionários fora do caminho da empilhadeira', () => {
  it('auxiliares sem tarefa vão para a área de espera, longe das faixas de circulação', () => {
    const sim = quiet(5, { workers: 4 });
    run(sim, 15);
    for (const w of sim.s.workers) expect(inLane(Math.floor(w.x), Math.floor(w.z))).toBe(false);
  });
  it('quem está parado na porta sai da frente e a empilhadeira conclui o recebimento', () => {
    const sim = quiet(5, { workers: 0 });
    sim.buyForklift(); sim.hireOperator();
    // auxiliar parado exatamente no centro da porta, na rota da empilhadeira
    sim.hireWorker();
    const w = sim.s.workers.find(x => x.role === 'aux')!;
    w.x = 9.5; w.z = 0.5; w.cooldown = 99;                 // preso na tarefa 'nada' (não vai para a espera sozinho)
    sim.s.trucks.push(palletTruck(9001, [0, 1]));
    let maxWait = 0;
    for (let i = 0; i < 1500; i++) { sim.update(0.1); maxWait = Math.max(maxWait, sim.s.forklifts[0].wait); }
    expect(sim.s.stats.palletsStored).toBe(2);
    expect(maxWait).toBeLessThan(8);                        // nunca travou de vez
    expect(Math.hypot(w.x - 9.5, w.z - 0.5)).toBeGreaterThan(0.9);  // saiu do caminho
  });
  it('faixas separadas: auxiliares usam as laterais da porta e a empilhadeira o centro', () => {
    const sim = quiet(5, { workers: 4 });
    sim.buyForklift(); sim.hireOperator();
    sim.s.trucks.push(boxTruck(9001, [0, 1, 2, 0, 1, 2]));
    const doorXs = new Set<number>();
    for (let i = 0; i < 600; i++) {
      sim.update(0.1);
      for (const w of sim.s.workers) if (w.role === 'aux' && w.task?.type === 'in') doorXs.add(w.task.pickup.x);
    }
    expect([...doorXs].every(x => x === 8 || x === 10)).toBe(true);
  });
});

describe('capacidade', () => {
  it('prateleira tem 8 vagas (4 níveis)', () => expect(SHELF_SLOTS).toBe(8));
});


// ====================== ETAPA 3 ======================
describe('mover e girar prateleiras', () => {
  it('prateleira vazia pode ser movida e girada (cobra taxa) e as células são atualizadas', () => {
    const sim = quiet(1, { workers: 0 });
    const sh = sim.s.shelves[0];                      // (4,5) rot 0
    const m0 = sim.s.money;
    expect(sim.moveShelf(sh.id, 4, 5, 1)).toBeNull(); // girar no lugar
    expect(sh.rot).toBe(1);
    expect(sim.s.grid.isFree(5, 5)).toBe(true);       // célula antiga liberada
    expect(sim.s.grid.isFree(4, 6)).toBe(false);
    expect(sim.moveShelf(sh.id, 12, 8, 0)).toBeNull();
    expect([sh.x, sh.z, sh.rot]).toEqual([12, 8, 0]);
    expect(sim.s.grid.isFree(4, 5)).toBe(true);
    expect(sim.s.grid.isFree(13, 8)).toBe(false);
    expect(sim.s.money).toBe(m0 - 2 * ECON.moveShelfFee);
  });
  it('recusa mover com mercadoria dentro, para lugar ocupado/reservado e sem saldo', () => {
    const sim = quiet(1, { workers: 0 });
    const [a, b] = sim.s.shelves;
    a.slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    expect(sim.moveShelf(a.id, 12, 8, 0)).toBe('Esvazie a prateleira antes de mover (botão Esvaziar)');
    expect(sim.moveShelf(b.id, 4, 5, 0)).toBe('Espaço ocupado');            // em cima da outra
    expect(sim.moveShelf(b.id, 8, 1, 0)).toBe(RESERVED_MSG);
    expect(b.x).toBe(4);
    sim.s.money = 5;
    expect(sim.moveShelf(b.id, 12, 8, 0)).toBe('Saldo insuficiente');
  });
  it('fluxo completo: esvaziar → mover → liberar', () => {
    const sim = quiet(5, { workers: 2 });
    const [a, b] = sim.s.shelves;
    a.slots[0] = { kind: 1, qty: 1, pallet: false, storedDay: 1 };
    sim.toggleDrain(a.id);
    run(sim, 60);
    expect(a.slots.every(x => x === null)).toBe(true);
    expect(sim.moveShelf(a.id, 11, 8, 1)).toBeNull();
    sim.toggleDrain(a.id);
    expect(a.draining).toBe(false);
  });
});

describe('4º nível e empilhadeira retrátil', () => {
  it('empilhadeira comum só chega ao nível 2; a retrátil guarda no nível 3', () => {
    const sim = quiet();
    sim.buyMachine('fork'); sim.hireOperator();
    sim.s.trucks.push(palletTruck(9001, [0, 1, 2, 0, 1]));
    run(sim, 200);
    const lv = (i: number) => i >> 1;
    const fork = sim.s.shelves.flatMap(sh => sh.slots.map((u, i) => ({ u, i }))).filter(x => x.u?.pallet);
    expect(fork.length).toBe(5);
    expect(fork.filter(x => lv(x.i) === 2).length).toBe(4);   // prefere o nível alto (2 prateleiras = 4 vagas)
    expect(fork.every(x => lv(x.i) <= 2)).toBe(true);          // nunca chega ao nível 3

    const sim2 = quiet();
    sim2.buyMachine('reach'); sim2.hireOperator();
    sim2.s.trucks.push(palletTruck(9001, [0, 1, 2, 0, 1]));
    run(sim2, 260);
    const reach = sim2.s.shelves.flatMap(sh => sh.slots.map((u, i) => ({ u, i }))).filter(x => x.u?.pallet);
    expect(reach.length).toBe(5);
    expect(reach.some(x => lv(x.i) === 3)).toBe(true);
  });
  it('limites de máquinas por galpão', () => {
    const sim = quiet();
    expect(sim.buyMachine('fork')).toBeNull();
    expect(sim.buyMachine('reach')).toBe('Limite de empilhadeiras deste galpão atingido');
    expect(sim.buyMachine('jack')).toBeNull();
    expect(sim.buyMachine('agv')).toBe('Limite de máquinas deste galpão atingido');
  });
});

describe('paleteira, robô e empilhadeira elétrica', () => {
  it('paleteira usa um auxiliar livre, não descarrega caminhão e só alcança o chão', () => {
    const sim = quiet(5, { workers: 2 });
    sim.buyMachine('jack');
    sim.s.trucks.push(boxTruck(9001, [0, 0, 0]));
    run(sim, 120);
    const units = sim.s.shelves.flatMap(sh => sh.slots.map((u, i) => ({ u, i }))).filter(x => x.u);
    expect(units.length).toBe(1);
    expect(units[0].u!.pallet).toBe(true);
    expect(units[0].i >> 1).toBe(0);                    // palete no nível do chão
    expect(units[0].u!.qty).toBe(3);
    expect(sim.s.workers.every(w => !w.driving)).toBe(true);
  });
  it('paleteira nunca pega palete de caminhão (doca alta)', () => {
    const sim = quiet(5, { workers: 2 });
    sim.buyMachine('jack');
    const t = palletTruck(9001, [0]); t.patience = 30;
    sim.s.trucks.push(t);
    run(sim, 60);
    expect(sim.s.stats.palletsStored).toBe(0);
    expect(sim.s.stats.trucksRejected).toBe(1);
  });
  it('robô autônomo trabalha sem operador nem auxiliar', () => {
    const sim = quiet(5, { workers: 0 });
    sim.buyMachine('agv');
    const sh = sim.s.shelves[0];
    sh.slots[0] = { kind: 1, qty: 8, pallet: true, storedDay: 1 };
    const o = offer(sim, 8001, 1, 4);
    expect(sim.acceptOrder(o.id)).toBeNull();
    let moved = false;
    for (let i = 0; i < 400; i++) { sim.update(0.1); if (sim.s.bays.some(b => b.type === 'sep' && b.unit)) moved = true; }
    expect(moved).toBe(true);                          // o robô levou o palete à baia de separação
    expect(sim.operatorCount).toBe(0);
  });
  it('empilhadeira elétrica gasta bateria, recarrega no estacionamento e não gasta combustível', () => {
    const sim = quiet(5, { workers: 0 });
    sim.buyMachine('elec'); sim.hireOperator();
    sim.s.trucks.push(palletTruck(9001, [0, 1]));
    const f = sim.s.forklifts[0];
    let minBat = 100;
    for (let i = 0; i < 800; i++) { sim.update(0.1); minBat = Math.min(minBat, f.battery); }
    expect(sim.s.stats.palletsStored).toBe(2);
    expect(minBat).toBeLessThan(100);
    f.battery = 10;
    run(sim, 40);
    expect(f.battery).toBeGreaterThan(30);
    run(sim, DAY_LENGTH);
    expect(sim.s.lastReport!.fuel).toBe(0);
  });
  it('máquina quebrada fica parada até o conserto', () => {
    const sim = quiet(5, { workers: 0 });
    sim.buyMachine('fork'); sim.hireOperator();
    ECON.breakdownBase = 1;                              // garante a quebra na virada do dia
    run(sim, DAY_LENGTH + 2);
    ECON.breakdownBase = 0;
    const f = sim.s.forklifts[0];
    expect(sim.s.stats.breakdowns).toBe(1);
    expect(f.repair).toBeGreaterThan(0);
    sim.s.trucks.push(palletTruck(9001, [0]));
    run(sim, 20);
    expect(sim.s.stats.palletsStored).toBe(0);           // ainda em conserto
    run(sim, 120);
    expect(f.repair).toBe(0);
    expect(sim.s.stats.palletsStored).toBe(1);
  });
});

describe('esteiras', () => {
  it('esteira descarrega o caminhão sozinha e o robô guarda os paletes (zero funcionários)', () => {
    const sim = quiet(5, { workers: 0 });
    sim.buyMachine('agv');
    expect(sim.buyConveyor()).toBeNull();
    expect(sim.s.grid.isFree(6, 0)).toBe(false);          // braços da esteira ocupam o piso
    sim.s.trucks.push(boxTruck(9001, [0, 0, 0, 0, 0, 0, 1, 1]));
    for (let i = 0; i < 1600; i++) sim.update(0.1);
    expect(sim.s.stats.boxesStored).toBe(8);
    const units = sim.s.shelves.flatMap(sh => sh.slots).filter(Boolean);
    expect(units.reduce((n, u) => n + u!.qty, 0)).toBe(8);
    expect(units.every(u => u!.pallet)).toBe(true);
    expect(sim.s.trucks.length).toBe(0);
  });
  it('compra: uma por doca, cobra e a manutenção entra no fechamento do dia', () => {
    const sim = quiet(5, { workers: 0 });
    const m0 = sim.s.money;
    expect(sim.buyConveyor()).toBeNull();
    expect(sim.buyConveyor()).toBe('Todas as docas já têm esteira');
    expect(sim.s.money).toBe(m0 - ECON.conveyorCost);
    run(sim, DAY_LENGTH + 1);
    expect(sim.s.lastReport!.maintenance).toBe(ECON.conveyorMaintDay);
  });
});

describe('produtos pesados e refrigerados', () => {
  it('produto pesado só chega em palete; refrigerado só vai para prateleira refrigerada', () => {
    const sim = quiet(7, { workers: 3 });
    sim.expand(); sim.expand(); sim.s.money = 1e6;        // nível 3: libera todos os produtos
    expect(sim.s.level).toBe(3);
    const heavy = PRODUCTS.findIndex(p => p.heavy), cold = PRODUCTS.findIndex(p => p.cold);
    expect(sim.placeShelf(9, 8, 0, true)).toBeNull();     // câmara fria
    const coldShelf = sim.s.shelves.find(x => x.cold)!;
    sim.buyMachine('fork'); sim.hireOperator();
    sim.s.nextTruckIn = 1;
    let sawHeavyBox = false;
    for (let i = 0; i < 6000; i++) {
      sim.update(0.1);
      for (const t of sim.s.trucks) if (t.dir === 'in' && !t.pallets && t.cargo.includes(heavy)) sawHeavyBox = true;
      for (const sh of sim.s.shelves) sh.slots.forEach(u => {
        if (!u) return;
        if (PRODUCTS[u.kind].cold) expect(sh.cold).toBe(true);
        else expect(sh.cold).toBe(false);
      });
    }
    expect(sawHeavyBox).toBe(false);
    expect(coldShelf.slots.some(Boolean) || sim.s.stats.boxesStored > 0).toBe(true);
    expect(cold).toBeGreaterThan(-1);
  });
  it('prateleira refrigerada custa mais e tem custo diário de energia', () => {
    const sim = quiet(1, { workers: 0 });
    const m0 = sim.s.money;
    expect(sim.placeShelf(9, 8, 0, true)).toBeNull();
    expect(sim.s.money).toBe(m0 - ECON.coldShelfCost);
    sim.s.nextTruckIn = 1e9;
    run(sim, DAY_LENGTH + 1);
    expect(sim.s.lastReport!.energy).toBe(ECON.coldShelfEnergyDay);
  });
});

describe('regras, contratos, turno e devoluções', () => {
  it('aceitar pedidos automaticamente respeita valor mínimo e limite de ativos', () => {
    const sim = quiet(1, { workers: 0 });
    for (let i = 0; i < 6; i++) sim.s.shelves[0].slots[i] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    const cheap = offer(sim, 8001, 0, 2); cheap.reward = 100;          // R$ 50 por caixa
    const good = offer(sim, 8002, 0, 2);                                // R$ 90 por caixa
    sim.setRules({ autoAccept: true, minPerBox: 80, maxActive: 4 });
    run(sim, 1);
    expect(cheap.state).toBe('offer');
    expect(good.state).toBe('active');
  });
  it('contrato recorrente gera pedidos nos dias combinados, paga prêmio e dá bônus ao final', () => {
    const sim = quiet(5, { workers: 3 });
    sim.s.level = 2;
    const sh = sim.s.shelves[0];
    for (let i = 0; i < 4; i++) sh.slots[i] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    sim.s.contracts.push({ id: 7001, client: 'Cliente Fixo', kind: 0, qty: 2, everyDays: 1, cycles: 1, state: 'offer', nextDay: 0, fails: 0, offerExpires: 1e9, perBoxPrice: 105 });
    expect(sim.acceptContract(7001)).toBeNull();
    const m0 = sim.s.money;
    run(sim, DAY_LENGTH + 5);                                          // vira o dia → cria o pedido do contrato
    const o = sim.s.orders.find(x => x.contractId === 7001)!;
    expect(o).toBeDefined();
    expect(o.reward).toBe(210);
    run(sim, 100);
    expect(o.state).toBe('done');
    expect(sim.s.contracts.find(c => c.id === 7001)!.state).toBe('ended');
    expect(sim.s.money).toBeGreaterThan(m0);                           // pedido + bônus de R$ 300
  });
  it('contrato sem estoque gera multa e é cancelado após 2 falhas', () => {
    const sim = quiet(5, { workers: 0 });
    sim.s.contracts.push({ id: 7002, client: 'Cliente X', kind: 0, qty: 3, everyDays: 1, cycles: 5, state: 'active', nextDay: 2, fails: 0, offerExpires: 1e9, perBoxPrice: 105 });
    const m0 = sim.s.money;
    run(sim, DAY_LENGTH * 3 + 5);
    expect(sim.s.contracts.find(c => c.id === 7002)!.state).toBe('ended');
    expect(sim.s.money).toBeLessThan(m0);
  });
  it('turno da noite aumenta o tráfego e os salários em 50%', () => {
    const a = quiet(3, { workers: 2 }), b = quiet(3, { workers: 2 });
    b.toggleNight();
    a.s.nextTruckIn = b.s.nextTruckIn = 1e9;
    run(a, DAY_LENGTH + 1); run(b, DAY_LENGTH + 1);
    expect(b.s.lastReport!.salaries).toBe(Math.round(a.s.lastReport!.salaries * 1.5));
    expect(b.s.night).toBe(true);
  });
  it('depois de um pedido entregue o cliente pode devolver caixas (caminhão de devolução)', () => {
    const sim = quiet(5, { workers: 3 });
    ECON.returnChance = 1;
    const sh = sim.s.shelves[0];
    for (let i = 0; i < 3; i++) sh.slots[i] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    const o = offer(sim, 8001, 0, 3);
    sim.acceptOrder(o.id);
    run(sim, 100);
    ECON.returnChance = 0;
    expect(o.state).toBe('done');
    expect(sim.s.returns.length + sim.s.stats.returnsHandled).toBe(1);
    sim.s.nextTruckIn = 1;
    run(sim, 20);
    expect(sim.s.stats.returnsHandled).toBe(1);
  });
  it('avaria elimina uma caixa e cobra', () => {
    const sim = quiet(5, { workers: 0 });
    sim.s.shelves[0].slots[0] = { kind: 0, qty: 1, pallet: false, storedDay: 1 };
    sim.s.nextTruckIn = 1e9;
    ECON.avariaChance = 1;
    run(sim, DAY_LENGTH + 1);
    ECON.avariaChance = 0;
    expect(sim.s.stats.avarias).toBe(1);
    expect(sim.stockOf(0)).toBe(0);
  });
});
