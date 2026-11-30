# Arquitetura – grupo:lemon simulator

## Princípio
**Simulação separada do visual.** `src/sim` é TypeScript puro (sem gráficos), testado automaticamente. `src/render` apenas desenha o estado. As mecânicas são idênticas na web, no Android e no Windows.

```
src/
  sim/      config.ts (balanceamento, níveis, preços) · grid.ts (grade + pathfinding) · Sim.ts (regras) · sim.test.ts
  render/   GameRenderer (cena, luzes, câmera, entrada) · Warehouse (galpão e sinalização) · models (prateleira, caixa, palete, funcionário, empilhadeira, caminhão) · textures
  ui/       HUD.tsx · styles.css (PC e celular)
  game.ts   cola simulação + render + interface
electron/   casca Windows       capacitor.config.ts   casca Android
.github/workflows/   ci · release · pages
```

## Etapa 1 – Depósito (validada)
Galpão em grade, prateleiras (construir, girar, vender), caminhões de recebimento, funcionários com animações, economia diária, câmera livre e progressão Galpão Pequeno → Médio → Grande → Centro de Distribuição.

## Etapa 2 – Operação logística
### Ciclo completo
`caminhão de entrada → recebimento → armazenagem → pedido do cliente → separação → carregamento → caminhão de saída → pagamento`

### Unidades de estoque
- **Caixa avulsa**: guardada por auxiliar e empilhadeira, **só nos níveis 0 e 1** (alcance manual e empilhadeira).
- **Palete** (8 caixas): só por **empilhadeira**, em qualquer nível (prefere o nível alto, liberando o chão para caixas).

### Empilhadeiras (nada decorativo)
- Precisam de **operador habilitado** (contratado à parte). Sem operador ou sem empilhadeira, a tarefa **espera na fila** (o painel mostra o tamanho da fila) e o caminhão pode desistir.
- Circulam pelo galpão com A*, **levantam os garfos** até a altura da vaga, pegam o palete, transportam, posicionam e voltam ao estacionamento (liberando o operador).
- Tarefas: **receber paletes** do caminhão, **abastecer a baia de separação** com um palete do estoque e **devolver a sobra** à prateleira.
- Custos: compra (R$ 6.000), manutenção diária, combustível por distância percorrida e salário do operador.

### Pedidos e contratos
- Clientes ofertam pedidos **a partir do que existe em estoque**. Você aceita ou recusa no painel **Pedidos**.
- Ao aceitar, o estoque é reservado, um **caminhão de expedição** vai para uma doca livre (expedição tem prioridade sobre recebimento) e os funcionários **separam** (do chão da baia ou da prateleira) e **carregam**.
- Pagamento: no prazo = valor cheio; atrasado = 20% e reputação cai; não entregue (prazo + 60 s) = multa de 40% e reputação cai muito.

### Paletização (empilhadeira também para caixas pequenas)
Com pelo menos 1 empilhadeira e 1 operador, as caixas soltas que chegam de caminhão **não vão mais a pé até a prateleira**: os auxiliares as colocam em **baias de paletização** no chão (4 por doca, ao lado da porta), montando paletes do mesmo produto. Palete cheio (8 caixas) ou parado por 6 s é levado pela empilhadeira para uma vaga de prateleira. Sem empilhadeira/operador, vale o fluxo manual da Etapa 1.

### Esvaziar prateleira
Botão **Esvaziar** (tecla V): a prateleira marcada **não recebe mais mercadoria até você liberar** (tocar de novo). As caixas são levadas para outras vagas (auxiliares, via baia de paletização se houver empilhadeira) e os paletes pela empilhadeira. Pedidos de clientes também retiram primeiro das prateleiras em esvaziamento. Quando ficar vazia, o jogo avisa e você pode vender. Se não houver espaço em outras prateleiras, o jogo avisa e nada se perde.

### Trânsito
- Portas com **faixas separadas**: auxiliares usam as laterais (d±1), a empilhadeira o centro (d).
- Auxiliares sem tarefa vão para uma **área de espera** fora das faixas de circulação.
- A empilhadeira **evita** auxiliares parados ao planejar a rota; se alguém ficar no caminho, ela espera, o auxiliar dá passagem e a rota é recalculada.

### Baias de separação
Cinco baias por doca, marcadas no piso. A empilhadeira deixa o palete; os funcionários retiram caixa a caixa. Palete parcial sem demanda por 6 s volta ao estoque.

## Economia (resumo – ver `src/sim/config.ts`)
Receita: R$ 45/caixa recebida, R$ 280/palete recebido, R$ 12/caixa/dia de armazenagem (palete: R$ 28/dia), R$ 90/caixa expedida.
Custos: aluguel do galpão, auxiliares R$ 30/dia, operadores R$ 60/dia, manutenção R$ 8/dia por empilhadeira, combustível, multas.

## Desempenho (celulares intermediários)
Prateleiras, caixas e paletes em `InstancedMesh`; marcações de piso fundidas em 1 malha; carga dos caminhões instanciada; texturas procedurais; qualidade Alto/Médio/Baixo e modo Auto.

## Controles
| Ação | Mouse/Teclado | Toque |
|---|---|---|
| Mover câmera | arrastar · WASD/setas | 1 dedo |
| Girar | botão direito · Q/E | 2 dedos |
| Zoom | roda · +/− | pinça |
| Construir | B, mover e clicar · R gira | tocar no chão e tocar de novo (ou Confirmar) |
| Vender | X e clicar | idem |
| Pausa/velocidade | Espaço · 1/2/3/16 | botões no topo |

## Ambiente principal de testes
A **versão web** (GitHub Pages) é o ambiente principal. APK e EXE só precisam ser gerados em marcos (Release), não a cada atualização.

## Etapa 3 – Expansão
- **Mover/Girar prateleira** (botão ou tecla M): pega uma prateleira **vazia** (use *Esvaziar* antes), gira com R e coloca em outro lugar por R$ 40, sem precisar vender.
- **4 níveis por prateleira** (8 vagas): níveis 0–1 a pé e empilhadeira , nível 2 e 3 com empilhadeira, **nível 3 e 4 só com empilhadeira e empilhadeira retrátil**.
- **Máquinas** (`MACHINES` em `config.ts`): paleteira elétrica (usa um auxiliar, só nível do chão, e descarrega caminhão), empilhadeira, empilhadeira elétrica (bateria, recarrega no estacionamento), retrátil (nível 4, mais rápida) e **robô autônomo AGV** (sem operador, só nível do chão). Limite por galpão: máquinas com operador = `maxForklifts`; total = 6x.
- **Esteira de recebimento** (uma por doca): descarrega as caixas do caminhão sozinha até as baias de paletização.
- **6 produtos**: *Eletrodomésticos* (pesados, só chegam em paletes), *Vestuário* e *Congelados* (exigem **prateleira refrigerada**, com custo de energia diário).
- **Regras automáticas**: aceitar pedidos por valor mínimo por caixa e máximo de pedidos ativos.
- **Contratos recorrentes** (a partir do Galpão Médio): pedidos fixos a cada 2–3 dias com preço 25% maior; falhar 4 vezes cancela o contrato; cumprir todos dá bônus.
- **Imprevistos**: quebra de máquina (conserto + parada), avaria de caixas e devoluções de clientes (caminhão de devolução).
- **Turno da noite**: mais cargas e pedidos, salários +30%, ambiente escurece.
- **Quinto nível: Terminal Logístico** (90×49, 12 docas).
- Atalhos novos: M mover/girar, V esvaziar, C alterna prateleira refrigerada (no modo construir).
