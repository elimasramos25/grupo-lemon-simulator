import type { Grid } from './grid';
import type { MachineKind } from './config';

export interface Cell { x: number; z: number }
export type Rot = 0 | 1;

/** Unidade guardada: uma caixa avulsa ou um palete (cheio = 8 caixas; parcial após separação). */
export interface Unit { kind: number; qty: number; pallet: boolean; storedDay: number }

export interface Shelf {
  id: number; x: number; z: number; rot: Rot;
  draining: boolean;   // esvaziando: não recebe mercadoria até o jogador liberar
  cold: boolean;       // prateleira refrigerada (produtos congelados)
  slots: (Unit | null)[];
  reserved: boolean[];
}

/** Baia de separação: chão onde a empilhadeira deixa o palete para os funcionários pegarem caixas. */
export interface Bay {
  id: number; x: number; z: number; dock: number;
  type: 'sep' | 'pal';  // separação (pedidos) ou paletização (recebimento de caixas)
  incoming: number;    // caixas a caminho (paletização)
  rkind: number | null; // produto reservado para as caixas a caminho
  unit: { kind: number; qty: number } | null;
  lock: boolean;       // palete a caminho (ou retorno em andamento)
  picks: number;       // funcionários com retirada reservada
  idle: number;        // tempo sem demanda (para devolver o palete ao estoque)
}

export type TruckState = 'arriving' | 'docked' | 'leaving';
export interface Truck {
  id: number; dock: number; state: TruckState;
  dir: 'in' | 'out';
  pallets: boolean;         // carga paletizada (exige empilhadeira)
  orderId: number | null;   // caminhão de expedição
  loaded: number;           // caixas já carregadas (expedição)
  z: number; speed: number;
  cargo: number[];          // tipos restantes (pop = mais próximo da porta)
  total: number;
  assigned: number;         // itens já reservados por funcionários/empilhadeiras
  doorTimer: number; waited: number; patience: number;
}

export type WorkerState =
  | 'idle'
  | 'toPickup' | 'pickup' | 'toShelf' | 'store'      // recebimento
  | 'toSrc' | 'pickSrc' | 'toDock' | 'loadOut'       // separação, carregamento e remanejamento
  | 'toRest';                                          // vai para a área de espera
export interface WorkerTask {
  type: 'in' | 'out' | 'rel';        // recebimento / expedição / remanejar de prateleira em esvaziamento
  truckId: number;
  shelfId: number; slot: number;     // vaga de destino (in) ou de origem (out, quando bayId == null)
  bayId: number | null;              // origem em baia (out)
  orderId: number | null;
  pickup: Cell;                      // célula de porta onde o caminhão é atendido
  dstBayId: number | null;           // destino em baia de paletização (in/rel)
  dstShelfId: number | null; dstSlot: number;   // destino em prateleira (rel)
}
export interface Worker {
  id: number; name: string;
  rest: Cell | null;
  role: 'aux' | 'operator';
  driving: boolean;
  drivingKind: MachineKind | null;
  x: number; z: number; heading: number;
  state: WorkerState;
  path: Cell[]; pi: number;
  carrying: number | null;
  task: WorkerTask | null;
  timer: number; cooldown: number;
  moving: boolean;
  vest: number; skin: number;
}

export type ForkState = 'idle' | 'toSrc' | 'raiseSrc' | 'toDst' | 'raiseDst' | 'lower' | 'toPark';
export interface ForkTask {
  type: 'in' | 'repl' | 'ret' | 'mov';  // recebimento / abastecer baia / baia→prateleira / prateleira→prateleira
  truckId: number | null;
  shelfId: number; slot: number;
  bayId: number | null;
  kind: number; qty: number;
  pickup: Cell | null;               // porta (in)
  dstShelfId: number | null; dstSlot: number;   // destino em prateleira (mov)
}
export interface Forklift {
  id: number;
  kind: MachineKind;
  battery: number;                   // % (empilhadeira elétrica)
  repair: number;                    // s restantes de conserto (0 = operando)
  x: number; z: number; heading: number;
  state: ForkState;
  path: Cell[]; pi: number;
  load: { kind: number; qty: number } | null;
  forkH: number; forkTarget: number;
  timer: number; wait: number;
  operatorId: number | null;
  task: ForkTask | null;
  parkIdx: number;
  moving: boolean;
  dist: number;                      // células percorridas no dia (combustível)
}

export type OrderState = 'offer' | 'active' | 'done' | 'late' | 'failed' | 'expired';
export interface Order {
  id: number; client: string; kind: number; qty: number;
  state: OrderState;
  reward: number;
  timeLimit: number;                 // tempo concedido após aceitar (s)
  offerExpires: number;
  deadline: number; late: boolean;
  picked: number; pending: number; loaded: number;
  truckId: number | null;
  contractId: number | null;
}

export interface DayAccum {
  handling: number; storage: number; outbound: number;
  salaries: number; rent: number; maintenance: number; fuel: number; penalties: number; energy: number;
  boxesIn: number; boxesOut: number; trucks: number; orders: number;
}
export interface DayReport extends DayAccum { day: number; net: number }

export interface BeltItem { id: number; dock: number; kind: number; bayId: number; t: number; dur: number }
export interface Contract {
  id: number; client: string; kind: number; qty: number; everyDays: number; cycles: number;
  state: 'offer' | 'active' | 'ended' | 'expired'; nextDay: number; fails: number; offerExpires: number; perBoxPrice: number;
}
export interface Rules { autoAccept: boolean; minPerBox: number; maxActive: number }

export interface SimEvent { kind: 'info' | 'good' | 'bad'; text: string }

export interface SimState {
  time: number; day: number; dayTime: number;
  money: number; reputation: number;
  level: number;
  grid: Grid;
  shelves: Shelf[]; trucks: Truck[]; workers: Worker[];
  forklifts: Forklift[]; bays: Bay[]; orders: Order[]; forkQueue: ForkTask[];
  conveyors: number[]; belt: BeltItem[]; contracts: Contract[]; rules: Rules; night: boolean;
  returns: { kind: number; qty: number }[];
  nextTruckIn: number; nextOrderIn: number;
  shelvesVersion: number;   // muda quando prateleiras/estoque mudam
  levelVersion: number;     // muda quando o galpão expande
  stats: {
    boxesStored: number; palletsStored: number; trucksHandled: number; trucksRejected: number;
    ordersDone: number; ordersLate: number; ordersFailed: number;
    breakdowns: number; avarias: number; returnsHandled: number;
  };
  acc: DayAccum;
  lastReport: DayReport | null;
}
