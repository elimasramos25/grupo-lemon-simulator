import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAX_TRUCK_BOXES, MAX_TRUCK_PALLETS, SHELF_LEVEL_Y as LEVEL_Y } from '../sim/config';
import { logoTexture } from './textures';

// ---------- utilidades ----------
function cbox(w: number, h: number, d: number, x: number, y: number, z: number, color: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
const merge = (parts: THREE.BufferGeometry[]) => {
  const m = mergeGeometries(parts, false)!;
  parts.forEach(p => p.dispose());
  return m;
};

export const BOX_SIZE = new THREE.Vector3(0.66, 0.52, 0.66);
export const BOX_TINTS = [
  new THREE.Color(1, 1, 1), new THREE.Color(0.82, 0.88, 0.97), new THREE.Color(0.97, 0.9, 0.76),
  new THREE.Color(0.72, 0.72, 0.8), new THREE.Color(0.96, 0.78, 0.86), new THREE.Color(0.68, 0.88, 1.0)
];

/** Caixa de papelão com fita e etiqueta (geometria unitária; escala aplicada por instância). */
export function buildBoxGeometry() {
  return merge([
    cbox(1, 1, 1, 0, 0, 0, 0xc99a62),
    cbox(0.16, 1.02, 1.02, 0, 0, 0, 0xe3cfa3),     // fita
    cbox(0.46, 0.34, 0.02, -0.18, 0.02, 0.505, 0xf4f4f0), // etiqueta
    cbox(0.3, 0.05, 0.022, -0.18, 0.06, 0.505, 0x2c3138)
  ]);
}

// ---------- Prateleira porta-paletes ----------
export const SHELF_LEVEL_Y = LEVEL_Y;
export const SHELF_BOX_Y = SHELF_LEVEL_Y.map(y => y + 0.09 + BOX_SIZE.y / 2);
export function buildShelfGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const blue = 0x1f56a8, orange = 0xe8731a, deck = 0x8b9198;
  for (const sx of [-0.96, 0, 0.96]) for (const sz of [-0.44, 0.44]) parts.push(cbox(0.09, 5.1, 0.09, sx, 2.55, sz, blue));
  parts.push(cbox(2.0, 0.04, 0.9, 0, 0.02, 0, 0x30353b)); // base escura
  for (const y of SHELF_LEVEL_Y) {
    for (const sz of [-0.45, 0.45]) parts.push(cbox(1.98, 0.12, 0.06, 0, y, sz, orange));
    parts.push(cbox(1.96, 0.03, 0.86, 0, y + 0.075, 0, deck));
  }
  // contraventamento diagonal lateral (visual)
  parts.push(cbox(0.04, 4.8, 0.04, -0.96, 2.5, -0.44, 0x14407f));
  return merge(parts);
}

// ---------- Funcionário ----------
const VESTS = [0xf26a1b, 0xd9e021];
const SKINS = [0xf0c8a0, 0xc68e63, 0x8a5a3c];
const bodyCache = new Map<string, THREE.BufferGeometry>();
function bodyGeometry(vest: number, skin: number) {
  const key = `${vest}-${skin}`;
  let g = bodyCache.get(key);
  if (!g) {
    g = merge([
      cbox(0.44, 0.52, 0.26, 0, 0.96, 0, 0x2f3a46),            // camisa
      cbox(0.46, 0.46, 0.28, 0, 0.99, 0, VESTS[vest]),           // colete
      cbox(0.47, 0.06, 0.29, 0, 0.93, 0, 0xdfe3e6),              // faixa refletiva
      cbox(0.47, 0.06, 0.29, 0, 1.08, 0, 0xdfe3e6),
      cbox(0.16, 0.08, 0.16, 0, 1.26, 0, SKINS[skin]),           // pescoço
      cbox(0.26, 0.26, 0.26, 0, 1.43, 0, SKINS[skin]),           // cabeça
      cbox(0.3, 0.1, 0.3, 0, 1.58, 0, 0xf4f4f4),                 // capacete
      cbox(0.22, 0.08, 0.34, 0, 1.55, 0.03, 0xf4f4f4),           // aba
      cbox(0.05, 0.05, 0.02, -0.06, 1.45, 0.135, 0x222222),
      cbox(0.05, 0.05, 0.02, 0.06, 1.45, 0.135, 0x222222),
      cbox(0.44, 0.1, 0.26, 0, 0.7, 0, 0x2a3140)                 // cinto/quadril
    ]);
    bodyCache.set(key, g);
  }
  return g;
}
let legGeo: THREE.BufferGeometry | null = null, armGeo: THREE.BufferGeometry | null = null;
const workerMats = {
  body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.0 }),
  leg: new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: 0.85 }),
  arm: new THREE.MeshStandardMaterial({ color: 0x2f3a46, roughness: 0.8 }),
  box: null as THREE.MeshStandardMaterial | null
};

export class WorkerView {
  group = new THREE.Group();
  private pivot = new THREE.Group();   // inclinação do corpo
  private legL = new THREE.Group(); private legR = new THREE.Group();
  private armL = new THREE.Group(); private armR = new THREE.Group();
  private carried: THREE.Mesh;
  private body: THREE.Mesh;
  private phase = Math.random() * 6;
  private bend = 0; private carry = 0;

  constructor(vest: number, skin: number, boxGeo: THREE.BufferGeometry, boxMat: THREE.Material) {
    legGeo ??= (() => { const g = new THREE.BoxGeometry(0.17, 0.66, 0.2); g.translate(0, -0.33, 0); return g; })();
    armGeo ??= (() => { const g = new THREE.BoxGeometry(0.12, 0.5, 0.13); g.translate(0, -0.25, 0); return g; })();
    this.body = new THREE.Mesh(bodyGeometry(vest, skin), workerMats.body);
    this.legL.position.set(-0.11, 0.68, 0); this.legR.position.set(0.11, 0.68, 0);
    this.armL.position.set(-0.29, 1.19, 0); this.armR.position.set(0.29, 1.19, 0);
    this.legL.add(new THREE.Mesh(legGeo, workerMats.leg)); this.legR.add(new THREE.Mesh(legGeo, workerMats.leg));
    this.armL.add(new THREE.Mesh(armGeo, workerMats.arm)); this.armR.add(new THREE.Mesh(armGeo, workerMats.arm));
    this.carried = new THREE.Mesh(boxGeo, boxMat);
    this.carried.scale.set(0.5, 0.4, 0.5);
    this.carried.position.set(0, 0.98, 0.36);
    this.carried.visible = false;
    this.pivot.position.set(0, 0.68, 0);
    this.body.position.y = -0.68;
    this.armL.position.y -= 0.68; this.armR.position.y -= 0.68; this.carried.position.y -= 0.68;
    this.pivot.add(this.body, this.armL, this.armR, this.carried);
    this.group.add(this.pivot, this.legL, this.legR);
    this.group.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
  }

  update(dt: number, moving: boolean, carrying: boolean, working: boolean) {
    const k = 1 - Math.exp(-10 * dt);
    this.carry += ((carrying ? 1 : 0) - this.carry) * k;
    this.bend += ((working ? 1 : 0) - this.bend) * k;
    this.carried.visible = carrying;
    if (moving) this.phase += dt * 10.5;
    const sw = moving ? Math.sin(this.phase) : 0;
    const idle = Math.sin(performance.now() / 900 + this.phase) * 0.03;
    this.legL.rotation.x = sw * 0.7; this.legR.rotation.x = -sw * 0.7;
    const armHold = -1.25 * this.carry - 0.5 * this.bend;
    this.armL.rotation.x = armHold + (1 - this.carry) * (-sw * 0.6 + idle);
    this.armR.rotation.x = armHold + (1 - this.carry) * (sw * 0.6 - idle);
    this.armL.rotation.z = 0.06 + this.carry * 0.12; this.armR.rotation.z = -0.06 - this.carry * 0.12;
    this.pivot.rotation.x = this.bend * 0.32 + (moving ? 0.08 : 0);
    this.group.position.y = moving ? Math.abs(Math.sin(this.phase)) * 0.05 : 0;
  }
}

// ---------- Caminhão ----------
export class TruckView {
  group = new THREE.Group();
  wheels: THREE.Group[] = [];
  cargo: THREE.InstancedMesh;
  palletsInst: THREE.InstancedMesh | null = null;
  readonly mode: 'boxes' | 'pallets' | 'out';
  private lastZ: number | null = null;
  private static shared: { logo: THREE.Texture; mats: Record<string, THREE.Material> } | null = null;

  static positions(): THREE.Vector3[] {
    const p: THREE.Vector3[] = [];
    for (let r = 3; r >= 0; r--) for (let layer = 0; layer < 2; layer++) for (let col = 0; col < 3; col++) {
      p.push(new THREE.Vector3((col - 1) * 0.74, 1.04 + BOX_SIZE.y / 2 + layer * (BOX_SIZE.y + 0.01), -(1.0 + r * 0.8)));
    }
    return p.slice(0, MAX_TRUCK_BOXES);
  }

  static palletPositions(): THREE.Vector3[] {
    const p: THREE.Vector3[] = [];
    for (let r = 4; r >= 0; r--) for (const sx of [-0.6, 0.6]) p.push(new THREE.Vector3(sx, 1.01, -(1.15 + r * 1.3)));
    return p.slice(0, MAX_TRUCK_PALLETS);
  }

  constructor(
    boxGeo: THREE.BufferGeometry, boxMat: THREE.Material, palletGeo: THREE.BufferGeometry, palletMat: THREE.Material,
    mode: 'boxes' | 'pallets' | 'out', kinds: number[]
  ) {
    this.mode = mode;
    if (!TruckView.shared) {
      const logo = logoTexture();
      TruckView.shared = {
        logo,
        mats: {
          white: new THREE.MeshStandardMaterial({ color: 0xe9ecee, roughness: 0.55, metalness: 0.15 }),
          logoMat: new THREE.MeshStandardMaterial({ map: logo, roughness: 0.55, metalness: 0.1 }),
          dark: new THREE.MeshStandardMaterial({ color: 0x23272c, roughness: 0.8, metalness: 0.2 }),
          floor: new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 0.9 }),
          cab: new THREE.MeshStandardMaterial({ color: 0xf2c40c, roughness: 0.4, metalness: 0.25 }),
          glass: new THREE.MeshStandardMaterial({ color: 0x1b2a38, roughness: 0.1, metalness: 0.6 }),
          tire: new THREE.MeshStandardMaterial({ color: 0x151719, roughness: 0.95 }),
          rim: new THREE.MeshStandardMaterial({ color: 0xb8bec4, roughness: 0.35, metalness: 0.8 }),
          tail: new THREE.MeshStandardMaterial({ color: 0x661111, emissive: 0xcc1111, emissiveIntensity: 1.2 }),
          head: new THREE.MeshStandardMaterial({ color: 0xfff6cc, emissive: 0xfff2b0, emissiveIntensity: 0.8 })
        }
      };
    }
    const m = TruckView.shared.mats;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geo, mat); mesh.position.set(x, y, z);
      mesh.castShadow = true; mesh.receiveShadow = true; this.group.add(mesh); return mesh;
    };
    add(new THREE.BoxGeometry(2.3, 0.32, 9.9), m.dark, 0, 0.62, -5.0);                  // chassi
    add(new THREE.BoxGeometry(2.5, 0.12, 7.5), m.floor, 0, 0.95, -4.05);                // assoalho
    const side = [m.logoMat, m.white, m.white, m.white, m.white, m.white];
    const sideL = [m.white, m.logoMat, m.white, m.white, m.white, m.white];
    add(new THREE.BoxGeometry(0.1, 2.3, 7.5), side, 1.2, 2.15, -4.05);
    add(new THREE.BoxGeometry(0.1, 2.3, 7.5), sideL, -1.2, 2.15, -4.05);
    add(new THREE.BoxGeometry(2.5, 2.3, 0.1), m.white, 0, 2.15, -7.75);                 // parede frontal
    add(new THREE.BoxGeometry(2.5, 0.12, 0.14), m.dark, 0, 1.0, -0.25);                 // para-choque traseiro
    add(new THREE.BoxGeometry(0.22, 0.12, 0.06), m.tail, 0.95, 1.1, -0.18);
    add(new THREE.BoxGeometry(0.22, 0.12, 0.06), m.tail, -0.95, 1.1, -0.18);
    add(new THREE.BoxGeometry(2.4, 1.9, 1.95), m.cab, 0, 1.75, -8.8);                   // cabine
    add(new THREE.BoxGeometry(2.0, 0.85, 0.06), m.glass, 0, 2.15, -9.79);               // para-brisa
    add(new THREE.BoxGeometry(2.45, 0.3, 0.3), m.dark, 0, 0.9, -9.95);                  // para-choque
    add(new THREE.BoxGeometry(0.28, 0.16, 0.06), m.head, 0.85, 1.15, -9.82);
    add(new THREE.BoxGeometry(0.28, 0.16, 0.06), m.head, -0.85, 1.15, -9.82);
    add(new THREE.BoxGeometry(0.1, 0.55, 0.05), m.dark, 1.28, 2.5, -9.0);               // retrovisores
    add(new THREE.BoxGeometry(0.1, 0.55, 0.05), m.dark, -1.28, 2.5, -9.0);
    for (const [wx, wz] of [[1.12, -9.0], [-1.12, -9.0], [1.12, -1.6], [-1.12, -1.6], [1.12, -2.9], [-1.12, -2.9]] as const) {
      const w = new THREE.Group(); w.position.set(wx, 0.5, wz);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.36, 18), m.tire); tire.rotation.z = Math.PI / 2;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.38, 10), m.rim); rim.rotation.z = Math.PI / 2;
      tire.castShadow = true; w.add(tire, rim); this.group.add(w); this.wheels.push(w);
    }
    // carga (InstancedMesh: 1 draw call por caminhão)
    this.cargo = new THREE.InstancedMesh(boxGeo, boxMat, MAX_TRUCK_BOXES);
    const M = new THREE.Matrix4();
    const q = () => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (Math.random() - 0.5) * 0.12, 0));
    if (mode === 'pallets') {
      this.palletsInst = new THREE.InstancedMesh(palletGeo, palletMat, MAX_TRUCK_PALLETS);
      const pp = TruckView.palletPositions(), pn = kinds.length;
      for (let j = 0; j < pn; j++) {
        M.compose(pp[pp.length - pn + j], q(), new THREE.Vector3(1, 1, 1));
        this.palletsInst.setMatrixAt(j, M);
        this.palletsInst.setColorAt(j, BOX_TINTS[kinds[j] % BOX_TINTS.length]);
      }
      this.palletsInst.count = pn; this.palletsInst.castShadow = true;
      this.group.add(this.palletsInst);
      this.cargo.count = 0;
    } else {
      const pos = TruckView.positions();
      const n = mode === 'out' ? MAX_TRUCK_BOXES : kinds.length;
      for (let j = 0; j < n; j++) {
        M.compose(pos[pos.length - n + j], q(), BOX_SIZE);
        this.cargo.setMatrixAt(j, M);
        this.cargo.setColorAt(j, BOX_TINTS[(mode === 'out' ? kinds[0] : kinds[j]) % BOX_TINTS.length]);
      }
      this.cargo.count = mode === 'out' ? 0 : n;
    }
    this.cargo.castShadow = true;
    this.group.add(this.cargo);
  }

  update(z: number, remaining: number) {
    this.group.position.z = z;
    if (this.lastZ !== null) for (const w of this.wheels) w.rotation.x += (z - this.lastZ) / 0.5;
    this.lastZ = z;
    if (this.mode === 'pallets') this.palletsInst!.count = remaining; else this.cargo.count = remaining;
  }
}

// ---------- Palete ----------
export const PALLET_H = 0.12;
export const CARTON = 0.43;
export function cartonOffsets(): THREE.Vector3[] {
  const o: THREE.Vector3[] = [];
  for (let layer = 0; layer < 2; layer++) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    o.push(new THREE.Vector3(sx * 0.218, PALLET_H + CARTON / 2 + layer * CARTON + 0.005, sz * 0.218));
  }
  return o;
}
function palletBaseParts(): THREE.BufferGeometry[] {
  const parts = [cbox(0.9, 0.035, 0.9, 0, 0.1, 0, 0xb98d57)];
  for (const z of [-0.36, 0, 0.36]) parts.push(cbox(0.9, 0.075, 0.12, 0, 0.0375, z, 0x9c7545));
  for (const x of [-0.3, 0, 0.3]) parts.push(cbox(0.12, 0.012, 0.9, x, 0.122, 0, 0xa87d4a));
  return parts;
}
export const buildPalletBaseGeometry = () => merge(palletBaseParts());
export function buildPalletFullGeometry() {
  const parts = palletBaseParts();
  for (const o of cartonOffsets()) {
    parts.push(cbox(CARTON, CARTON, CARTON, o.x, o.y, o.z, 0xc99a62));
    parts.push(cbox(0.07, CARTON + 0.01, CARTON + 0.01, o.x, o.y, o.z, 0xe3cfa3));
  }
  parts.push(cbox(0.93, 0.02, 0.93, 0, PALLET_H + CARTON, 0, 0x3b4a58));   // cinta de amarração
  return merge(parts);
}
export const makePalletMats = () => BOX_TINTS.map(t => {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  m.color.copy(t); return m;
});

// ---------- Empilhadeira ----------
export function driverMesh(vest: number, skin: number) {
  const m = new THREE.Mesh(bodyGeometry(vest, skin), workerMats.body);
  m.castShadow = true; return m;
}
let forkMats: Record<string, THREE.MeshStandardMaterial> | null = null;
const bodyVariants: Record<string, THREE.MeshStandardMaterial> = {};
export class ForkliftView {
  group = new THREE.Group();
  private wheelsF: THREE.Mesh[] = [];
  private wheelsR: THREE.Mesh[] = [];
  private carriage = new THREE.Group();
  private inner = new THREE.Mesh();
  private driver: THREE.Mesh;
  private load: THREE.Mesh;
  private beacon: THREE.Mesh;
  private lastX = NaN; private lastZ = NaN;
  private loadMats: THREE.MeshStandardMaterial[];

  private mh = 1.9; private innerBase = 1.0;
  constructor(palletGeo: THREE.BufferGeometry, loadMats: THREE.MeshStandardMaterial[], kind: 'fork' | 'elec' | 'reach' = 'fork') {
    forkMats ??= {
      body: new THREE.MeshStandardMaterial({ color: 0xf2a900, roughness: 0.45, metalness: 0.3 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x25292e, roughness: 0.7, metalness: 0.4 }),
      steel: new THREE.MeshStandardMaterial({ color: 0x7c848c, roughness: 0.4, metalness: 0.8 }),
      tire: new THREE.MeshStandardMaterial({ color: 0x131517, roughness: 0.95 }),
      seat: new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.9 }),
      pants: new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: 0.85 }),
      beacon: new THREE.MeshStandardMaterial({ color: 0xff8a00, emissive: 0xff7a00, emissiveIntensity: 1.6 })
    };
    const m = forkMats;
    const bodyMat = kind === 'fork' ? m.body : (bodyVariants[kind] ??= new THREE.MeshStandardMaterial({ color: kind === 'elec' ? 0x39a85a : 0x2f78c4, roughness: 0.45, metalness: 0.3 }));
    const mh = this.mh = kind === 'reach' ? 2.7 : 1.9;
    this.innerBase = mh / 2 + 0.05;
    this.loadMats = loadMats;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.group) => {
      const mesh = new THREE.Mesh(geo, mat); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
    };
    const B = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    add(B(0.82, 0.38, 1.5), bodyMat, 0, 0.42, -0.05);
    add(B(0.8, 0.5, 0.36), m.dark, 0, 0.56, -0.78);                  // contrapeso
    add(B(0.7, 0.22, 0.5), bodyMat, 0, 0.72, -0.4);                   // capô
    add(B(0.52, 0.1, 0.42), m.seat, 0, 0.64, -0.02);                 // assento
    add(B(0.52, 0.36, 0.08), m.seat, 0, 0.9, -0.26);
    add(B(0.34, 0.05, 0.05), m.dark, 0, 1.0, 0.22).rotation.x = -0.5; // volante
    for (const [px, pz] of [[0.38, -0.34], [-0.38, -0.34], [0.38, 0.3], [-0.38, 0.3]] as const) add(B(0.045, 1.1, 0.045), m.dark, px, 1.2, pz);
    add(B(0.9, 0.05, 0.8), m.dark, 0, 1.76, -0.02);                  // proteção superior
    this.beacon = add(B(0.12, 0.1, 0.12), m.beacon, 0, 1.84, -0.3);
    // mastro: trilhos fixos + trilhos internos telescópicos
    for (const sx of [-0.3, 0.3]) add(B(0.07, mh, 0.1), m.steel, sx, mh / 2, 0.66);
    add(B(0.66, 0.06, 0.1), m.steel, 0, mh - 0.02, 0.66);
    this.inner = new THREE.Mesh(B(0.5, mh, 0.08), m.dark);
    this.inner.position.set(0, this.innerBase, 0.74); this.group.add(this.inner);
    // carro + garfos
    this.group.add(this.carriage);
    add(B(0.78, 0.55, 0.05), m.steel, 0, 0.3, 0, this.carriage);
    add(B(0.78, 0.06, 0.06), m.dark, 0, 0.58, 0.04, this.carriage);
    for (const sx of [-0.25, 0.25]) add(B(0.14, 0.05, 1.12), m.steel, sx, 0.03, 0.58, this.carriage);
    this.carriage.position.set(0, 0.15, 0.82);
    this.load = new THREE.Mesh(palletGeo, loadMats[0]);
    this.load.position.set(0, 0.055, 0.64); this.load.castShadow = true; this.load.visible = false;
    this.carriage.add(this.load);
    // rodas
    const mk = (r: number, w: number, x: number, z: number, arr: THREE.Mesh[]) => {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 14), m.tire);
      t.rotation.z = Math.PI / 2; t.position.set(x, r, z); t.castShadow = true;
      const wrap = new THREE.Group(); wrap.add(t); wrap.position.set(x, r, z); t.position.set(0, 0, 0); this.group.add(wrap);
      arr.push(wrap as unknown as THREE.Mesh);
    };
    for (const sx of [-0.44, 0.44]) { mk(0.3, 0.2, sx, 0.5, this.wheelsF); mk(0.25, 0.2, sx, -0.62, this.wheelsR); }
    // motorista
    this.driver = driverMesh(1, 1);
    this.driver.position.set(0, 0.06, -0.02);
    this.driver.scale.setScalar(0.92);
    this.group.add(this.driver);
    for (const sx of [-0.1, 0.1]) add(B(0.15, 0.13, 0.42), m.pants, sx, 0.72, 0.2);
    this.group.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  }

  update(f: { x: number; z: number; heading: number; forkH: number; load: { kind: number; qty: number } | null; operatorId: number | null; moving: boolean }, dt: number) {
    const k = 1 - Math.exp(-16 * dt);
    if (Number.isNaN(this.lastX)) { this.group.position.set(f.x, 0, f.z); this.group.rotation.y = f.heading; }
    this.group.position.x += (f.x - this.group.position.x) * k;
    this.group.position.z += (f.z - this.group.position.z) * k;
    let dh = f.heading - this.group.rotation.y;
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    this.group.rotation.y += dh * k;
    const moved = Number.isNaN(this.lastX) ? 0 : Math.hypot(this.group.position.x - this.lastX, this.group.position.z - this.lastZ);
    this.lastX = this.group.position.x; this.lastZ = this.group.position.z;
    for (const w of this.wheelsF) w.rotation.x += moved / 0.3;
    for (const w of this.wheelsR) w.rotation.x += moved / 0.25;
    this.carriage.position.y = Math.max(0.12, f.forkH);
    this.inner.position.y = this.innerBase + Math.max(0, f.forkH - (this.mh - 1.0));
    this.load.visible = !!f.load;
    if (f.load) {
      this.load.material = this.loadMats[f.load.kind % this.loadMats.length];
      this.load.scale.set(1, f.load.qty >= 8 ? 1 : (PALLET_H + CARTON * Math.ceil(f.load.qty / 4)) / (PALLET_H + CARTON * 2), 1);
    }
    this.driver.visible = f.operatorId !== null;
    (this.beacon.material as THREE.MeshStandardMaterial).emissiveIntensity = f.operatorId !== null ? 1.2 + Math.sin(performance.now() / 160) * 0.9 : 0.15;
  }
}

// ---------- Paleteira elétrica e robô autônomo (AGV) ----------
export interface MachineLike { x: number; z: number; heading: number; forkH: number; load: { kind: number; qty: number } | null; operatorId: number | null; moving: boolean }
export class SmallMachineView {
  group = new THREE.Group();
  private carriage = new THREE.Group();
  private load: THREE.Mesh;
  private wheels: THREE.Group[] = [];
  private light: THREE.Mesh | null = null;
  private lastX = NaN; private lastZ = NaN;
  private loadMats: THREE.MeshStandardMaterial[];
  constructor(private kind: 'jack' | 'agv', palletGeo: THREE.BufferGeometry, loadMats: THREE.MeshStandardMaterial[]) {
    this.loadMats = loadMats;
    const mat = (c: number, r = 0.5, me = 0.4) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: me });
    const body = mat(kind === 'jack' ? 0xe8731a : 0x3d444c), steel = mat(0x8b939b, 0.35, 0.8), dark = mat(0x1d2024, 0.8, 0.3), tire = mat(0x111315, 0.95, 0);
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.group) => {
      const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
    };
    const B = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const wheel = (r: number, x: number, z: number) => {
      const g = new THREE.Group(); g.position.set(x, r, z);
      const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.12, 12), tire); t.rotation.z = Math.PI / 2; t.castShadow = true; g.add(t);
      this.group.add(g); this.wheels.push(g);
    };
    if (kind === 'jack') {
      add(B(0.5, 0.3, 0.45), body, 0, 0.3, -0.45);                               // corpo com bateria
      add(B(0.05, 0.95, 0.05), dark, 0, 0.7, -0.78).rotation.x = -0.55;           // timão
      add(B(0.34, 0.05, 0.05), dark, 0, 1.12, -1.0);                              // pegada
      add(B(0.12, 0.06, 0.06), mat(0x39d27a, 0.3, 0), 0.15, 0.48, -0.25);        // luz
      this.group.add(this.carriage);
      for (const sx of [-0.25, 0.25]) add(B(0.14, 0.06, 1.1), steel, sx, 0.05, 0.62, this.carriage);
      add(B(0.62, 0.1, 0.3), steel, 0, 0.09, 0.0, this.carriage);
      wheel(0.12, -0.3, -0.45); wheel(0.12, 0.3, -0.45); wheel(0.07, -0.25, 1.1); wheel(0.07, 0.25, 1.1);
      this.carriage.position.set(0, 0.0, 0.05);
      this.load = new THREE.Mesh(palletGeo, loadMats[0]); this.load.position.set(0, 0.08, 0.62);
    } else {
      add(B(0.98, 0.26, 1.55), body, 0, 0.24, 0);                                 // chassi
      add(B(0.86, 0.04, 1.4), mat(0x59636d, 0.4, 0.6), 0, 0.38, 0);
      this.light = add(B(0.8, 0.04, 0.06), new THREE.MeshStandardMaterial({ color: 0x2aa8ff, emissive: 0x2aa8ff, emissiveIntensity: 1.6 }), 0, 0.3, 0.79);
      add(B(0.1, 0.1, 0.06), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.9 }), 0, 0.28, -0.79);
      add(B(0.14, 0.2, 0.14), dark, 0.4, 0.45, 0.6); add(B(0.14, 0.2, 0.14), dark, -0.4, 0.45, 0.6);   // sensores
      this.group.add(this.carriage);
      add(B(0.9, 0.06, 1.0), steel, 0, 0.0, 0, this.carriage);                  // plataforma elevatória
      wheel(0.12, -0.5, 0.5); wheel(0.12, 0.5, 0.5); wheel(0.12, -0.5, -0.5); wheel(0.12, 0.5, -0.5);
      this.carriage.position.set(0, 0.4, 0);
      this.load = new THREE.Mesh(palletGeo, loadMats[0]); this.load.position.set(0, 0.03, 0);
    }
    this.load.visible = false; this.load.castShadow = true; this.carriage.add(this.load);
  }
  update(f: MachineLike, dt: number) {
    const k = 1 - Math.exp(-16 * dt);
    if (Number.isNaN(this.lastX)) { this.group.position.set(f.x, 0, f.z); this.group.rotation.y = f.heading; }
    this.group.position.x += (f.x - this.group.position.x) * k;
    this.group.position.z += (f.z - this.group.position.z) * k;
    let dh = f.heading - this.group.rotation.y;
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    this.group.rotation.y += dh * k;
    const moved = Number.isNaN(this.lastX) ? 0 : Math.hypot(this.group.position.x - this.lastX, this.group.position.z - this.lastZ);
    this.lastX = this.group.position.x; this.lastZ = this.group.position.z;
    for (const w of this.wheels) w.rotation.x += moved / 0.12;
    this.carriage.position.y = this.kind === 'jack' ? Math.max(0.02, f.forkH - 0.1) : 0.38 + Math.max(0, f.forkH - 0.1);
    this.load.visible = !!f.load;
    if (f.load) this.load.material = this.loadMats[f.load.kind % this.loadMats.length];
    if (this.light) (this.light.material as THREE.MeshStandardMaterial).emissiveIntensity = f.moving ? 1.6 + Math.sin(performance.now() / 120) * 0.8 : 0.6;
  }
}
