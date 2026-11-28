// Simula a economia sem gráficos: npm run balance
// Estratégia simples: compra prateleira quando vagas livres < 6 e há saldo, contrata até 3 funcionários.
import { Sim } from '../src/sim/Sim';

const sim = new Sim(42);
const spots: [number, number][] = [];
for (let z = 5; z <= 10; z += 3) for (let x = 7; x <= 14; x += 3) spots.push([x, z]);
for (let day = 1; day <= 30; day++) {
  while (sim.s.day === day) sim.update(0.1);
  const { used, total } = sim.slotsInfo();
  if (total - used < 6) { const sp = spots.shift(); if (sp) sim.placeShelf(sp[0], sp[1], 0); }
  if (sim.s.workers.length < 3 && sim.s.money > 1500) sim.hireWorker();
  const r = sim.s.lastReport!;
  console.log(`dia ${String(r.day).padStart(2)} | caixas+ ${String(r.boxesIn).padStart(3)} | resultado ${String(Math.round(r.net)).padStart(6)} | caixa ${String(Math.round(sim.s.money)).padStart(7)} | vagas ${used}/${total} | func ${sim.s.workers.length} | rep ${sim.s.reputation.toFixed(0)}`);
}
