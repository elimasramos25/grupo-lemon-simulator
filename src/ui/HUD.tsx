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
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  worker: 'M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 20c0-4 3-6 7-6s7 2 7 6',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  cam: 'M3 8h4l2-3h6l2 3h4v11H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'
};

export function HUD({ game }: { game: Game }) {
  const s = useSyncExternalStore(game.subscribe, game.getSnapshot);
  const [panel, setPanel] = useState(false);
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
          <h3>Operação</h3>
          <ul>
            <li><span>Funcionários</span><b>{s.workers}/{s.maxWorkers}</b></li>
            <li><span>Caminhões no pátio</span><b>{s.trucks}</b></li>
            <li><span>Caixas recebidas</span><b>{s.boxesStored}</b></li>
            <li><span>Cargas concluídas</span><b>{s.trucksHandled}</b></li>
            <li><span>Cargas recusadas</span><b>{s.trucksRejected}</b></li>
          </ul>
          <h3>Custos por dia</h3>
          <ul>
            <li><span>Aluguel</span><b>{brl(s.rentDay)}</b></li>
            <li><span>Salários</span><b>{brl(s.workers * s.salaryDay)}</b></li>
          </ul>
          {s.lastReport && (<>
            <h3>Dia {s.lastReport.day}</h3>
            <ul>
              <li><span>Recebimento</span><b className="pos">+{brl(s.lastReport.handling)}</b></li>
              <li><span>Armazenagem</span><b className="pos">+{brl(s.lastReport.storage)}</b></li>
              <li><span>Salários</span><b className="neg">-{brl(s.lastReport.salaries)}</b></li>
              <li><span>Aluguel</span><b className="neg">-{brl(s.lastReport.rent)}</b></li>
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
            <li>B construir · R girar · X vender · Esc cancelar · Espaço pausar</li>
          </ul>
          <button className="wide" onClick={() => { game.resetCamera(); setMenu(false); }}>Recentralizar câmera</button>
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
        <Btn label="Prateleira" sub={brl(s.shelfCost)} icon={ICON.shelf} on={() => game.setMode('build')} active={s.mode === 'build'} />
        {s.mode === 'build' && <Btn label="Girar" sub={s.rot === 0 ? '↔' : '↕'} icon={ICON.rotate} on={() => game.rotate()} />}
        <Btn label="Vender" icon={ICON.trash} on={() => game.setMode('demolish')} active={s.mode === 'demolish'} />
        <Btn label="Contratar" sub={`${brl(s.hireCost)} · ${s.workers}/${s.maxWorkers}`} icon={ICON.worker} on={() => game.hire()} disabled={s.workers >= s.maxWorkers || s.money < s.hireCost} />
        <Btn label={s.nextLevel ? 'Expandir' : 'Nível máximo'} sub={s.nextLevel ? brl(s.nextLevel.cost) : undefined} icon={ICON.expand} on={() => game.expand()} disabled={!canExpand} />
        <Btn label="Câmera" icon={ICON.cam} on={() => game.resetCamera()} />
      </nav>
    </>
  );
}
