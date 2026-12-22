// 감쇠 스프링. 닫힌 해(closed form)로 계산해서 프레임 간격이 흔들려도 발산하지 않는다.

/** 지나침(오버슈트) 비율을 만드는 감쇠비. 5% → 약 0.69 */
export function dampingForOvershoot(overshoot: number): number {
  if (overshoot <= 0) return 1;
  const l = Math.log(overshoot);
  return -l / Math.sqrt(Math.PI ** 2 + l * l);
}

export class Spring {
  velocity = 0;
  constructor(
    public value = 0,
    /** 목표에 처음 닿기까지 걸리는 대략의 시간(초) */
    public response = 0.3,
    public damping = 1,
  ) {}

  step(target: number, dt: number): number {
    const w = this.damping < 1 ? (Math.PI - Math.acos(this.damping)) / (this.response * Math.sqrt(1 - this.damping ** 2)) : 4 / this.response;
    const x = this.value - target;
    const v = this.velocity;
    if (this.damping < 1) {
      const z = this.damping;
      const wd = w * Math.sqrt(1 - z * z);
      const e = Math.exp(-z * w * dt);
      const c = Math.cos(wd * dt);
      const s = Math.sin(wd * dt);
      const b = (v + z * w * x) / wd;
      this.value = target + e * (x * c + b * s);
      this.velocity = e * (v * c - (z * w * b + wd * x) * s);
    } else {
      const e = Math.exp(-w * dt);
      const b = v + w * x;
      this.value = target + (x + b * dt) * e;
      this.velocity = (v - w * b * dt) * e;
    }
    return this.value;
  }

  snap(v: number) {
    this.value = v;
    this.velocity = 0;
  }
}

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** 시드가 같으면 늘 같은 숲이 나오는 난수 */
export function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
