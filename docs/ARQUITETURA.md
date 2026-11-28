# Arquitetura – grupo:lemon simulator

## Princípio
**Simulação separada do visual.** `src/sim` é TypeScript puro (sem gráficos), testado automaticamente. `src/render` apenas desenha o estado. Assim as mecânicas são idênticas na web, no Android e no Windows.

```
src/
  sim/      config.ts (balanceamento e níveis) · grid.ts (grade + pathfinding) · Sim.ts (regras) · testes
  render/   GameRenderer (cena, luzes, câmera, entrada) · Warehouse (galpão) · models (prateleira, caixa, funcionário, caminhão) · textures (procedurais)
  ui/       HUD.tsx · styles.css (PC e celular)
  game.ts   cola simulação + render + interface (modos, construção, velocidade, qualidade)
electron/   casca Windows       capacitor.config.ts   casca Android
.github/workflows/   ci · release · pages
```

## Mecânicas da Etapa 1
- **Galpão em grade** (18×12 → 48×28) com docas na parede norte.
- **Ciclo**: caminhão chega → funcionário pega a caixa na doca → caminha (A*, 8 direções) → guarda na vaga reservada da prateleira → caminhão sai.
- **Prateleiras**: 2×1 células, 6 vagas, rotação, validação (sem sobrepor, área da doca livre, nunca isolar docas/funcionários/prateleiras), venda com 70% de reembolso.
- **Funcionários**: contratação com limite por galpão, salário diário, animações (andar, carregar, abaixar).
- **Economia**: receita por caixa recebida (R$ 45) e por caixa armazenada por dia (R$ 5); custos de salário e aluguel; multa se o caminhão desiste (armazenagem cheia); reputação altera a frequência de cargas.
- **Retirada automática** pelo cliente depois de 2 a 5 dias (provisória; será substituída por pedidos e expedição na Etapa 2).
- **Progressão**: Galpão Pequeno → Médio (2 docas) → Grande (3) → Centro de Distribuição (4 docas).

## Desempenho (celulares intermediários)
- Prateleiras e caixas em `InstancedMesh` (1 chamada de desenho para todas), carga do caminhão também instanciada.
- Texturas procedurais pequenas, sem arquivos de imagem.
- Qualidade Alto/Médio/Baixo (sombras, resolução). Modo **Auto** reduz sozinho se o FPS cair abaixo de 38.
- Paredes que ficam entre a câmera e o interior são rebaixadas automaticamente.

## Controles
| Ação | Mouse/Teclado | Toque |
|---|---|---|
| Mover câmera | arrastar · WASD/setas | arrastar com 1 dedo |
| Girar | botão direito · Q/E | dois dedos |
| Zoom | roda · +/− | pinça |
| Construir | B, mover mouse e clicar · R gira | tocar no chão e tocar de novo (ou Confirmar) |
| Vender | X e clicar | idem |
| Pausa/velocidade | Espaço · 1/2/3 | botões no topo |
