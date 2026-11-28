import type { Grid } from './grid';

export interface Cell { x: number; z: number }
export type Rot = 0 | 1;

export interface StoredBox { kind: number; storedDay: number; dwell: number }

export interface Shelf {
  id: number; x: number; z: number; rot: Rot;
  slots: (StoredBox | null)[];
  reserved: boolean[];
}

export type TruckState = 'arriving' | 'docked' | 'leaving';
export interface Truck {
  id: number; dock: number; state: TruckState;
  z: number; speed: number;
  cargo: number[];          // tipos das caixas ainda no caminhão (pop = caixa mais próxima da porta)
  total: number;
  assigned: number;         // caixas já reservadas por funcionários
  doorTimer: number; waited: number; patience: number;
}

export type WorkerState = 'idle' | 'toPickup' | 'pickup' | 'toShelf' | 'store';
export interface WorkerTask { truckId: number; shelfId: number; slot: number; pickup: Cell }
export interface Worker {
  id: number; name: string;
  x: number; z: number; heading: number;
  state: WorkerState;
  path: Cell[]; pi: number;
  carrying: number | null;
  task: WorkerTask | null;
  timer: number; cooldown: number;
  moving: boolean;
  vest: number; skin: number;
}

export interface DayAccum {
  handling: number; storage: number; salaries: number; rent: number; penalties: number;
  boxesIn: number; boxesOut: number; trucks: number;
}
export interface DayReport extends DayAccum { day: number; net: number }

export interface SimEvent { kind: 'info' | 'good' | 'bad'; text: string }

export interface SimState {
  time: number; day: number; dayTime: number;
  money: number; reputation: number;
  level: number;
  grid: Grid;
  shelves: Shelf[]; trucks: Truck[]; workers: Worker[];
  nextTruckIn: number;
  shelvesVersion: number;   // muda quando prateleiras/caixas guardadas mudam
  levelVersion: number;     // muda quando o galpão expande
  stats: { boxesStored: number; trucksHandled: number; trucksRejected: number };
  acc: DayAccum;
  lastReport: DayReport | null;
}
