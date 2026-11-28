import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAX_TRUCK_BOXES } from '../sim/config';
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
export const BOX_TINTS = [new THREE.Color(1, 1, 1), new THREE.Color(0.82, 0.88, 0.97), new THREE.Color(0.97, 0.9, 0.76)];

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
export const SHELF_LEVEL_Y = [0.3, 1.35, 2.4];
export const SHELF_BOX_Y = SHELF_LEVEL_Y.map(y => y + 0.09 + BOX_SIZE.y / 2);
export function buildShelfGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const blue = 0x1f56a8, orange = 0xe8731a, deck = 0x8b9198;
  for (const sx of [-0.96, 0, 0.96]) for (const sz of [-0.44, 0.44]) parts.push(cbox(0.09, 3.3, 0.09, sx, 1.65, sz, blue));
  parts.push(cbox(2.0, 0.04, 0.9, 0, 0.02, 0, 0x30353b)); // base escura
  for (const y of SHELF_LEVEL_Y) {
    for (const sz of [-0.45, 0.45]) parts.push(cbox(1.98, 0.12, 0.06, 0, y, sz, orange));
    parts.push(cbox(1.96, 0.03, 0.86, 0, y + 0.075, 0, deck));
  }
  // contraventamento diagonal lateral (visual)
  parts.push(cbox(0.04, 3.0, 0.04, -0.96, 1.6, -0.44, 0x14407f));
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
  private lastZ: number | null = null;
  private static shared: { logo: THREE.Texture; mats: Record<string, THREE.Material> } | null = null;

  static positions(): THREE.Vector3[] {
    const p: THREE.Vector3[] = [];
    for (let r = 3; r >= 0; r--) for (let layer = 0; layer < 2; layer++) for (let col = 0; col < 3; col++) {
      p.push(new THREE.Vector3((col - 1) * 0.74, 1.04 + BOX_SIZE.y / 2 + layer * (BOX_SIZE.y + 0.01), -(1.0 + r * 0.8)));
    }
    return p.slice(0, MAX_TRUCK_BOXES);
  }

  constructor(boxGeo: THREE.BufferGeometry, boxMat: THREE.Material, kinds: number[]) {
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
    const pos = TruckView.positions();
    const n = kinds.length;
    const M = new THREE.Matrix4();
    for (let j = 0; j < n; j++) {
      const p = pos[pos.length - n + j];
      M.compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (Math.random() - 0.5) * 0.12, 0)), BOX_SIZE);
      this.cargo.setMatrixAt(j, M);
      this.cargo.setColorAt(j, BOX_TINTS[kinds[j]]);
    }
    this.cargo.count = n;
    this.cargo.castShadow = true;
    this.group.add(this.cargo);
  }

  update(z: number, remaining: number) {
    this.group.position.z = z;
    if (this.lastZ !== null) for (const w of this.wheels) w.rotation.x += (z - this.lastZ) / 0.5;
    this.lastZ = z;
    this.cargo.count = remaining;
  }
}
