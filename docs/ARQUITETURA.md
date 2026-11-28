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
- **Caixa avulsa**: guardada por auxiliar, **só nos níveis 0 e 1** (alcance manual).
- **Palete** (8 caixas): só por **empilhadeira**, em qualquer nível (prefere o nível alto, liberando o chão para caixas).

### Empilhadeiras (nada decorativo)
- Precisam de **operador habilitado** (contratado à parte). Sem operador ou sem empilhadeira, a tarefa **espera na fila** (o painel mostra o tamanho da fila) e o caminhão pode desistir.
- Circulam pelo galpão com A*, **levantam os garfos** até a altura da vaga, pegam o palete, transportam, posicionam e voltam ao estacionamento (liberando o operador).
- Tarefas: **receber paletes** do caminhão, **abastecer a baia de separação** com um palete do estoque e **devolver a sobra** à prateleira.
- Custos: compra (R$ 6.000), manutenção diária, combustível por distância percorrida e salário do operador.

### Pedidos e contratos
- Clientes ofertam pedidos **a partir do que existe em estoque**. Você aceita ou recusa no painel **Pedidos**.
- Ao aceitar, o estoque é reservado, um **caminhão de expedição** vai para uma doca livre (expedição tem prioridade sobre recebimento) e os funcionários **separam** (do chão da baia ou da prateleira) e **carregam**.
- Pagamento: no prazo = valor cheio; atrasado = 40% e reputação cai; não entregue (prazo + 60 s) = multa de 50% e reputação cai muito.

### Baias de separação
Cinco baias por doca, marcadas no piso. A empilhadeira deixa o palete; os funcionários retiram caixa a caixa. Palete parcial sem demanda por 20 s volta ao estoque.

## Economia (resumo – ver `src/sim/config.ts`)
Receita: R$ 45/caixa recebida, R$ 280/palete recebido, R$ 5/caixa/dia de armazenagem (palete: R$ 28/dia), R$ 90/caixa expedida.
Custos: aluguel do galpão, auxiliares R$ 55/dia, operadores R$ 90/dia, manutenção R$ 40/dia por empilhadeira, combustível, multas.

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
| Pausa/velocidade | Espaço · 1/2/3 | botões no topo |

## Ambiente principal de testes
A **versão web** (GitHub Pages) é o ambiente principal. APK e EXE só precisam ser gerados em marcos (Release), não a cada atualização.
