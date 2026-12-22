// 걷기: 스크롤 위치 → 관성 있는 이동 거리 → 걸음 흔들림과 시야각
import { Spring, clamp, lerp } from './spring';

export const EYE_HEIGHT = 1.6;
/** 사람의 걸음 수 상한(걸음/초). 빨리 스크롤하면 걸음 수 대신 보폭이 늘어난다. */
const MAX_CADENCE = 2.3;

export interface WalkPose {
  /** 걸어온 거리(m) */
  dist: number;
  speed: number;
  bobX: number;
  bobY: number;
  roll: number;
  fovBoost: number;
}

export class Walker {
  private pos = new Spring(0, 0.75);
  private speed = 0;
  private phase = 0;
  private amount = 0;
  private t = 0;
  private fov = new Spring(0, 0.6);

  jump(dist: number) {
    this.pos.snap(dist);
    this.speed = 0;
  }

  /** @param motion 사용자가 고른 흔들림 세기 0~1 */
  update(target: number, dt: number, motion: number): WalkPose {
    this.t += dt;
    // 타임라인을 눌러 멀리 갈 때 숲을 수십 초 동안 지나치지 않도록 가까운 곳까지 바로 간다
    if (Math.abs(target - this.pos.value) > 160) this.pos.snap(target - Math.sign(target - this.pos.value) * 40);
    const before = this.pos.value;
    const dist = this.pos.step(target, dt);
    const v = Math.abs(dist - before) / Math.max(dt, 1e-4);
    this.speed = lerp(this.speed, v, 1 - Math.exp(-6 * dt));
    const cadence = Math.min(MAX_CADENCE, this.speed / 0.75);
    this.phase += cadence * Math.PI * dt; // 한 걸음 = π, 좌우 한 쌍 = 2π
    this.amount = lerp(this.amount, clamp(this.speed / 1.4, 0, 1), 1 - Math.exp(-5 * dt));
    const a = this.amount * motion;
    const breath = Math.sin(this.t * 1.5) * 0.006 * (1 - this.amount) * motion;
    return {
      dist,
      speed: this.speed,
      bobX: Math.sin(this.phase) * 0.022 * a,
      bobY: (0.5 - 0.5 * Math.cos(this.phase * 2)) * 0.042 * a + breath,
      roll: -Math.sin(this.phase) * 0.25 * (Math.PI / 180) * a,
      fovBoost: this.fov.step(clamp((this.speed - 3) * 0.5, 0, 9) * motion, dt),
    };
  }
}

/** 세로 화면에서도 좌우가 너무 좁아지지 않는 세로 시야각(도) */
export function baseFov(aspect: number): number {
  const minH = (46 * Math.PI) / 180;
  const v = 2 * Math.atan(Math.tan(minH / 2) / aspect);
  return clamp((v * 180) / Math.PI, 60, 78);
}
