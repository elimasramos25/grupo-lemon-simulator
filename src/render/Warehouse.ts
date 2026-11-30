import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BAY_ROW, PAL_ROW, PARK_COLS } from '../sim/config';
import type { LevelDef } from '../sim/config';
import { asphaltTexture, concreteTexture, hazardTexture, signTexture, wallTexture } from './textures';

interface WallInfo { group: THREE.Group; out: THREE.Vector3; point: THREE.Vector3; cur: number }

const WALL_H = 5.6;
let TEX: { concrete: THREE.Texture; asphalt: THREE.Texture; wall: THREE.Texture; hazard: THREE.Texture } | null = null;
const tex = () => (TEX ??= { concrete: concreteTexture(), asphalt: asphaltTexture(), wall: wallTexture(), hazard: hazardTexture() });

/** Galpão (piso, paredes com recorte automático, docas, sinalização) para um nível. */
export class WarehouseView {
  group = new THREE.Group();
  private walls: WallInfo[] = [];
  private owned: { dispose(): void }[] = [];

  constructor(private lvl: LevelDef, private conveyors: number[] = []) { this.build(); }

  private std(opts: THREE.MeshStandardMaterialParameters) {
    const m = new THREE.MeshStandardMaterial(opts); this.owned.push(m); return m;
  }
  private rep(t: THREE.Texture, x: number, y: number) {
    const c = t.clone(); c.repeat.set(x, y); c.needsUpdate = true; this.owned.push(c); return c;
  }
  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.group, shadow = true) {
    this.owned.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true;
    parent.add(m); return m;
  }

  private flatYellow: THREE.BufferGeometry[] = [];
  private flatDark: THREE.BufferGeometry[] = [];
  private flat(kind: 'y' | 'd', cx: number, cz: number, lw: number, ld: number) {
    const g = new THREE.BoxGeometry(lw, kind === 'y' ? 0.012 : 0.01, ld);
    g.translate(cx, kind === 'y' ? 0.008 : 0.006, cz);
    g.deleteAttribute('uv');
    (kind === 'y' ? this.flatYellow : this.flatDark).push(g);
  }
  private outline(x0: number, z0: number, x1: number, z1: number, t = 0.08) {
    this.flat('y', (x0 + x1) / 2, z0, x1 - x0, t); this.flat('y', (x0 + x1) / 2, z1, x1 - x0, t);
    this.flat('y', x0, (z0 + z1) / 2, t, z1 - z0); this.flat('y', x1, (z0 + z1) / 2, t, z1 - z0);
  }
  private label(text: string, cx: number, cz: number, lw: number, ld: number) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(lw, ld), new THREE.MeshBasicMaterial({ map: signTexture(text), transparent: true, opacity: 0.9 }));
    m.rotation.x = -Math.PI / 2; m.position.set(cx, 0.014, cz); this.group.add(m);
    this.owned.push(m.geometry, m.material as THREE.Material);
  }

  private build() {
    const { w, h, docks } = this.lvl;
    const T = tex();
    // piso interno
    const floorMat = this.std({ map: this.rep(T.concrete, w / 4, h / 4), roughness: 0.62, metalness: 0.05 });
    const floor = this.mesh(new THREE.PlaneGeometry(w, h), floorMat, w / 2, 0, h / 2, this.group, false);
    floor.rotation.x = -Math.PI / 2;
    // pátio externo
    const yardMat = this.std({ map: this.rep(T.asphalt, 70, 70), roughness: 0.95 });
    const yard = this.mesh(new THREE.PlaneGeometry(420, 420), yardMat, w / 2, -0.03, h / 2 - 40, this.group, false);
    yard.rotation.x = -Math.PI / 2;
    // calçada em volta (concreto)
    const walk = this.mesh(new THREE.PlaneGeometry(w + 8, h + 8), this.std({ map: this.rep(T.concrete, (w + 8) / 4, (h + 8) / 4), roughness: 0.8 }), w / 2, -0.015, h / 2, this.group, false);
    walk.rotation.x = -Math.PI / 2;

    const wallMat = (len: number) => this.std({ map: this.rep(T.wall, len / 3, 1), roughness: 0.55, metalness: 0.35 });
    const trim = this.std({ color: 0x2f353b, roughness: 0.6, metalness: 0.5 });
    const steel = this.std({ color: 0x59616a, roughness: 0.5, metalness: 0.6 });
    const hazard = this.std({ map: this.rep(T.hazard, 1, 6), roughness: 0.6 });
    const rubber = this.std({ color: 0x15171a, roughness: 0.9 });
    const yellow = this.std({ color: 0xf2b705, roughness: 0.5 });

    const mkWall = (out: THREE.Vector3, point: THREE.Vector3) => {
      const g = new THREE.Group(); this.group.add(g);
      this.walls.push({ group: g, out, point, cur: 1 }); return g;
    };
    const north = mkWall(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, 0));
    const south = mkWall(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, h));
    const west = mkWall(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 0));
    const east = mkWall(new THREE.Vector3(1, 0, 0), new THREE.Vector3(w, 0, 0));

    const seg = (g: THREE.Group, axis: 'x' | 'z', from: number, to: number, fixed: number, y0 = 0, y1 = WALL_H) => {
      const len = to - from; if (len <= 0.01) return;
      const hh = y1 - y0;
      const geo = axis === 'x' ? new THREE.BoxGeometry(len, hh, 0.3) : new THREE.BoxGeometry(0.3, hh, len);
      const m = this.mesh(geo, wallMat(len), axis === 'x' ? from + len / 2 : fixed, y0 + hh / 2, axis === 'x' ? fixed : from + len / 2, g);
      if (y1 === WALL_H) this.mesh(axis === 'x' ? new THREE.BoxGeometry(len, 0.14, 0.44) : new THREE.BoxGeometry(0.44, 0.14, len), trim, m.position.x, WALL_H + 0.07, m.position.z, g);
    };
    // parede norte com portas das docas (largura 3 células: x-1 .. x+2)
    let cursor = 0;
    for (const d of [...docks].sort((a, b) => a - b)) {
      const l = d - 1, r = d + 2;
      seg(north, 'x', cursor, l, -0.15);
      seg(north, 'x', l, r, -0.15, 3.1, WALL_H);   // verga
      cursor = r;
      for (const px of [l + 0.15, r - 0.15]) this.mesh(new THREE.BoxGeometry(0.3, 3.1, 0.34), hazard, px, 1.55, 0.02, north);
      this.mesh(new THREE.BoxGeometry(3.0, 0.45, 0.4), steel, d + 0.5, 3.35, 0.2, north);          // caixa do portão enrolável
      // placa da doca
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.52), new THREE.MeshBasicMaterial({ map: signTexture(`DOCA ${docks.indexOf(d) + 1}`) }));
      sign.position.set(d + 0.5, 3.8, 0.03); north.add(sign); this.owned.push(sign.geometry);
      // batentes de borracha (externos) e plataforma niveladora
      for (const bx of [l + 0.35, r - 0.35]) this.mesh(new THREE.BoxGeometry(0.4, 0.55, 0.35), rubber, bx, 1.1, -0.5, north);
      this.mesh(new THREE.BoxGeometry(2.8, 0.05, 1.3), steel, d + 0.5, 0.025, 0.3, this.group, false);
      // bolardos amarelos
      for (const bx of [l - 0.45, r + 0.45]) {
        this.mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.95, 12), yellow, bx, 0.48, 1.2, this.group);
      }
      // sinalização de piso: área de recebimento e baias de separação
      for (const bx of [d - 3, d - 2, d + 2, d + 3]) {
        this.flat('d', bx + 0.5, PAL_ROW + 0.5, 0.98, 0.98);
        this.outline(bx + 0.03, PAL_ROW + 0.03, bx + 0.97, PAL_ROW + 0.97, 0.05);
      }
      this.label('PALETIZAÇÃO', d - 1.5, PAL_ROW + 1.55, 2.4, 0.5);
      this.label('PALETIZAÇÃO', d + 3.0, PAL_ROW + 1.55, 2.4, 0.5);
      for (let bx = d - 2; bx <= d + 2; bx++) {
        this.flat('d', bx + 0.5, BAY_ROW + 0.5, 0.98, 0.98);
        this.outline(bx + 0.03, BAY_ROW + 0.03, bx + 0.97, BAY_ROW + 0.97, 0.05);
      }
      this.label('SEPARAÇÃO', d + 0.5, BAY_ROW + 1.5, 3.2, 0.62);
      if (this.conveyors.includes(docks.indexOf(d))) {
        const beltMat = this.std({ color: 0x30353b, roughness: 0.7, metalness: 0.3 });
        for (const [x0, x1] of [[d - 3, d - 1], [d + 2, d + 4]] as const) {
          const len = x1 - x0, cx = (x0 + x1) / 2;
          this.mesh(new THREE.BoxGeometry(len, 0.1, 0.78), beltMat, cx, 0.62, 0.5);
          this.mesh(new THREE.BoxGeometry(len, 0.02, 0.1), yellow, cx, 0.68, 0.5, this.group, false);
          for (const rz of [0.08, 0.92]) this.mesh(new THREE.BoxGeometry(len, 0.14, 0.06), steel, cx, 0.7, rz);
          for (const lx of [x0 + 0.15, x1 - 0.15]) for (const lz of [0.15, 0.85]) this.mesh(new THREE.BoxGeometry(0.08, 0.58, 0.08), steel, lx, 0.29, lz);
        }
        this.label('ESTEIRA', d + 0.5, 0.52, 1.5, 0.4);
      }
      // faixas do pátio: baia do caminhão e linha central tracejada
      for (const lx of [d - 1.2, d + 2.2]) this.mesh(new THREE.BoxGeometry(0.14, 0.01, 22), this.std({ color: 0xe9e4c8, roughness: 0.9 }), lx, -0.012, -12, this.group, false);
      for (let i = 0; i < 6; i++) this.mesh(new THREE.BoxGeometry(0.12, 0.01, 1.6), this.std({ color: 0xcfcfcf, roughness: 0.9 }), d + 0.5, -0.012, -26 + i * 3.2, this.group, false);
    }
    seg(north, 'x', cursor, w, -0.15);
    seg(south, 'x', 0, w, h + 0.15);
    seg(west, 'z', 0, h, -0.15);
    seg(east, 'z', 0, h, w + 0.15);
    // colunas de aço a cada 6 células
    const col = (g: THREE.Group, x: number, z: number) => this.mesh(new THREE.BoxGeometry(0.36, WALL_H, 0.36), steel, x, WALL_H / 2, z, g);
    for (let x = 3; x < w; x += 6) {
      if (!docks.some(d => x > d - 2 && x < d + 3)) col(north, x, 0.18);
      col(south, x, h - 0.18);
    }
    for (let z = 3; z < h; z += 6) { col(west, 0.18, z); col(east, w - 0.18, z); }
    for (const [g, x, z] of [[north, 0.18, 0.18], [north, w - 0.18, 0.18], [south, 0.18, h - 0.18], [south, w - 0.18, h - 0.18]] as const) col(g, x, z);
    // viga de piso (rodapé) de proteção contra empilhadeiras
    this.mesh(new THREE.BoxGeometry(0.2, 0.3, h), yellow, 0.1, 0.15, h / 2, west);
    this.mesh(new THREE.BoxGeometry(0.2, 0.3, h), yellow, w - 0.1, 0.15, h / 2, east);
    this.mesh(new THREE.BoxGeometry(w, 0.3, 0.2), yellow, w / 2, 0.15, h - 0.1, south);
    // estacionamento das empilhadeiras
    this.outline(0.95, 1.0, 1 + PARK_COLS + 0.05, 4.0);
    for (let i = 1; i < PARK_COLS; i++) this.flat('y', 1 + i, 2.5, 0.05, 3.0);
    this.label('MÁQUINAS', 1 + PARK_COLS / 2, 4.55, 3.2, 0.6);
    // funde as marcações de piso (1 draw call cada)
    if (this.flatYellow.length) {
      const m = new THREE.Mesh(mergeGeometries(this.flatYellow, false)!, yellow); m.receiveShadow = true; this.group.add(m); this.owned.push(m.geometry);
      this.flatYellow.forEach(g => g.dispose());
    }
    if (this.flatDark.length) {
      const m = new THREE.Mesh(mergeGeometries(this.flatDark, false)!, this.std({ color: 0x3a3f45, roughness: 0.95 })); m.receiveShadow = true; this.group.add(m); this.owned.push(m.geometry);
      this.flatDark.forEach(g => g.dispose());
    }
    this.flatYellow = []; this.flatDark = [];
  }

  /** Abaixa as paredes que ficam entre a câmera e o interior. */
  updateWalls(camera: THREE.Camera, dt: number) {
    const k = 1 - Math.exp(-9 * dt);
    const v = new THREE.Vector3();
    for (const w of this.walls) {
      const out = v.copy(camera.position).sub(w.point).dot(w.out);
      const target = out > -2 ? 0.06 : 1;
      w.cur += (target - w.cur) * k;
      w.group.scale.y = Math.max(0.02, w.cur);
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const o of this.owned) o.dispose();
    this.owned = [];
  }
}
