// 촬영한 3D 공간 보기. 다른 렌더러로 바꾸려면 SpaceViewer 를 지키는 클래스만 새로 만들면 된다.
import { SparkRenderer, SplatFileType, SplatMesh } from '@sparkjsdev/spark';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SplatFormat } from '../data/splatfile';

export interface SpaceViewer {
  open(file: Blob, format: SplatFormat, flipped: boolean): Promise<number>;
  flip(on: boolean): void;
  reset(): void;
  zoom(k: number): void;
  dispose(): void;
}
const TYPE: Record<SplatFormat, SplatFileType> = { ply: SplatFileType.PLY, splat: SplatFileType.SPLAT, spz: SplatFileType.SPZ, ksplat: SplatFileType.KSPLAT, sog: SplatFileType.PCSOGSZIP };

export class SplatViewer implements SpaceViewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.01, 1000);
  private spark: SparkRenderer;
  private controls: OrbitControls;
  private mesh: SplatMesh | null = null;
  private ro: ResizeObserver;
  private box = new THREE.Box3();
  private dead = false;

  constructor(private el: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.scene.background = new THREE.Color('#11100f');
    this.spark = new SparkRenderer({ renderer: this.renderer });
    this.scene.add(this.spark);
    this.controls = new OrbitControls(this.camera, el);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.listenToKeyEvents(el);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
  }
  async open(file: Blob, format: SplatFormat, flipped: boolean): Promise<number> {
    const mesh = new SplatMesh({ fileBytes: new Uint8Array(await file.arrayBuffer()), fileType: TYPE[format] });
    await mesh.initialized;
    if (this.dead) return mesh.dispose(), 0;
    this.mesh = mesh;
    this.scene.add(mesh);
    this.flip(flipped);
    this.renderer.setAnimationLoop(() => {
      if (document.hidden) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
    return mesh.packedSplats?.numSplats ?? 0;
  }
  /** 학습 도구 대부분은 y 축이 아래를 향한다 */
  flip(on: boolean) {
    if (!this.mesh) return;
    this.mesh.rotation.x = on ? Math.PI : 0;
    this.mesh.updateMatrixWorld(true);
    this.box = this.bounds();
    this.reset();
  }
  /** 멀리 튄 점이 많아 양 끝 5% 를 뺀 범위를 공간의 크기로 본다 */
  private bounds() {
    const p: number[][] = [[], [], []];
    const n = this.mesh!.packedSplats?.numSplats ?? 0;
    const every = Math.max(1, Math.floor(n / 20000));
    const v = new THREE.Vector3();
    this.mesh!.packedSplats?.forEachSplat((i, c) => {
      if (i % every) return;
      v.copy(c).applyMatrix4(this.mesh!.matrixWorld);
      p[0]!.push(v.x);
      p[1]!.push(v.y);
      p[2]!.push(v.z);
    });
    const [a, b] = [new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)];
    p.forEach((l, i) => {
      if (!l.length) return;
      l.sort((x, y) => x - y);
      a.setComponent(i, l[Math.floor(l.length * 0.05)]!);
      b.setComponent(i, l[Math.floor(l.length * 0.95)]!);
    });
    return new THREE.Box3(a, b);
  }
  reset() {
    const c = this.box.getCenter(new THREE.Vector3());
    const r = Math.max(0.05, this.box.getSize(new THREE.Vector3()).length() / 2);
    this.camera.near = r / 200;
    this.camera.far = r * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.minDistance = r * 0.02;
    this.controls.maxDistance = r * 6;
    this.camera.position.copy(c).add(new THREE.Vector3(0.35, 0.3, 1).normalize().multiplyScalar(r * 1.7));
    this.controls.update();
  }
  zoom(k: number) {
    const t = this.controls.target;
    this.camera.position.sub(t).multiplyScalar(1 / k).add(t);
  }
  private resize() {
    const [w, h] = [this.el.clientWidth, this.el.clientHeight];
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  dispose() {
    this.dead = true;
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect();
    this.controls.dispose();
    this.mesh?.dispose();
    this.spark.dispose?.();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
