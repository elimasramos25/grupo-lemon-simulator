import type { Cell } from './types';

const SQRT2 = Math.SQRT2;
const DIRS8: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2]
];

export class Grid {
  blocked: Uint8Array;
  constructor(public w: number, public h: number) { this.blocked = new Uint8Array(w * h); }
  idx(x: number, z: number) { return z * this.w + x; }
  inside(x: number, z: number) { return x >= 0 && z >= 0 && x < this.w && z < this.h; }
  isFree(x: number, z: number) { return this.inside(x, z) && this.blocked[this.idx(x, z)] === 0; }
  setBlocked(x: number, z: number, v: boolean) { this.blocked[this.idx(x, z)] = v ? 1 : 0; }
  /** Novo grid maior/menor preservando as coordenadas (expansão para leste e sul). */
  resized(w: number, h: number): Grid {
    const g = new Grid(w, h);
    for (let z = 0; z < Math.min(h, this.h); z++)
      for (let x = 0; x < Math.min(w, this.w); x++) g.blocked[g.idx(x, z)] = this.blocked[this.idx(x, z)];
    return g;
  }
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    let i = this.k.length;
    this.k.push(key); this.v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= this.k[i]) break;
      [this.k[p], this.k[i]] = [this.k[i], this.k[p]];
      [this.v[p], this.v[i]] = [this.v[i], this.v[p]];
      i = p;
    }
  }
  pop(): number {
    const top = this.v[0];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.k.length && this.k[l] < this.k[m]) m = l;
        if (r < this.k.length && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        [this.k[m], this.k[i]] = [this.k[i], this.k[m]];
        [this.v[m], this.v[i]] = [this.v[i], this.v[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Menor caminho (8 direções, sem cortar quinas) do início até a meta mais próxima. */
export function findPath(grid: Grid, start: Cell, goals: Cell[], avoid?: Set<number>): Cell[] | null {
  if (!grid.isFree(start.x, start.z) || goals.length === 0) return null;
  const goalSet = new Set<number>();
  for (const g of goals) if (grid.isFree(g.x, g.z)) goalSet.add(grid.idx(g.x, g.z));
  if (goalSet.size === 0) return null;
  const n = grid.w * grid.h;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const s = grid.idx(start.x, start.z);
  dist[s] = 0;
  const heap = new MinHeap();
  heap.push(0, s);
  let found = -1;
  while (heap.size) {
    const cur = heap.pop();
    if (goalSet.has(cur)) { found = cur; break; }
    const cx = cur % grid.w, cz = (cur / grid.w) | 0;
    const d0 = dist[cur];
    for (const [dx, dz, c] of DIRS8) {
      const nx = cx + dx, nz = cz + dz;
      if (!grid.isFree(nx, nz)) continue;
      if (dx !== 0 && dz !== 0 && (!grid.isFree(cx + dx, cz) || !grid.isFree(cx, cz + dz))) continue;
      const ni = grid.idx(nx, nz);
      if (avoid && avoid.has(ni) && !goalSet.has(ni)) continue;
      const nd = d0 + c;
      if (nd < dist[ni]) { dist[ni] = nd; prev[ni] = cur; heap.push(nd, ni); }
    }
  }
  if (found < 0) return null;
  const out: Cell[] = [];
  for (let c = found; c !== -1; c = prev[c]) out.push({ x: c % grid.w, z: (c / grid.w) | 0 });
  return out.reverse();
}

/** Células alcançáveis (4 direções) a partir de pontos iniciais; `extra` são células bloqueadas hipoteticamente. */
export function reachable(grid: Grid, starts: Cell[], extra?: Set<number>): Uint8Array {
  const vis = new Uint8Array(grid.w * grid.h);
  const stack: number[] = [];
  const ok = (x: number, z: number) => grid.isFree(x, z) && !(extra && extra.has(grid.idx(x, z)));
  for (const s of starts) if (ok(s.x, s.z)) { const i = grid.idx(s.x, s.z); if (!vis[i]) { vis[i] = 1; stack.push(i); } }
  while (stack.length) {
    const cur = stack.pop()!;
    const cx = cur % grid.w, cz = (cur / grid.w) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz;
      if (!ok(nx, nz)) continue;
      const ni = grid.idx(nx, nz);
      if (!vis[ni]) { vis[ni] = 1; stack.push(ni); }
    }
  }
  return vis;
}
