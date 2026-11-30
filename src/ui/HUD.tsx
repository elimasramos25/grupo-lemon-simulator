import { useState, useSyncExternalStore } from 'react';
import type { Game, QualitySetting } from '../game';

const brl = (v: number) => (v < 0 ? '-' : '') + 'R$ ' + Math.abs(Math.round(v)).toLocaleString('pt-BR');

function Btn(p: { label: string; sub?: string; on: () => void; active?: boolean; disabled?: boolean; icon: string }) {
  return (
    <button className={'tool' + (p.active ? ' active' : '')} onClick={p.on} disabled={p.disabled} aria-pressed={p.active}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={p.icon} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className="tl">{p.label}</span>
      {p.sub && <span className="ts">{p.sub}</span>}
    </button>
  );
}

const ICON = {
  shelf: 'M4 3v18M20 3v18M4 8h16M4 14h16M4 20h16M8 5.5h3M13 11.5h3M7 17.5h3',
  rotate: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  snow: 'M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9M9 4.5l3 2.5 3-2.5M9 19.5l3-2.5 3 2.5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  worker: 'M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 20c0-4 3-6 7-6s7 2 7 6',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  cam: 'M3 8h4l2-3h6l2 3h4v11H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  drain: 'M4 20h16M7 20V8l5-4 5 4v12M10 12h4M10 16h4',
  fork: 'M5 3v15M5 18h9M14 18l3-3h3M9 14h8M9 10h8M3 21h5M13 21h4',
  orders: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  op: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 20c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M8 3.5h8'
};

export function HUD({ game }: { game: Game }) {
  const s = useSyncExternalStore(game.subscribe, game.getSnapshot);
  const [panel, setPanel] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [fleetOpen, setFleetOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const pct = s.slotsTotal ? Math.round((s.slotsUsed / s.slotsTotal) * 100) : 0;
  const canExpand = s.nextLevel && s.money >= s.nextLevel.cost;
  const building = s.mode !== 'none';

  return (
    <>
      <header className="topbar">
        <div className="brand"><span className="dot" />grupo:lemon<small>{s.levelName}</small></div>
        <div className="stat money" title="Caixa"><label>Caixa</label><b className={s.money < 0 ? 'neg' : ''}>{brl(s.money)}</b></div>
        <div className="stat"><label>Dia {s.day}</label><b>{s.clock}</b></div>
        <div className="stat hide-sm" title="Reputação"><label>Reputação</label><b>{Math.round(s.reputation)}</b></div>
        <div className="spacer" />
        <div className="speed" role="group" aria-label="Velocidade">
          <button onClick={() => game.setSpeed(0)} className={s.speed === 0 ? 'on' : ''} aria-label="Pausar">❚❚</button>
          <button onClick={() => game.setSpeed(1)} className={s.speed === 1 ? 'on' : ''}>1×</button>
          <button onClick={() => game.setSpeed(2)} className={s.speed === 2 ? 'on' : ''}>2×</button>
          <button onClick={() => game.setSpeed(4)} className={s.speed === 4 ? 'on' : ''}>4×</button>
        </div>
        <button className="icon" onClick={() => setPanel(p => !p)} aria-label="Painel de gestão">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M5 20V10M12 20V4M19 20v-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" /></svg>
        </button>
        <button className="icon" onClick={() => setMenu(m => !m)} aria-label="Configurações">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </header>

      {panel && (
        <aside className="panel">
          <h3>Armazenagem</h3>
          <div className="bar"><i style={{ width: pct + '%' }} className={pct > 90 ? 'full' : ''} /></div>
          <p>{s.slotsUsed} de {s.slotsTotal} vagas ({s.shelves} prateleiras)</p>
          <p>Vagas altas (só empilhadeira): {s.palletSlotsUsed}/{s.palletSlotsTotal}</p>
          <h3>Operação</h3>
          <ul>
            <li><span>Auxiliares</span><b>{s.workers}/{s.maxWorkers}</b></li>
            <li><span>Operadores</span><b>{s.operators}/{s.maxForklifts}</b></li>
            <li><span>Empilhadeiras</span><b>{s.forklifts}/{s.maxForklifts}</b></li>
            <li><span>Fila da empilhadeira</span><b className={s.forkQueue > 0 && (s.forklifts === 0 || s.operators === 0) ? 'neg' : ''}>{s.forkQueue}</b></li>
            <li><span>Pedidos (ok/atraso/falha)</span><b>{s.ordersDone}/{s.ordersLate}/{s.ordersFailed}</b></li>
            <li><span>Caminhões no pátio</span><b>{s.trucks}</b></li>
            <li><span>Caixas recebidas</span><b>{s.boxesStored}</b></li>
            <li><span>Cargas concluídas</span><b>{s.trucksHandled}</b></li>
            <li><span>Cargas recusadas</span><b>{s.trucksRejected}</b></li>
          </ul>
          <h3>Custos por dia</h3>
          <ul>
            <li><span>Aluguel</span><b>{brl(s.rentDay)}</b></li>
            <li><span>Salários</span><b>{brl(s.workers * s.salaryDay + s.operators * 90)}</b></li>
            <li><span>Manutenção</span><b>{brl(s.forklifts * 40)}</b></li>
          </ul>
          {s.lastReport && (<>
            <h3>Dia {s.lastReport.day}</h3>
            <ul>
              <li><span>Recebimento</span><b className="pos">+{brl(s.lastReport.handling)}</b></li>
              <li><span>Armazenagem</span><b className="pos">+{brl(s.lastReport.storage)}</b></li>
              <li><span>Expedição</span><b className="pos">+{brl(s.lastReport.outbound)}</b></li>
              <li><span>Salários</span><b className="neg">-{brl(s.lastReport.salaries)}</b></li>
              <li><span>Aluguel</span><b className="neg">-{brl(s.lastReport.rent)}</b></li>
              {(s.lastReport.maintenance + s.lastReport.fuel) > 0 && <li><span>Empilhadeiras (manut. + combustível)</span><b className="neg">-{brl(s.lastReport.maintenance + s.lastReport.fuel)}</b></li>}
              {s.lastReport.penalties > 0 && <li><span>Multas</span><b className="neg">-{brl(s.lastReport.penalties)}</b></li>}
              <li className="total"><span>Resultado</span><b className={s.lastReport.net >= 0 ? 'pos' : 'neg'}>{brl(s.lastReport.net)}</b></li>
            </ul>
          </>)}
        </aside>
      )}

      {menu && (
        <aside className="panel menu">
          <h3>Gráficos</h3>
          <div className="seg">
            {(['auto', 'high', 'medium', 'low'] as QualitySetting[]).map(q => (
              <button key={q} className={s.quality === q ? 'on' : ''} onClick={() => game.setQuality(q)}>
                {{ auto: 'Auto', high: 'Alto', medium: 'Médio', low: 'Baixo' }[q]}
              </button>
            ))}
          </div>
          <p className="muted">{s.fps} FPS · Auto reduz a qualidade se o aparelho engasgar.</p>
          <h3>Controles</h3>
          <ul className="help">
            <li>Arrastar: mover a câmera</li>
            <li>Botão direito / dois dedos: girar</li>
            <li>Roda / pinça: zoom</li>
            <li>WASD: mover · Q/E: girar · +/−: zoom</li>
            <li>B construir · R girar · V esvaziar/liberar · X vender · Esc cancelar · Espaço pausar</li>
          </ul>
          <button className="wide" onClick={() => { game.resetCamera(); setMenu(false); }}>Recentralizar câmera</button>
        </aside>
      )}

      {fleetOpen && (
        <aside className="panel orders fleet">
          <h3>Equipe</h3>
          <div className="row"><div><b>Auxiliar</b><span>{s.workers}/{s.maxWorkers} · {brl(s.hireCost)} · R$ 55/dia</span></div>
            <button disabled={s.workers >= s.maxWorkers || s.money < s.hireCost} onClick={() => game.hire()}>Contratar</button></div>
          <div className="row"><div><b>Operador habilitado</b><span>{s.operators}/{s.maxForklifts} · {brl(s.operatorHire)} · R$ 90/dia</span></div>
            <button disabled={s.operators >= s.maxForklifts || s.money < s.operatorHire} onClick={() => game.hireOperator()}>Contratar</button></div>
          <h3>Máquinas ({s.machineCount}/{s.machineMax}) · com operador {s.operatedCount}/{s.operatedMax}</h3>
          {s.machines.map(m => (
            <div className="row" key={m.kind}>
              <div><b>{m.name}{m.owned ? ` · ${m.owned}` : ''}</b><span>{m.driver} · {m.info}</span></div>
              <button disabled={!m.canBuy || s.machineCount >= s.machineMax || (m.driver === 'operador' && s.operatedCount >= s.operatedMax)} onClick={() => game.buyMachine(m.kind)}>{brl(m.cost)}</button>
            </div>
          ))}
          {s.fleet.length > 0 && <><h3>Frota atual</h3>
            <ul>{s.fleet.map(f => <li key={f.id}><span>{f.name}</span><b className={f.state === 'em conserto' ? 'neg' : ''}>{f.state}{f.kind === 'elec' ? ` · ${f.battery}%` : ''}{f.repair > 0 ? ` (${f.repair}s)` : ''}</b></li>)}</ul></>}
          <h3>Esteiras</h3>
          <div className="row"><div><b>Esteira de recebimento ({s.conveyors}/{s.docksCount})</b><span>descarrega caixas sozinha até a paletização · R$ 20/dia</span></div>
            <button disabled={s.conveyors >= s.docksCount || s.money < s.conveyorCost} onClick={() => game.buyConveyor()}>{brl(s.conveyorCost)}</button></div>
          <h3>Turno</h3>
          <div className="row"><div><b>Turno da noite {s.night ? '(ligado)' : '(desligado)'}</b><span>mais cargas e pedidos · salários +50%</span></div>
            <button className={s.night ? 'on' : ''} onClick={() => game.toggleNight()}>{s.night ? 'Desligar' : 'Ligar'}</button></div>
          <p className="muted">Imprevistos: {s.stats.breakdowns} quebras · {s.stats.avarias} avarias · {s.stats.returnsHandled} devoluções</p>
          <p className="muted">Alcance máximo atual dos paletes: nível {s.palletCap + 1 > 0 ? s.palletCap + 1 : '—'} (retrátil libera o 4º nível).</p>
        </aside>
      )}

      {ordersOpen && (
        <aside className="panel orders">
          <h3>Regras automáticas</h3>
          <label className="rule"><input type="checkbox" checked={s.rules.autoAccept} onChange={e => game.setRules({ autoAccept: e.target.checked })} /> Aceitar pedidos automaticamente</label>
          {s.rules.autoAccept && (
            <div className="rule2">
              <label>Mínimo por caixa <select value={s.rules.minPerBox} onChange={e => game.setRules({ minPerBox: Number(e.target.value) })}>{[70, 80, 90, 100, 110].map(v => <option key={v} value={v}>R$ {v}</option>)}</select></label>
              <label>Máx. ativos <select value={s.rules.maxActive} onChange={e => game.setRules({ maxActive: Number(e.target.value) })}>{[1, 2, 3, 4, 6, 8].map(v => <option key={v} value={v}>{v}</option>)}</select></label>
            </div>
          )}
          <h3>Contratos recorrentes</h3>
          {s.contracts.length === 0 && <p>Contratos aparecem a partir do Galpão Médio, quando há estoque.</p>}
          {s.contracts.map(c => (
            <div key={c.id} className={'order ' + (c.state === 'active' ? 'active' : c.state === 'ended' ? 'done' : c.state === 'offer' ? '' : 'expired')}>
              <div className="oh"><b>{c.client}</b><span>R$ {c.price}/cx</span></div>
              <div className="os">{c.qty} cx de {c.product} a cada {c.everyDays} dias · {c.cycles} entregas restantes
                {c.state === 'offer' && <> · expira em {c.offerLeft}s</>}{c.state === 'active' && c.fails > 0 && <> · {c.fails} falha(s)</>}{c.state === 'ended' && <> · encerrado</>}</div>
              {c.state === 'offer' && <div className="oa"><button className="wide ok" onClick={() => game.acceptContract(c.id)}>Fechar contrato</button><button className="wide" onClick={() => game.declineContract(c.id)}>Recusar</button></div>}
            </div>
          ))}
          <h3>Pedidos de clientes</h3>
          {s.orders.length === 0 && <p>Nenhum pedido ainda. Armazene mercadorias: os clientes pedem o que você tem em estoque.</p>}
          {s.orders.map(o => (
            <div key={o.id} className={'order ' + o.state}>
              <div className="oh"><b>{o.client}</b><span>{brl(o.reward)}</span></div>
              <div className="os">{o.qty} cx de {o.product}
                {o.state === 'offer' && <> · oferta expira em {o.offerLeft}s · prazo {o.timeLimit}s</>}
                {o.state === 'active' && <> · <span className={o.secondsLeft < 0 ? 'neg' : ''}>{o.secondsLeft >= 0 ? `${o.secondsLeft}s restantes` : `atrasado ${-o.secondsLeft}s`}</span></>}
                {o.state === 'done' && <> · entregue no prazo</>}
                {o.state === 'late' && <> · entregue com atraso</>}
                {o.state === 'failed' && <> · não entregue (multa)</>}
                {o.state === 'expired' && <> · recusado/expirou</>}
              </div>
              {o.state === 'active' && (
                <div className="bar small"><i style={{ width: Math.round((o.loaded / o.qty) * 100) + '%' }} /></div>
              )}
              {o.state === 'active' && <div className="os">{o.picked} separadas · {o.loaded}/{o.qty} no caminhão</div>}
              {o.state === 'offer' && (
                <div className="oa">
                  <button className="wide ok" disabled={!o.canAccept} onClick={() => game.acceptOrder(o.id)}>{o.canAccept ? 'Aceitar' : 'Sem estoque'}</button>
                  <button className="wide" onClick={() => game.declineOrder(o.id)}>Recusar</button>
                </div>
              )}
            </div>
          ))}
        </aside>
      )}

      <div className="toasts" aria-live="polite">
        {s.toasts.map(t => <div key={t.id} className={'toast ' + t.kind} onClick={() => game.dismissToast(t.id)}>{t.text}</div>)}
      </div>

      {s.hint && <div className={'hint' + (s.hintBad ? ' bad' : '')}>{s.hint}</div>}

      <nav className="toolbar">
        {building && s.pending && (
          <>
            <Btn label="Confirmar" icon={ICON.check} on={() => game.confirm()} active />
            <Btn label="Cancelar" icon={ICON.close} on={() => game.cancel()} />
          </>
        )}
        <Btn label="Prateleira" sub={brl(s.coldBuild ? s.coldShelfCost : s.shelfCost)} icon={ICON.shelf} on={() => game.setMode('build')} active={s.mode === 'build'} />
        {s.mode === 'build' && <Btn label="Refrigerada" sub={s.coldBuild ? 'ligada' : 'desligada'} icon={ICON.snow} on={() => game.toggleCold()} active={s.coldBuild} />}
        {(s.mode === 'build' || (s.mode === 'move' && s.moving)) && <Btn label="Girar" sub={s.rot === 0 ? '↔' : '↕'} icon={ICON.rotate} on={() => game.rotate()} />}
        <Btn label="Mover/Girar" sub={`R$ ${s.moveFee}`} icon={ICON.move} on={() => game.setMode('move')} active={s.mode === 'move'} />
        <Btn label="Esvaziar" sub={s.drainingShelves ? `${s.drainingShelves} esvaziando` : 'ou liberar'} icon={ICON.drain} on={() => game.setMode('drain')} active={s.mode === 'drain'} />
        <Btn label="Vender" icon={ICON.trash} on={() => game.setMode('demolish')} active={s.mode === 'demolish'} />
        <Btn label="Frota" sub={`${s.machineCount} máq. · ${s.workers + s.operators} pessoas`} icon={ICON.fork} on={() => { setFleetOpen(o => !o); setOrdersOpen(false); }} active={fleetOpen} />
        <Btn label={s.offersCount + s.contracts.filter(c => c.state === 'offer').length ? `Pedidos (${s.offersCount + s.contracts.filter(c => c.state === 'offer').length})` : 'Pedidos'} sub={s.activeCount ? `${s.activeCount} ativos` : undefined} icon={ICON.orders} on={() => { setOrdersOpen(o => !o); setFleetOpen(false); }} active={ordersOpen} />
        <Btn label={s.nextLevel ? 'Expandir' : 'Nível máximo'} sub={s.nextLevel ? brl(s.nextLevel.cost) : undefined} icon={ICON.expand} on={() => game.expand()} disabled={!canExpand} />
        <Btn label="Câmera" icon={ICON.cam} on={() => game.resetCamera()} />
      </nav>
    </>
  );
}
