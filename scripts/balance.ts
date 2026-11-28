// Simula a economia sem gráficos: npm run balance
// Jogador-robô: compra prateleiras quando falta vaga, contrata auxiliares, aceita pedidos,
// e compra 1 empilhadeira + 1 operador quando tiver caixa.
import { Sim } from '../src/sim/Sim';
import { ECON } from '../src/sim/config';

const sim = new Sim(42);
const spots: [number, number][] = [];
for (let z = 6; z <= 10; z += 2) for (let x = 7; x <= 14; x += 3) spots.push([x, z]);
for (let x = 1; x <= 14; x += 3) spots.push([x, 10]);
const N = Number(process.argv[2] ?? 30);
for (let day = 1; day <= N; day++) {
  while (sim.s.day === day) {
    sim.update(1);
    for (const o of sim.s.orders.filter(x => x.state === 'offer')) sim.acceptOrder(o.id);
  }
  const { total, used } = sim.slotsInfo();
  if (total - used < 6) { const sp = spots.shift(); if (sp) sim.placeShelf(sp[0], sp[1], 0); }
  if (sim.auxCount < 3 && sim.s.money > 1500) sim.hireWorker();
  if (sim.s.forklifts.length === 0 && sim.s.money > ECON.forkliftCost + 2500) { sim.buyForklift(); sim.hireOperator(); }
  const r = sim.s.lastReport!;
  const st = sim.s.stats;
  console.log(
    `dia ${String(r.day).padStart(2)} | in ${String(r.boxesIn).padStart(3)} | out ${String(r.boxesOut).padStart(3)} | resultado ${String(Math.round(r.net)).padStart(6)} | caixa ${String(Math.round(sim.s.money)).padStart(7)} | vagas ${used}/${total} | func ${sim.auxCount}+${sim.operatorCount} | emp ${sim.s.forklifts.length} | pedidos ${st.ordersDone}/${st.ordersLate}/${st.ordersFailed} | rej ${st.trucksRejected} | rep ${sim.s.reputation.toFixed(0)}`
  );
}
