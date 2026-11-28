import { useEffect, useRef, useState } from 'react';
import { Game } from './game';
import { HUD } from './ui/HUD';

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let g: Game | null = null;
    try {
      g = new Game(host.current!);
      if (location.search.includes('debug')) (window as unknown as { __lemon: Game }).__lemon = g;
      setGame(g);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    return () => g?.dispose();
  }, []);

  return (
    <div className="app">
      <div ref={host} className="viewport" />
      {game && <HUD game={game} />}
      {error && <div className="fatal">Não foi possível iniciar o 3D neste dispositivo (WebGL).<br /><small>{error}</small></div>}
    </div>
  );
}
