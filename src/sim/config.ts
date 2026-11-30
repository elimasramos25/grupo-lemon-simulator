// Constantes de balanceamento e progressão. Tudo que muda a economia fica aqui.
export const STEP = 0.1;            // passo fixo da simulação (s)
export const DAY_LENGTH = 120;      // duração de um dia (s de simulação)
export const SHELF_SLOTS = 8;       // vagas por prateleira (4 níveis x 2 baias)
export const MAX_TRUCK_BOXES = 24;  // capacidade visual da carreta (caixas)
export const MAX_TRUCK_PALLETS = 10;
export const PALLET_QTY = 8;        // caixas por palete cheio
export const SHELF_LEVEL_Y = [0.3, 1.5, 2.7, 3.9];   // altura das longarinas (nível 3 = só empilhadeira retrátil)
export const HAND_MAX_LEVEL = 1;    // funcionário a pé alcança níveis 0 e 1; nível 2 só com empilhadeira
export const BAY_ROW = 3;           // fileira (z) das baias de separação
export const PAL_ROW = 1;           // fileira (z) das baias de paletização (recebimento de caixas)
export const PARK_COLS = 5;         // vagas de estacionamento por fileira

export interface Product { name: string; minLevel: number; heavy: boolean; cold: boolean }
export const PRODUCTS: Product[] = [
  { name: 'Alimentos', minLevel: 1, heavy: false, cold: false },
  { name: 'Bebidas', minLevel: 1, heavy: false, cold: false },
  { name: 'Utilidades', minLevel: 1, heavy: false, cold: false },
  { name: 'Eletrodomésticos', minLevel: 2, heavy: true, cold: false },   // pesados: só chegam em paletes
  { name: 'Vestuário', minLevel: 2, heavy: false, cold: false },
  { name: 'Congelados', minLevel: 3, heavy: false, cold: true }          // exigem prateleira refrigerada
];
export const KINDS = PRODUCTS.map(p => p.name);

export type MachineKind = 'fork' | 'reach' | 'elec' | 'jack' | 'agv';
export interface MachineDef {
  name: string; cost: number; maint: number; cap: number; speed: number;
  driver: 'operator' | 'aux' | 'none'; fuel: boolean; battery: boolean; truck: boolean;
}
/** cap = maior nível de prateleira alcançado; truck = consegue descarregar caminhão (doca alta). */
export const MACHINES: Record<MachineKind, MachineDef> = {
  jack:  { name: 'Paleteira elétrica', cost: 1200, maint: 15, cap: 0, speed: 2.0, driver: 'aux', fuel: false, battery: false, truck: false },
  fork:  { name: 'Empilhadeira', cost: 6000, maint: 40, cap: 2, speed: 2.3, driver: 'operator', fuel: true, battery: false, truck: true },
  elec:  { name: 'Empilhadeira elétrica', cost: 9000, maint: 25, cap: 2, speed: 2.4, driver: 'operator', fuel: false, battery: true, truck: true },
  reach: { name: 'Empilhadeira retrátil', cost: 11000, maint: 60, cap: 3, speed: 2.8, driver: 'operator', fuel: true, battery: false, truck: true },
  agv:   { name: 'Robô autônomo (AGV)', cost: 9500, maint: 30, cap: 0, speed: 2.2, driver: 'none', fuel: false, battery: false, truck: false }
};
export const CLIENTS = ['Mercado Sol', 'Distribuidora Norte', 'Farmácia Vida', 'Loja Central', 'Atacado Real', 'Casa & Cia', 'Rede Bom Preço'];

export interface LevelDef {
  id: number;
  name: string;
  w: number;            // largura (células, eixo X)
  h: number;            // profundidade (células, eixo Z)
  docks: number[];      // coluna central de cada doca (parede norte, z = 0)
  maxWorkers: number;
  maxForklifts: number; // limite de máquinas com operador (e de operadores); máquinas totais = 2x
  rent: number;         // aluguel por dia
  cost: number;         // custo para chegar neste nível
}

export const LEVELS: LevelDef[] = [
  { id: 1, name: 'Galpão Pequeno', w: 18, h: 12, docks: [9], maxWorkers: 4, maxForklifts: 1, rent: 45, cost: 0 },
  { id: 2, name: 'Galpão Médio', w: 26, h: 16, docks: [9, 17], maxWorkers: 8, maxForklifts: 2, rent: 120, cost: 9000 },
  { id: 3, name: 'Galpão Grande', w: 36, h: 22, docks: [9, 17, 25], maxWorkers: 14, maxForklifts: 4, rent: 300, cost: 32000 },
  { id: 4, name: 'Centro de Distribuição', w: 48, h: 28, docks: [9, 17, 25, 33], maxWorkers: 24, maxForklifts: 6, rent: 700, cost: 95000 },
  { id: 5, name: 'Terminal Logístico', w: 60, h: 34, docks: [9, 17, 25, 33, 41], maxWorkers: 32, maxForklifts: 8, rent: 1500, cost: 220000 }
];

export const ECON = {
  startMoney: 6000,
  shelfCost: 350,
  shelfRefund: 0.7,
  hireCost: 500,
  salaryDay: 55,
  handlingFee: 45,      // por caixa recebida e guardada
  storageFeeDay: 5,     // por caixa armazenada ao fim do dia
  palletFee: 280,       // por palete recebido e guardado
  palletStorageDay: 28, // por palete cheio por dia (proporcional à quantidade)
  outFeeBox: 90,        // por caixa expedida no prazo
  lateFactor: 0.4,      // pagamento de pedido entregue com atraso (fração)
  failPenaltyFactor: 0.5, // multa de pedido não entregue (fração do valor)
  orderGrace: 60,       // tolerância após o prazo (s) antes de o pedido falhar
  rejectPenalty: 30,    // por caixa recusada (caminhão foi embora)
  palletRejectPenalty: 200,
  forkliftCost: 6000,
  forkliftMaintDay: 40,
  coldShelfCost: 1800,
  coldShelfEnergyDay: 25,
  moveShelfFee: 40,
  conveyorCost: 4500,
  conveyorMaintDay: 20,
  beltInterval: 1.1,
  nightSalaryFactor: 0.5,
  nightTrafficFactor: 0.7,
  contractPremium: 1.18,
  contractFailPenalty: 0.8,
  returnChance: 0.12,
  avariaChance: 0.3,
  avariaCost: 80,
  breakdownBase: 0.04,
  fuelPerCell: 0.15,
  operatorHire: 800,
  operatorSalaryDay: 90,
  workerSpeed: 3.0,     // células por segundo
  forkSpeed: 2.3,
  forkLiftSpeed: 2.2    // m/s de subida dos garfos
};

export const WORKER_NAMES = [
  'Carlos', 'Marina', 'João', 'Paula', 'Rafael', 'Bianca', 'Diego', 'Camila',
  'Lucas', 'Fernanda', 'Marcos', 'Aline', 'Bruno', 'Letícia', 'André', 'Juliana',
  'Rodrigo', 'Patrícia', 'Felipe', 'Renata', 'Tiago', 'Vanessa', 'Gustavo', 'Sabrina'
];
