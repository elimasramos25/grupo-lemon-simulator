// Constantes de balanceamento e progressão. Tudo que muda a economia fica aqui.
export const STEP = 0.1;            // passo fixo da simulação (s)
export const DAY_LENGTH = 120;      // duração de um dia (s de simulação)
export const SHELF_SLOTS = 6;       // vagas por prateleira (3 níveis x 2 baias)
export const MAX_TRUCK_BOXES = 24;  // capacidade visual da carreta

export interface LevelDef {
  id: number;
  name: string;
  w: number;            // largura (células, eixo X)
  h: number;            // profundidade (células, eixo Z)
  docks: number[];      // coluna central de cada doca (parede norte, z = 0)
  maxWorkers: number;
  rent: number;         // aluguel por dia
  cost: number;         // custo para chegar neste nível
}

export const LEVELS: LevelDef[] = [
  { id: 1, name: 'Galpão Pequeno', w: 18, h: 12, docks: [9], maxWorkers: 4, rent: 45, cost: 0 },
  { id: 2, name: 'Galpão Médio', w: 26, h: 16, docks: [9, 17], maxWorkers: 8, rent: 120, cost: 9000 },
  { id: 3, name: 'Galpão Grande', w: 36, h: 22, docks: [9, 17, 25], maxWorkers: 14, rent: 300, cost: 32000 },
  { id: 4, name: 'Centro de Distribuição', w: 48, h: 28, docks: [9, 17, 25, 33], maxWorkers: 24, rent: 700, cost: 95000 }
];

export const ECON = {
  startMoney: 6000,
  shelfCost: 350,
  shelfRefund: 0.7,
  hireCost: 500,
  salaryDay: 55,
  handlingFee: 45,      // por caixa recebida e guardada
  storageFeeDay: 5,     // por caixa armazenada ao fim do dia
  rejectPenalty: 30,    // por caixa recusada (caminhão foi embora)
  workerSpeed: 3.0      // células por segundo
};

export const WORKER_NAMES = [
  'Carlos', 'Marina', 'João', 'Paula', 'Rafael', 'Bianca', 'Diego', 'Camila',
  'Lucas', 'Fernanda', 'Marcos', 'Aline', 'Bruno', 'Letícia', 'André', 'Juliana',
  'Rodrigo', 'Patrícia', 'Felipe', 'Renata', 'Tiago', 'Vanessa', 'Gustavo', 'Sabrina'
];
