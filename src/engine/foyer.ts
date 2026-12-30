// 문 앞 방. 어둑한 대리석 방에서 흰 문 앞에 선다. 문이 열리면 저편의 빛이 바닥과 벽으로 퍼진다.
// 암호 화면과 전시실이 함께 쓴다. 여기에는 기억이나 앱의 기능이 들어 있지 않다.
import * as THREE from 'three';
import type { Baker, Lamp, Sheet, Space } from './bake';
import { DOOR } from './hang';
import { CASE, around, merge, plane, sheet } from './joinery';
import { floorMaterial, wallMaterial, type Matter } from './matter';
import { Bin, NO_MIRROR, fovOf } from './stage';

const [W, D, H] = [10, 8.4, 3.7];
/** 문 저편 방의 밝기 */
export const DAY = new THREE.Color(0.95, 0.92, 0.86);
/** 어둑한 곳에 있을 때 눈이 느끼는 밝기 */
export const GLARE = 1.18;
const X = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** 문 앞에 선 자리와 화면을 민 정도. 암호판 자리를 비워 문을 한쪽에 둔다 */
export function stand(aspect: number) {
  const wide = aspect > 1.05;
  const lens = Math.tan((fovOf(aspect) * Math.PI) / 360);
  const tall = 2.83 / (2 * lens * (wide ? 0.665 : 0.5));
  const broad = 2.3 / (2 * lens * aspect * (wide ? 0.6 : 0.86));
  const far = Math.min(D - 1, Math.max(tall, broad));
  return { z: DOOR.thick + far, y: 1.5, shift: wide ? { x: Math.min(0.15, 0.09 * aspect), y: 0.07 } : { x: 0, y: 0.17 } };
}

/** 원점은 문이 달린 안쪽 방 벽면의 바닥. 이 방은 z > DOOR.thick 에 있다 */
export class Foyer {
  readonly group = new THREE.Group();
  private bin = new Bin();
  private leaky: THREE.ShaderMaterial[] = [];
  /** 원점(문)을 기준으로 한 조명. 문짝에 입힐 때 쓴다 */
  readonly lamps: Lamp[];

  constructor(baker: Baker, m: Matter) {
    const { own } = this.bin;
    const T = DOOR.thick;
    const warm = (k: number) => new THREE.Color(1, 0.935, 0.855).multiplyScalar(k);
    // 문 양옆과 문 위를 비추는 매입등
    const lamps: Lamp[] = [[-2.15, 0.75, 10, 0.3], [2.15, 0.75, 10, 0.3], [-0.62, 1.15, 11, 0.32], [0.62, 1.15, 11, 0.32], [-4.1, 0.8, 5, 0.3], [4.1, 0.8, 5, 0.3]].map(([x, z, k, cone]) => ({ at: X(x!, H - 0.03, T + z!), to: X(0, -1, Math.abs(x!) < 1 ? -0.4 : -0.12).normalize(), color: warm(k!), cone: cone! }));
    lamps.push({ at: X(0.6, H - 0.03, T + 4.3), to: X(0, -1, 0), color: warm(3.4), cone: 0.42 });
    this.lamps = lamps;
    // 굽는 좌표는 방 가운데가 원점이다
    const mid = T + D / 2;
    const near = lamps.map((l) => ({ ...l, at: l.at.clone().setZ(l.at.z - mid) }));
    const space: Space = { width: W, depth: D, height: H, sky: { x: 0, z: 1.2, w: 6, d: 0.5, color: new THREE.Color(0.95, 0.91, 0.86).multiplyScalar(0.85) }, floor: new THREE.Color(0.17, 0.16, 0.15), wall: new THREE.Color(0.75, 0.725, 0.69), rest: 0.02, blocks: [], lamps: near };
    const face = (o: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, w: number, h: number, fine: number, more: Partial<Sheet> = {}): Sheet => ({ o, u, v, w, h, fine, lamps: near, ...more });
    const [w2, d2] = [W / 2, D / 2];
    const half = DOOR.width / 2;
    const base = (from: number, to: number): [number, number, number, number, number] => [(from + to) / 2, 0.06, (to - from) / 2, 0.06, 0.016];
    const jamb = half + CASE.face / 2;
    const door = face(X(-w2, 0, -d2), X(1, 0, 0), X(0, 1, 0), W, H, 90, {
      rects: [
        base(0, w2 - half - CASE.face), base(w2 + half + CASE.face, W),
        ...[-1, 1].map((s): [number, number, number, number, number] => [w2 + s * jamb, DOOR.height / 2, CASE.face / 2, DOOR.height / 2, CASE.deep]),
        [w2, DOOR.height + CASE.face / 2, half + CASE.face, CASE.face / 2, CASE.deep],
      ],
    });
    const walls: [Sheet, [number, number, number, number][]][] = [
      [door, around(W, H, { x: w2, w: DOOR.width, h: DOOR.height })],
      [face(X(-w2, 0, d2), X(0, 0, -1), X(0, 1, 0), D, H, 24), [[0, 0, D, H]]],
      [face(X(w2, 0, -d2), X(0, 0, 1), X(0, 1, 0), D, H, 24), [[0, 0, D, H]]],
      [face(X(w2, 0, d2), X(-1, 0, 0), X(0, 1, 0), W, H, 12), [[0, 0, W, H]]],
      [face(X(-w2, H, -d2), X(1, 0, 0), X(0, 0, 1), W, D, 12), [[0, 0, W, D]]],
    ];
    this.group.position.z = mid;
    for (const [s, rects] of walls) {
      const mat = own(wallMaterial(own(baker.bake(space, s)).texture, m, s.v.y ? '#e0dbd4' : '#d2cec7'));
      const mesh = new THREE.Mesh(own(sheet(s, rects)), mat);
      this.group.add(mesh);
      this.leaky.push(mat);
      if (s === door) {
        const skirt = own(wallMaterial(mat.uniforms.lm!.value, m, '#e4e0d8', 0));
        this.leaky.push(skirt);
        this.group.add(new THREE.Mesh(own(sheet(s, [[0, 0, w2 - half - CASE.face, 0.12], [w2 + half + CASE.face, 0, W, 0.12]], 0.016)), skirt));
      }
    }
    const f = face(X(-w2, 0, d2), X(1, 0, 0), X(0, 0, -1), W, D, 30, { shade: true });
    const ground = own(floorMaterial(own(baker.bake(space, f)).texture, m, 'stone'));
    this.leaky.push(ground);
    const floor = new THREE.Mesh(own(sheet(f, [[0, 0, W, D]])), ground);
    floor.layers.set(NO_MIRROR);
    this.group.add(floor);
    for (const x of this.leaky) {
      x.uniforms.leakOn!.value = 1;
      x.uniforms.hinge!.value.set(0, T / 2, half, DOOR.height);
    }
    // 매입등과 천장의 가는 빛줄기
    const discs = lamps.map((l) => {
      const g = new THREE.CircleGeometry(0.042, 24);
      g.rotateX(Math.PI / 2);
      g.translate(l.at.x, H - 0.004, l.at.z - mid);
      return g;
    });
    this.group.add(new THREE.Mesh(own(merge(discs)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 7.4, 5.4) }))));
    const slot = plane(6, 0.09);
    slot.rotateX(Math.PI / 2);
    slot.translate(0, H - 0.003, 1.2);
    this.group.add(new THREE.Mesh(own(slot), own(new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.9, 2.5) }))));
  }
  /** 문이 열린 각도와 저편의 밝기를 바닥과 벽에 알린다. at 은 문이 놓인 월드 좌표 */
  leak(l: number, r: number, color: THREE.Color, at: THREE.Vector3) {
    for (const m of this.leaky) {
      m.uniforms.swing!.value.set(Math.max(0, l), Math.max(0, r));
      m.uniforms.beam!.value.copy(color);
      m.uniforms.hinge!.value.set(at.x, at.z + DOOR.thick / 2, DOOR.width / 2, DOOR.height);
    }
  }
  dispose() {
    this.group.removeFromParent();
    this.bin.empty();
  }
}
