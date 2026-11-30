import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LEVELS, SHELF_SLOTS, type LevelDef } from '../sim/config';
import { footprint, shelfCenter, slotDeckY, slotWorld, type Sim } from '../sim/Sim';
import type { Rot } from '../sim/types';
import {
  BOX_SIZE, BOX_TINTS, CARTON, ForkliftView, SmallMachineView, SHELF_BOX_Y, TruckView, WorkerView, buildBoxGeometry,
  buildPalletBaseGeometry, buildPalletFullGeometry, buildShelfGeometry, cartonOffsets, makePalletMats
} from './models';
import { WarehouseView } from './Warehouse';
import { softShadowTexture } from './textures';

export type Quality = 'high' | 'medium' | 'low';
export interface Ghost { x: number; z: number; rot: Rot; valid: boolean }

const MAX_SHELVES = 700;
const MAX_BOXES = 9000;
const MAX_PALLETS = 3200;

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.5, 600);
  readonly controls: OrbitControls;
  onTap?: (cell: { x: number; z: number }, pointerType: string) => void;
  onHover?: (cell: { x: number; z: number } | null) => void;

  private sun: THREE.DirectionalLight;
  private warehouse: WarehouseView;
  private lvl: LevelDef = LEVELS[0];
  private boxGeo = buildBoxGeometry();
  private boxMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  private shelfGeo = buildShelfGeometry();
  private shelfMesh: THREE.InstancedMesh;
  private shelfShadow: THREE.InstancedMesh;
  private boxMesh: THREE.InstancedMesh;
  private palletBaseGeo = buildPalletBaseGeometry();
  private palletFullGeo = buildPalletFullGeometry();
  private palletMats = makePalletMats();
  private palletMesh: THREE.InstancedMesh;
  private drainMesh: THREE.InstancedMesh;
  private forklifts = new Map<number, ForkliftView | SmallMachineView>();
  private coldShelfMesh: THREE.InstancedMesh;
  private beltMesh: THREE.InstancedMesh;
  private nightK = 0;
  private hemi!: THREE.HemisphereLight;
  private daySky = new THREE.Color(0xaebfd0);
  private nightSky = new THREE.Color(0x141a2a);
  private workers = new Map<number, WorkerView>();
  private trucks = new Map<number, TruckView>();
  private seenShelves = -1; private seenLevel = -1;
  private ghost: THREE.Group; private ghostShelf: THREE.Mesh; private ghostTiles: THREE.Mesh[] = [];
  private highlight: THREE.Mesh[] = [];
  private quality: Quality = 'high';
  private ro: ResizeObserver;
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pointers = new Map<number, { x: number; y: number }>();
  private down: { x: number; y: number; t: number; multi: boolean } | null = null;
  private keys = new Set<string>();
  private lastW = 0; private lastH = 0;

  constructor(private host: HTMLElement, private sim: Sim, quality: Quality) {
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.style.display = 'block';

    const sky = new THREE.Color(0xaebfd0);
    this.scene.background = sky;
    this.scene.fog = new THREE.Fog(sky, 90, 260);
    this.hemi = new THREE.HemisphereLight(0xdbe8ff, 0x5a5448, 0.9);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight(0x9db8ff, 0.5); fill.position.set(20, 15, -25); this.scene.add(fill);

    this.warehouse = new WarehouseView(LEVELS[0], sim.s.conveyors);
    this.scene.add(this.warehouse.group);

    this.shelfMesh = new THREE.InstancedMesh(this.shelfGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45 }), MAX_SHELVES);
    this.shelfMesh.castShadow = true; this.shelfMesh.receiveShadow = true; this.shelfMesh.frustumCulled = false;
    this.coldShelfMesh = new THREE.InstancedMesh(this.shelfGeo, new THREE.MeshStandardMaterial({ vertexColors: true, color: 0x9edcff, roughness: 0.35, metalness: 0.55, emissive: 0x0b3b57, emissiveIntensity: 0.4 }), 300);
    this.coldShelfMesh.castShadow = true; this.coldShelfMesh.receiveShadow = true; this.coldShelfMesh.frustumCulled = false; this.coldShelfMesh.count = 0;
    this.beltMesh = new THREE.InstancedMesh(this.boxGeo, this.boxMat, 80);
    this.beltMesh.frustumCulled = false; this.beltMesh.count = 0; this.beltMesh.setColorAt(0, BOX_TINTS[0]);
    const blob = new THREE.PlaneGeometry(2.9, 1.9); blob.rotateX(-Math.PI / 2);
    this.shelfShadow = new THREE.InstancedMesh(blob, new THREE.MeshBasicMaterial({ map: softShadowTexture(), transparent: true, opacity: 0.55, depthWrite: false }), MAX_SHELVES);
    this.shelfShadow.frustumCulled = false; this.shelfShadow.renderOrder = 1;
    this.boxMesh = new THREE.InstancedMesh(this.boxGeo, this.boxMat, MAX_BOXES);
    this.boxMesh.castShadow = true; this.boxMesh.receiveShadow = true; this.boxMesh.frustumCulled = false;
    this.boxMesh.setColorAt(0, BOX_TINTS[0]);
    this.palletMesh = new THREE.InstancedMesh(this.palletBaseGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), MAX_PALLETS);
    this.palletMesh.castShadow = true; this.palletMesh.receiveShadow = true; this.palletMesh.frustumCulled = false;
    this.palletMesh.setColorAt(0, BOX_TINTS[0]);
    const tile = new THREE.PlaneGeometry(1.1, 1.1); tile.rotateX(-Math.PI / 2);
    this.drainMesh = new THREE.InstancedMesh(tile, new THREE.MeshBasicMaterial({ color: 0xff8a00, transparent: true, opacity: 0.6, depthWrite: false }), 1400);
    this.drainMesh.frustumCulled = false; this.drainMesh.renderOrder = 2;
    this.shelfMesh.count = this.shelfShadow.count = this.boxMesh.count = this.palletMesh.count = this.drainMesh.count = 0;
    this.scene.add(this.shelfShadow, this.shelfMesh, this.coldShelfMesh, this.beltMesh, this.boxMesh, this.palletMesh, this.drainMesh);

    // fantasma de construção
    this.ghost = new THREE.Group();
    const gm = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.55, roughness: 0.6, emissive: 0x00aa44, emissiveIntensity: 0.35, depthWrite: false });
    this.ghostShelf = new THREE.Mesh(this.shelfGeo, gm);
    this.ghost.add(this.ghostShelf);
    for (let i = 0; i < 2; i++) {
      const t = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x33dd77, transparent: true, opacity: 0.45, depthWrite: false }));
      t.position.y = 0.02; this.ghostTiles.push(t); this.scene.add(t);
      const hl = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4455, transparent: true, opacity: 0.5, depthWrite: false }));
      hl.position.y = 0.025; hl.visible = false; this.highlight.push(hl); this.scene.add(hl);
    }
    this.ghost.visible = false; this.ghostTiles.forEach(t => (t.visible = false));
    this.scene.add(this.ghost);

    // câmera livre: arrastar = mover, botão direito/dois dedos = girar, roda/pinça = zoom
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.09;
    this.controls.screenSpacePanning = false;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.controls.minPolarAngle = 0.25; this.controls.maxPolarAngle = 1.38;
    this.controls.minDistance = 7; this.controls.panSpeed = 1.1; this.controls.zoomSpeed = 0.9;
    this.applyLevel(LEVELS[0]);
    this.resetCamera();

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.pDown);
    el.addEventListener('pointermove', this.pMove);
    el.addEventListener('pointerup', this.pUp);
    el.addEventListener('pointercancel', this.pCancel);
    el.addEventListener('pointerleave', this.pLeave);
    el.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('keydown', this.kDown);
    window.addEventListener('keyup', this.kUp);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.setQuality(quality);
    this.resize(true);
    this.resetCamera();
  }

  // ---------- configuração ----------
  setQuality(q: Quality) {
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.5) : 1);
    const shadows = q !== 'low';
    this.renderer.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    const size = q === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== size || !shadows) {
      this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null;
      this.sun.shadow.mapSize.set(size, size);
    }
    this.scene.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) (Array.isArray(m) ? m : [m]).forEach(x => (x.needsUpdate = true));
    });
    this.resize(true);
  }
  getQuality() { return this.quality; }

  private applyLevel(lvl: LevelDef) {
    this.lvl = lvl;
    const r = Math.max(lvl.w, lvl.h) * 0.72 + 14;
    const cx = lvl.w / 2, cz = lvl.h / 2 - 6;
    this.sun.position.set(cx - 22, 34, cz + 16);
    this.sun.target.position.set(cx, 0, cz);
    const sc = this.sun.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 140;
    sc.updateProjectionMatrix();
    this.controls.maxDistance = Math.max(lvl.w, lvl.h) * 2.1 + 10;
  }

  resetCamera() {
    const { w, h } = this.lvl;
    this.controls.target.set(w / 2, 0, h / 2 - 3);
    // em telas verticais (celular em pé) afasta a câmera para caber a largura do galpão
    const aspect = this.camera.aspect || 1.6;
    const k = aspect < 1 ? Math.min(2, 0.95 / Math.max(0.45, aspect)) : 1;
    const dist = (Math.max(w * 0.9, h * 1.5) + 8) * k;
    this.camera.position.set(w / 2 + dist * 0.16, dist * 0.8, h / 2 - 3 + dist * 0.72);
    this.controls.update();
  }

  private resize(force = false) {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    if (!force && w === this.lastW && h === this.lastH) return;
    this.lastW = w; this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%'; this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 48 : 38;
    this.camera.updateProjectionMatrix();
  }

  // ---------- entrada ----------
  private cellFromEvent(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(this.plane, p)) return null;
    return { x: Math.floor(p.x), z: Math.floor(p.z) };
  }
  private pDown = (e: PointerEvent) => {
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) this.down = { x: e.clientX, y: e.clientY, t: performance.now(), multi: false };
    else if (this.down) this.down.multi = true;
  };
  private pMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && this.pointers.size === 0) this.onHover?.(this.cellFromEvent(e));
  };
  private pUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    const d = this.down;
    if (d && !d.multi && e.button === 0 && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8 && performance.now() - d.t < 600) {
      const c = this.cellFromEvent(e);
      if (c) this.onTap?.(c, e.pointerType);
    }
    if (this.pointers.size === 0) this.down = null;
  };
  private pCancel = (e: PointerEvent) => { this.pointers.delete(e.pointerId); if (!this.pointers.size) this.down = null; };
  private pLeave = (e: PointerEvent) => { if (e.pointerType === 'mouse') this.onHover?.(null); };
  private kDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    this.keys.add(e.code);
  };
  private kUp = (e: KeyboardEvent) => this.keys.delete(e.code);

  private applyKeys(dt: number) {
    if (!this.keys.size) return;
    const fwd = new THREE.Vector3(); this.camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    const dist = this.camera.position.distanceTo(this.controls.target);
    const sp = dist * 0.9 * dt;
    const mv = new THREE.Vector3();
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mv.add(fwd);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mv.sub(fwd);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mv.add(right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mv.sub(right);
    if (mv.lengthSq() > 0) { mv.normalize().multiplyScalar(sp); this.controls.target.add(mv); this.camera.position.add(mv); }
    const rot = (this.keys.has('KeyQ') ? 1 : 0) - (this.keys.has('KeyE') ? 1 : 0);
    if (rot) {
      const off = this.camera.position.clone().sub(this.controls.target);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), rot * 1.6 * dt);
      this.camera.position.copy(this.controls.target).add(off);
    }
    const zoom = (this.keys.has('Equal') || this.keys.has('NumpadAdd') ? -1 : 0) + (this.keys.has('Minus') || this.keys.has('NumpadSubtract') ? 1 : 0);
    if (zoom) {
      const off = this.camera.position.clone().sub(this.controls.target);
      off.multiplyScalar(1 + zoom * 1.2 * dt);
      this.camera.position.copy(this.controls.target).add(off);
    }
  }

  // ---------- fantasma / destaque ----------
  setGhost(g: Ghost | null) {
    this.ghost.visible = !!g;
    this.ghostTiles.forEach(t => (t.visible = !!g));
    if (!g) return;
    const c = shelfCenter({ x: g.x, z: g.z, rot: g.rot });
    this.ghost.position.set(c.x, 0, c.z);
    this.ghost.rotation.y = g.rot * Math.PI / 2;
    const m = this.ghostShelf.material as THREE.MeshStandardMaterial;
    m.emissive.set(g.valid ? 0x00aa44 : 0xcc1122);
    footprint(g.x, g.z, g.rot).forEach((f, i) => {
      this.ghostTiles[i].position.set(f.x + 0.5, 0.02, f.z + 0.5);
      (this.ghostTiles[i].material as THREE.MeshBasicMaterial).color.set(g.valid ? 0x33dd77 : 0xff4455);
    });
  }
  setHighlight(cells: { x: number; z: number }[] | null, color = 0xff4455) {
    this.highlight.forEach((h, i) => {
      const c = cells?.[i];
      h.visible = !!c;
      (h.material as THREE.MeshBasicMaterial).color.set(color);
      if (c) h.position.set(c.x + 0.5, 0.025, c.z + 0.5);
    });
  }

  // ---------- sincronização com a simulação ----------
  private syncShelves() {
    const S = this.sim.s;
    const M = new THREE.Matrix4(), Y = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const q = new THREE.Quaternion(), qi = new THREE.Quaternion(), v = new THREE.Vector3();
    const offs = cartonOffsets();
    let n = 0, cn = 0, sn = 0, b = 0, pcount = 0;
    const addPallet = (x: number, y: number, z: number, kind: number, qty: number) => {
      if (pcount >= MAX_PALLETS) return;
      M.compose(v.set(x, y, z), qi, one);
      this.palletMesh.setMatrixAt(pcount, M); this.palletMesh.setColorAt(pcount, BOX_TINTS[kind % BOX_TINTS.length]); pcount++;
      for (let c = 0; c < Math.min(qty, 8) && b < MAX_BOXES; c++) {
        M.compose(v.set(x + offs[c].x, y + offs[c].y, z + offs[c].z), qi, new THREE.Vector3(CARTON, CARTON, CARTON));
        this.boxMesh.setMatrixAt(b, M); this.boxMesh.setColorAt(b, BOX_TINTS[kind % BOX_TINTS.length]); b++;
      }
    };
    for (const sh of S.shelves) {
      if (n >= MAX_SHELVES) break;
      const c = shelfCenter(sh);
      q.setFromAxisAngle(Y, sh.rot * Math.PI / 2);
      M.compose(v.set(c.x, 0, c.z), q, one);
      if (sh.cold) this.coldShelfMesh.setMatrixAt(cn++, M); else this.shelfMesh.setMatrixAt(n++, M);
      M.compose(v.set(c.x, 0.015, c.z), q, one);
      this.shelfShadow.setMatrixAt(sn++, M);
      for (let i = 0; i < SHELF_SLOTS; i++) {
        const u = sh.slots[i];
        if (!u) continue;
        const w = slotWorld(sh, i);
        if (u.pallet) { addPallet(w.x, slotDeckY(i), w.z, u.kind, u.qty); continue; }
        if (b >= MAX_BOXES) continue;
        const jitter = ((sh.id * 31 + i * 17) % 100) / 100 - 0.5;
        const sc = new THREE.Vector3(BOX_SIZE.x * (0.94 + (u.kind % 3) * 0.04), BOX_SIZE.y * (0.92 + ((i + u.kind) % 3) * 0.05), BOX_SIZE.z * (0.94 + (u.kind % 3) * 0.03));
        M.compose(v.set(w.x, SHELF_BOX_Y[i >> 1], w.z), new THREE.Quaternion().setFromAxisAngle(Y, jitter * 0.1), sc);
        this.boxMesh.setMatrixAt(b, M); this.boxMesh.setColorAt(b, BOX_TINTS[u.kind % BOX_TINTS.length]); b++;
      }
    }
    for (const bay of S.bays) if (bay.unit) addPallet(bay.x + 0.5, 0, bay.z + 0.5, bay.unit.kind, bay.unit.qty);
    let dn = 0;
    for (const sh of S.shelves) {
      if (!sh.draining) continue;
      for (const f of footprint(sh.x, sh.z, sh.rot)) {
        if (dn >= 1400) break;
        M.compose(v.set(f.x + 0.5, 0.07, f.z + 0.5), qi, one); this.drainMesh.setMatrixAt(dn++, M);
      }
    }
    this.drainMesh.count = dn; this.drainMesh.instanceMatrix.needsUpdate = true;
    this.shelfMesh.count = n; this.coldShelfMesh.count = cn; this.shelfShadow.count = sn; this.boxMesh.count = b; this.palletMesh.count = pcount;
    this.shelfMesh.instanceMatrix.needsUpdate = this.shelfShadow.instanceMatrix.needsUpdate = this.coldShelfMesh.instanceMatrix.needsUpdate = true;
    this.boxMesh.instanceMatrix.needsUpdate = this.palletMesh.instanceMatrix.needsUpdate = true;
    if (this.boxMesh.instanceColor) this.boxMesh.instanceColor.needsUpdate = true;
    if (this.palletMesh.instanceColor) this.palletMesh.instanceColor.needsUpdate = true;
  }

  private syncLevel() {
    const lvl = LEVELS[this.sim.s.level - 1];
    this.warehouse.dispose();
    this.warehouse = new WarehouseView(lvl, this.sim.s.conveyors);
    this.scene.add(this.warehouse.group);
    this.applyLevel(lvl);
  }

  update(dt: number) {
    const S = this.sim.s;
    if (S.levelVersion !== this.seenLevel) { if (this.seenLevel !== -1) this.syncLevel(); this.seenLevel = S.levelVersion; }
    if (S.shelvesVersion !== this.seenShelves) { this.syncShelves(); this.seenShelves = S.shelvesVersion; }

    // funcionários
    for (const w of S.workers) {
      let v = this.workers.get(w.id);
      if (!v) {
        v = new WorkerView(w.vest, w.skin, this.boxGeo, this.boxMat);
        v.group.position.set(w.x, 0, w.z); v.group.rotation.y = w.heading;
        this.workers.set(w.id, v); this.scene.add(v.group);
      }
      const k = 1 - Math.exp(-18 * dt);
      const off = ((w.id % 5) - 2) * 0.05;
      v.group.position.x += (w.x + off - v.group.position.x) * k;
      v.group.position.z += (w.z - v.group.position.z) * k;
      let dh = w.heading - v.group.rotation.y;
      while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      v.group.rotation.y += dh * k;
      v.group.visible = !w.driving || w.drivingKind === 'jack';
      v.update(dt, w.moving, w.carrying !== null, ['pickup', 'store', 'pickSrc', 'loadOut'].includes(w.state));
    }
    // empilhadeiras
    for (const f of S.forklifts) {
      let v = this.forklifts.get(f.id);
      if (!v) {
        v = f.kind === 'jack' || f.kind === 'agv' ? new SmallMachineView(f.kind, this.palletFullGeo, this.palletMats)
          : new ForkliftView(this.palletFullGeo, this.palletMats, f.kind);
        this.forklifts.set(f.id, v); this.scene.add(v.group);
      }
      v.update(f, dt);
    }
    // caminhões
    const live = new Set<number>();
    for (const t of S.trucks) {
      live.add(t.id);
      let v = this.trucks.get(t.id);
      if (!v) {
        const ord = t.orderId !== null ? S.orders.find(o => o.id === t.orderId) : undefined;
        v = new TruckView(this.boxGeo, this.boxMat, this.palletFullGeo, this.palletMats[0],
          t.dir === 'out' ? 'out' : t.pallets ? 'pallets' : 'boxes', t.dir === 'out' ? [ord?.kind ?? 0] : t.cargo.slice());
        v.group.position.x = LEVELS[S.level - 1].docks[t.dock] + 0.5;
        this.trucks.set(t.id, v); this.scene.add(v.group);
      }
      v.update(t.z, t.dir === 'out' ? t.loaded : t.cargo.length);
    }
    for (const [id, v] of this.trucks) if (!live.has(id)) { v.group.removeFromParent(); this.trucks.delete(id); }

    this.applyKeys(dt);
    // esteiras: caixas rolando da porta até a baia de paletização
    {
      const bm = new THREE.Matrix4(), bp = new THREE.Vector3(), bq = new THREE.Quaternion(), bs = new THREE.Vector3(0.38, 0.3, 0.38);
      let bi = 0;
      for (const it of S.belt) {
        if (bi >= 80) break;
        const bay = S.bays.find(x => x.id === it.bayId);
        if (!bay) continue;
        const sx = this.lvl.docks[it.dock] + 0.5, tx = bay.x + 0.5, k = Math.min(1, it.t / it.dur);
        if (k < 0.65) bp.set(sx + (tx - sx) * (k / 0.65), 0.78, 0.5);
        else { const kk = (k - 0.65) / 0.35; bp.set(tx, 0.78 - 0.45 * kk, 0.5 + (bay.z + 0.5 - 0.5) * kk); }
        bm.compose(bp, bq, bs); this.beltMesh.setMatrixAt(bi, bm); this.beltMesh.setColorAt(bi, BOX_TINTS[it.kind % BOX_TINTS.length]); bi++;
      }
      this.beltMesh.count = bi; this.beltMesh.instanceMatrix.needsUpdate = true;
      if (this.beltMesh.instanceColor) this.beltMesh.instanceColor.needsUpdate = true;
    }
    // turno da noite: ambiente mais escuro
    this.nightK += ((S.night ? 1 : 0) - this.nightK) * (1 - Math.exp(-2.5 * dt));
    {
      const k = this.nightK;
      this.sun.intensity = 2.6 - 1.95 * k; this.hemi.intensity = 0.9 - 0.4 * k;
      this.sun.color.setHex(k > 0.5 ? 0xa9b8ff : 0xfff0d8);
      (this.scene.background as THREE.Color).lerpColors(this.daySky, this.nightSky, k);
      (this.scene.fog as THREE.Fog).color.copy(this.scene.background as THREE.Color);
    }
    // limites do mapa para a câmera
    const tg = this.controls.target;
    const { w, h } = this.lvl;
    const cx = Math.min(w + 6, Math.max(-6, tg.x)), cz = Math.min(h + 6, Math.max(-30, tg.z));
    if (cx !== tg.x || cz !== tg.z) { this.camera.position.x += cx - tg.x; this.camera.position.z += cz - tg.z; tg.x = cx; tg.z = cz; }
    this.controls.update();
    this.warehouse.updateWalls(this.camera, dt);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.pDown); el.removeEventListener('pointermove', this.pMove);
    el.removeEventListener('pointerup', this.pUp); el.removeEventListener('pointercancel', this.pCancel);
    el.removeEventListener('pointerleave', this.pLeave);
    window.removeEventListener('keydown', this.kDown); window.removeEventListener('keyup', this.kUp);
    this.ro.disconnect(); this.controls.dispose();
    this.warehouse.dispose();
    this.renderer.dispose(); el.remove();
  }
}
