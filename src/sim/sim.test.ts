import { describe, it, expect } from 'vitest';
import { Grid, findPath, reachable } from './grid';
import { Sim, footprint } from './Sim';
import { DAY_LENGTH, ECON, LEVELS, SHELF_SLOTS } from './config';

const run = (sim: Sim, seconds: number) => { for (let i = 0; i < seconds * 10; i++) sim.update(0.1); };

describe('grid / pathfinding', () => {
  it('encontra caminho em grade livre', () => {
    const g = new Grid(10, 10);
    const p = findPath(g, { x: 0, z: 0 }, [{ x: 9, z: 9 }])!;
    expect(p[0]).toEqual({ x: 0, z: 0 });
    expect(p[p.length - 1]).toEqual({ x: 9, z: 9 });
    expect(p.length).toBe(10); // diagonal pura
  });
  it('contorna obstáculos', () => {
    const g = new Grid(10, 10);
    for (let z = 0; z < 9; z++) g.setBlocked(5, z, true);
    const p = findPath(g, { x: 0, z: 0 }, [{ x: 9, z: 0 }])!;
    expect(p).not.toBeNull();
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

describe('construção de prateleiras', () => {
  it('coloca prateleira e desconta o custo', () => {
    const sim = new Sim(1);
    const before = sim.s.money;
    expect(sim.placeShelf(8, 6, 0)).toBeNull();
    expect(sim.s.money).toBe(before - ECON.shelfCost);
    expect(sim.s.shelves.length).toBe(3);
    expect(sim.s.grid.isFree(8, 6)).toBe(false);
  });
  it('recusa sobreposição, fora do galpão e doca bloqueada', () => {
    const sim = new Sim(1);
    expect(sim.placeShelf(4, 5, 0)).toBe('Espaço ocupado');
    expect(sim.placeShelf(17, 3, 0)).toBe('Fora do galpão');
    expect(sim.placeShelf(8, 1, 0)).toBe('Mantenha a área da doca livre');
  });
  it('recusa saldo insuficiente', () => {
    const sim = new Sim(1);
    sim.s.money = 100;
    expect(sim.placeShelf(8, 6, 0)).toBe('Saldo insuficiente');
  });
  it('recusa parede de prateleiras que isole uma área', () => {
    const sim = new Sim(1, { workers: 0, shelves: false });
    sim.s.money = 1e6;
    // cerca a coluna x=0 em z = 3..11 (parede contra a borda) e fecha o topo
    // linha vertical de prateleiras em x=14 de z=3..11 não isola; criamos um bolsão em volta de uma prateleira
    expect(sim.placeShelf(10, 5, 0)).toBeNull();
    expect(sim.placeShelf(10, 7, 0)).toBeNull();
    expect(sim.placeShelf(9, 6, 1)).toBeNull(); // forma um L ao redor do vazio (11,6)? ainda acessível
    // Fechar totalmente (12,6)-(12,7)? não: só garantimos que a regra rejeita bloqueios reais:
    const fill = new Sim(2, { workers: 0, shelves: false });
    fill.s.money = 1e6;
    for (let z = 3; z <= 10; z += 1) { const g = fill.s.grid; for (let x = 0; x < g.w; x++) if (z === 3 || z === 4) g.setBlocked(x, z, true); }
    // grade totalmente cortada em z=3..4 => nenhuma doca alcança abaixo; qualquer prateleira abaixo "bloqueia"
    expect(fill.checkShelfPlacement(2, 8, 0)).toBe('Bloqueia o acesso');
  });
  it('remove prateleira vazia com reembolso e não remove cheia', () => {
    const sim = new Sim(1);
    const sh = sim.s.shelves[0];
    sh.slots[0] = { kind: 0, storedDay: 1, dwell: 3 };
    expect(sim.removeShelf(sh.id)).toBe('Esvazie a prateleira antes de remover');
    sh.slots[0] = null;
    const m = sim.s.money;
    expect(sim.removeShelf(sh.id)).toBeNull();
    expect(sim.s.money).toBe(m + Math.round(ECON.shelfCost * ECON.shelfRefund));
    expect(sim.s.grid.isFree(sh.x, sh.z)).toBe(true);
  });
  it('footprint respeita rotação', () => {
    expect(footprint(3, 4, 0)).toEqual([{ x: 3, z: 4 }, { x: 4, z: 4 }]);
    expect(footprint(3, 4, 1)).toEqual([{ x: 3, z: 4 }, { x: 3, z: 5 }]);
  });
});

describe('fluxo de recebimento', () => {
  it('caminhão chega, funcionários descarregam e guardam, caminhão sai', () => {
    const sim = new Sim(7);
    run(sim, 8);
    expect(sim.s.trucks.length).toBe(1);
    expect(sim.s.trucks[0].state).toBe('arriving');
    run(sim, 200);
    expect(sim.s.stats.boxesStored).toBeGreaterThan(5);
    expect(sim.s.stats.trucksHandled).toBeGreaterThanOrEqual(1);
    const { used } = sim.slotsInfo();
    expect(used).toBeGreaterThan(0);
  });
  it('nunca reserva a mesma vaga duas vezes e mantém contagem consistente', () => {
    const sim = new Sim(3, { workers: 4 });
    for (let i = 0; i < 3000; i++) {
      sim.update(0.1);
      const reserved = new Set<string>();
      for (const w of sim.s.workers) if (w.task) {
        const k = `${w.task.shelfId}:${w.task.slot}`;
        expect(reserved.has(k)).toBe(false);
        reserved.add(k);
      }
      for (const t of sim.s.trucks) expect(t.assigned).toBeGreaterThanOrEqual(0);
    }
  });
  it('sem prateleiras o caminhão desiste, gera multa e perde reputação', () => {
    const sim = new Sim(5, { shelves: false });
    run(sim, 400);
    expect(sim.s.stats.trucksRejected).toBeGreaterThan(0);
    expect(sim.s.acc.penalties + (sim.s.lastReport?.penalties ?? 0)).toBeGreaterThan(0);
    expect(sim.s.reputation).toBeLessThan(50);
  });
  it('é determinística com a mesma semente', () => {
    const a = new Sim(99), b = new Sim(99);
    run(a, 300); run(b, 300);
    expect(a.s.money).toBe(b.s.money);
    expect(a.s.stats).toEqual(b.s.stats);
  });
});

describe('economia', () => {
  it('fecha o dia cobrando salários e aluguel e pagando armazenagem', () => {
    const sim = new Sim(11, { workers: 2, shelves: false });
    sim.s.nextTruckIn = 1e9;
    sim.s.money = 1000;
    run(sim, DAY_LENGTH + 1);
    expect(sim.s.day).toBe(2);
    const r = sim.s.lastReport!;
    expect(r.salaries).toBe(2 * ECON.salaryDay);
    expect(r.rent).toBe(LEVELS[0].rent);
    expect(sim.s.money).toBe(1000 - 2 * ECON.salaryDay - LEVELS[0].rent);
  });
  it('contratação respeita saldo e limite do galpão', () => {
    const sim = new Sim(1, { workers: 0 });
    for (let i = 0; i < LEVELS[0].maxWorkers; i++) expect(sim.hireWorker()).toBeNull();
    expect(sim.hireWorker()).toBe('Limite de funcionários deste galpão atingido');
    const poor = new Sim(1, { workers: 0 });
    poor.s.money = 10;
    expect(poor.hireWorker()).toBe('Saldo insuficiente');
  });
  it('clientes retiram as caixas após o prazo, liberando vagas', () => {
    const sim = new Sim(1, { workers: 0 });
    sim.s.nextTruckIn = 1e9;
    sim.s.shelves[0].slots[0] = { kind: 1, storedDay: 1, dwell: 2 };
    run(sim, DAY_LENGTH * 2 + 2);
    expect(sim.s.shelves[0].slots[0]).not.toBeNull(); // ainda dentro do prazo (dwell = 2 dias)
    run(sim, DAY_LENGTH);
    expect(sim.s.shelves[0].slots[0]).toBeNull();
  });
});

describe('progressão', () => {
  it('expande o galpão preservando prateleiras e aumentando docas/limites', () => {
    const sim = new Sim(1);
    expect(sim.expand()).toBe('Saldo insuficiente');
    sim.s.money = LEVELS[1].cost + 10;
    expect(sim.expand()).toBeNull();
    expect(sim.s.level).toBe(2);
    expect(sim.s.grid.w).toBe(LEVELS[1].w);
    expect(sim.s.shelves.length).toBe(2);
    expect(sim.s.grid.isFree(4, 5)).toBe(false);
    expect(sim.docks.length).toBe(2);
    expect(sim.level.maxWorkers).toBe(8);
  });
  it('chega ao centro de distribuição e para no último nível', () => {
    const sim = new Sim(1);
    sim.s.money = 1e7;
    expect(sim.expand()).toBeNull(); expect(sim.expand()).toBeNull(); expect(sim.expand()).toBeNull();
    expect(sim.level.name).toBe('Centro de Distribuição');
    expect(sim.expand()).toBe('Você já tem o maior centro de distribuição');
  });
  it('com 2 docas, dois caminhões podem operar ao mesmo tempo', () => {
    const sim = new Sim(4, { workers: 4 });
    sim.s.money = 1e6; sim.expand();
    for (let x = 2; x <= 22; x += 3) for (let z = 5; z <= 13; z += 2) sim.placeShelf(x, z, 0);
    expect(sim.s.shelves.length).toBeGreaterThan(10);
    run(sim, 600);
    expect(sim.s.stats.trucksHandled).toBeGreaterThan(2);
  });
});

describe('capacidade por prateleira', () => {
  it('tem 6 vagas', () => expect(SHELF_SLOTS).toBe(6));
});
