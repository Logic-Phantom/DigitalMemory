// 시선 시스템: 눈(목표) → 머리(카메라) → 몸(진행 방향)이 서로 다른 속도로 움직인다.
// Three.js 에 의존하지 않는 순수 로직이라 단위 테스트가 가능하다. 각도는 라디안, yaw 는 왼쪽이 +.
import { Spring, clamp, dampingForOvershoot, lerp, smoothstep } from './spring';

const DEG = Math.PI / 180;
export const HEAD_YAW = 35 * DEG;
export const HEAD_PITCH = 20 * DEG;
/** 눈이 머리보다 먼저 가 있을 때 화면에 바로 반영하는 비율 */
const EYE_LEAD = 0.12;
const USER_HOLD = 2;

export interface Angles {
  yaw: number;
  pitch: number;
}
export interface GazeInput {
  /** 몸이 향할 길의 접선 방향(월드 yaw) */
  pathYaw: number;
  walking: boolean;
  /** 사진까지 남은 접근 정도 0~1. 1이면 사진에 고정 */
  approach: number;
  /** 사진 중심 방향(월드) */
  photo: Angles | null;
  /** 사진 안에 있는 정도 0~1 */
  inside: number;
  /** 사진 속 볼 거리 방향(월드). 우선순위 순서 */
  pois: Angles[];
  /** 숲에서 힐끗 볼 후보(월드) */
  curios: Angles[];
  /** 주변 시야에서 움직인 것(월드). 없으면 null */
  peripheral: Angles | null;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Gaze {
  private eyeYaw = new Spring(0, 0.07);
  private eyePitch = new Spring(0, 0.07);
  private headYaw = new Spring(0, 0.3, dampingForOvershoot(0.05));
  private headPitch = new Spring(0, 0.3, dampingForOvershoot(0.05));
  private body = new Spring(0, 0.8);
  private user: Angles = { yaw: 0, pitch: 0 };
  private userAt = -Infinity;
  private userWeight = new Spring(0, 0.5);
  private clock = 0;
  private nextGlance = 2.5;
  private glanceUntil = 0;
  private glance: Angles | null = null;
  private poi = -1;
  private poiUntil = 0;
  private sawPeripheral = false;
  mode: 'user' | 'photo' | 'poi' | 'glance' | 'path' = 'path';

  constructor(private random: () => number = Math.random) {}

  /** 사용자가 직접 본다. 몸 기준 상대 각도. */
  look(yaw: number, pitch: number) {
    this.user = { yaw: clamp(yaw, -HEAD_YAW * 1.6, HEAD_YAW * 1.6), pitch: clamp(pitch, -HEAD_PITCH * 1.5, HEAD_PITCH * 1.5) };
    this.userAt = this.clock;
  }
  get userLook(): Angles {
    return this.user;
  }

  private autoTarget(i: GazeInput): Angles {
    const ahead = { yaw: i.pathYaw, pitch: 0 };
    // 화면 가장자리의 움직임은 한 번만 반응한다
    if (i.peripheral && !this.sawPeripheral && i.approach < 0.5) {
      this.sawPeripheral = true;
      this.glance = i.peripheral;
      this.glanceUntil = this.clock + 0.9;
    }
    if (!i.peripheral) this.sawPeripheral = false;

    if (i.inside > 0.5 && i.pois.length) {
      if (this.clock > this.poiUntil) {
        this.poi = (this.poi + 1) % (i.pois.length + 1); // 마지막 칸은 '정면을 본다'
        this.poiUntil = this.clock + (this.poi === 0 ? 2.2 : 1.3) + this.random() * 0.8;
      }
      this.glance = null;
      if (this.poi < i.pois.length) {
        this.mode = 'poi';
        return i.pois[this.poi]!;
      }
      this.mode = 'path';
      return ahead;
    }
    this.poi = -1;
    this.poiUntil = 0;

    if (i.approach > 0.05 && i.photo) {
      this.glance = null;
      this.mode = 'photo';
      const w = smoothstep(0, 0.35, i.approach);
      return { yaw: i.pathYaw + wrap(i.photo.yaw - i.pathYaw) * w, pitch: i.photo.pitch * w };
    }
    if (this.glance && this.clock < this.glanceUntil) {
      this.mode = 'glance';
      return this.glance;
    }
    this.glance = null;
    if (i.walking && this.clock > this.nextGlance && i.curios.length) {
      this.glance = i.curios[Math.floor(this.random() * i.curios.length)]!;
      this.glanceUntil = this.clock + 0.6 + this.random() * 0.6;
      this.nextGlance = this.glanceUntil + 2.5 + this.random() * 2.5;
      this.mode = 'glance';
      return this.glance;
    }
    this.mode = 'path';
    return ahead;
  }

  update(i: GazeInput, dt: number): Angles & { focusX: number; focusY: number; body: number } {
    this.clock += dt;
    const body = this.body.step(this.body.value + wrap(i.pathYaw - this.body.value), dt);
    const auto = this.autoTarget(i);
    const active = this.clock - this.userAt < USER_HOLD;
    // 사용자가 보면 즉시 넘겨주고, 손을 떼면 천천히 자동으로 돌아간다
    this.userWeight.response = active ? 0.15 : 0.9;
    const uw = clamp(this.userWeight.step(active ? 1 : 0, dt), 0, 1);
    if (active) this.mode = 'user';

    const autoYaw = clamp(wrap(auto.yaw - body), -HEAD_YAW, HEAD_YAW);
    const autoPitch = clamp(auto.pitch, -HEAD_PITCH, HEAD_PITCH);
    const ty = lerp(autoYaw, this.user.yaw, uw);
    const tp = lerp(autoPitch, this.user.pitch, uw);

    const ey = this.eyeYaw.step(ty, dt);
    const ep = this.eyePitch.step(tp, dt);
    const hy = this.headYaw.step(ey, dt);
    const hp = this.headPitch.step(ep, dt);
    return {
      yaw: body + hy + (ey - hy) * EYE_LEAD,
      pitch: hp + (ep - hp) * EYE_LEAD,
      // 눈이 머리보다 앞서 간 만큼 화면의 초점(밝은 중심)이 먼저 옮겨간다
      focusX: -(ey - hy),
      focusY: ep - hp,
      body,
    };
  }
}
