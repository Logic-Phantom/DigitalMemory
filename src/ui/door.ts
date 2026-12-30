// 암호 화면. 문 앞 방을 3D 로 그리고, 암호가 맞으면 페이지를 넘기지 않고 그 자리에서 앱을 불러와 문을 연다.
// 암호를 넣지 않은 사람도 받는 파일이므로 앱의 기능이나 기억에 관한 것은 넣지 않는다(worker/door.ts).
import * as THREE from 'three';
import { Baker } from '../engine/bake';
import { DAY, Foyer, GLARE, stand } from '../engine/foyer';
import { DOOR } from '../engine/hang';
import { Door, plane } from '../engine/joinery';
import { makeMatter } from '../engine/matter';
import { Spring, clamp, smoothstep } from '../engine/spring';
import { Bin, Stage } from '../engine/stage';
import { Walker } from '../engine/stroll';
import type { Doorway } from './doorway';

const front = document.querySelector<HTMLElement>('.d-front')!;
const canvas = front.querySelector('canvas')!;
const form = front.querySelector('form')!;
const note = document.getElementById('note')!;
const input = form.elements.namedItem('code') as HTMLInputElement;
const button = form.querySelector('button')!;
const texts: Record<string, string> = { wrong: '암호가 맞지 않습니다.', many: '너무 여러 번 틀렸습니다. 내일 오전 9시 뒤에 다시 해 주세요.', error: '암호를 확인하지 못했습니다. 잠시 뒤 다시 해 주세요.' };
const cls = document.body.classList;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** 문 앞 방의 장면 */
class Scene {
  private stage = new Stage(canvas);
  private bin = new Bin();
  private baker = new Baker(this.stage.renderer);
  private matter = makeMatter(this.stage.renderer);
  private foyer = new Foyer(this.baker, this.matter);
  private door = new Door(this.bin, this.matter);
  private env: ReturnType<Stage['capture']>;
  private walker = new Walker();
  private l = new Spring(0, 1.7);
  private r = new Spring(0, 1.85);
  private look = { x: 0, y: 0, tx: 0, ty: 0 };
  private glow = new Spring(0.45, 0.9);
  private lit = 0.45;
  private t = -1;
  private far = 1;
  private shift = { x: 0, y: 0 };
  private raf = 0;
  private last = 0;
  private over = () => {};
  private ctl = new AbortController();

  constructor() {
    const { world } = this.stage;
    // 닫힌 문 틈으로 보이는 저편의 빛
    const light = new THREE.Mesh(this.bin.own(plane(3.4, 3.2)), this.bin.own(new THREE.MeshBasicMaterial({ color: DAY.clone().multiplyScalar(1.3) })));
    light.position.set(0, 1.5, -1.6);
    world.add(this.foyer.group, this.door.group, light);
    this.env = this.stage.capture(new THREE.Vector3(0.4, 1.6, 3.4));
    this.door.light(this.env.env, 1);
    this.door.wash(this.foyer.lamps);
    this.stage.exposure = GLARE;
    this.resize();
    const o = { signal: this.ctl.signal };
    addEventListener('resize', () => this.resize(), o);
    canvas.addEventListener('webglcontextlost', (e) => (e.preventDefault(), canvas.classList.remove('on')), o);
    // 마우스를 따라 고개를 조금 움직여 문과 벽의 깊이가 보인다
    if (!calm && matchMedia('(pointer: fine)').matches)
      addEventListener('pointermove', (e) => {
        if (this.t >= 0) return;
        this.look.tx = (e.clientX / innerWidth - 0.5) * 2;
        this.look.ty = (e.clientY / innerHeight - 0.5) * 2;
        this.wake();
      }, o);
    this.wake();
  }
  private resize() {
    const [w, h] = [innerWidth, innerHeight];
    this.stage.resize(w, h);
    const s = stand(w / h);
    this.far = s.z;
    this.shift = s.shift;
    this.walker.place({ x: 0, z: s.z, yaw: 0, y: s.y });
    this.stage.shift = s.shift;
    this.stage.aim();
    // 암호판을 문 오른쪽 벽에 붙인다
    const c = this.stage.camera;
    c.position.set(0, s.y, s.z);
    c.rotation.set(0, 0, 0);
    c.updateMatrixWorld();
    const p = new THREE.Vector3(DOOR.width / 2 + 0.44, 1.98, DOOR.thick).project(c);
    const { offsetWidth: pw, offsetHeight: ph } = front.querySelector<HTMLElement>('.d-panel')!;
    front.style.setProperty('--x', `${Math.round(Math.min(w - pw - 16, ((p.x + 1) / 2) * w))}px`);
    front.style.setProperty('--y', `${Math.round(Math.max(14, Math.min(h - ph - 20, ((1 - p.y) / 2) * h)))}px`);
    this.wake();
  }
  private wake() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  /** 암호가 맞았다. 고개를 바로 하고 저편에 불이 켜진다 */
  greet() {
    Object.assign(this.look, { tx: 0, ty: 0 });
    this.lit = 1;
    this.t = Math.max(this.t, 0);
    this.go = false;
    this.wake();
  }
  private go = false;
  /** 전시실이 이어받지 않을 때 스스로 문을 열고 빛 속으로 들어간다 */
  leave(): Promise<void> {
    this.t = 0;
    this.go = true;
    this.wake();
    return new Promise((ok) => (this.over = ok));
  }
  get steady() {
    return Math.hypot(this.look.x, this.look.y) < 0.004 && this.glow.value > 0.98;
  }
  private tick = (now: number) => {
    this.raf = 0;
    const dt = clamp((now - this.last) / 1000, 0.001, 0.05);
    this.last = now;
    const k = 1 - Math.exp(-dt * 5);
    this.look.x += (this.look.tx - this.look.x) * k;
    this.look.y += (this.look.ty - this.look.y) * k;
    let busy = Math.hypot(this.look.tx - this.look.x, this.look.ty - this.look.y) > 0.002;
    if (this.glow.value !== this.lit) {
      this.glow.step(this.lit, dt);
      if (Math.abs(this.glow.value - this.lit) < 0.003) this.glow.snap(this.lit);
      busy = true;
    }
    if (this.go) {
      busy = true;
      this.t += dt;
      const want = this.t > 0.5 ? 1.52 : this.t > 0.12 ? 0.012 : 0;
      this.door.set(this.l.step(want, dt), this.r.step(want, dt));
      if (this.t > 1.15 && !this.walker.walking && this.walker.z > 0.5) this.walker.go({ points: [{ x: 0, z: -1.2 }], yaw: 0, pitch: 0, y: 1.56, pace: 1.8, dive: true });
      this.walker.tick(dt, (p) => p);
      const gone = clamp(1 - this.walker.z / this.far, 0, 1);
      const s = 1 - smoothstep(0, 0.62, gone);
      this.stage.shift = { x: this.shift.x * s, y: this.shift.y * s };
      this.stage.aim();
      this.stage.white = smoothstep(0.55, 0.96, gone);
      this.door.light(this.env.env, 1 + 0.5 * clamp(this.l.value / 1.52, 0, 1));
      if (gone > 0.97) this.over();
    }
    this.foyer.leak(this.l.value, this.r.value, DAY.clone().multiplyScalar(this.glow.value), this.door.group.position);
    this.door.gap(this.glow.value * (1 - smoothstep(0, 0.2, this.l.value)));
    const c = this.stage.camera;
    const e = this.walker.eye;
    c.position.set(e.x + this.look.x * 0.09, e.y - this.look.y * 0.045, e.z);
    c.rotation.set(e.pitch - this.look.y * 0.006, e.yaw - this.look.x * 0.013, e.roll, 'YXZ');
    this.stage.render();
    canvas.classList.add('on');
    if (busy) this.raf = requestAnimationFrame(this.tick);
  };
  dispose() {
    cancelAnimationFrame(this.raf);
    this.raf = 1;
    this.ctl.abort();
    this.foyer.dispose();
    this.bin.empty();
    this.env.dispose();
    this.matter.dispose();
    this.baker.dispose();
    this.stage.dispose();
  }
}

let scene: Scene | null = null;
try {
  scene = new Scene();
} catch (e) {
  // 3D 가 없어도 암호는 넣을 수 있다
  console.warn('[digital-memory] 문 앞 방을 그리지 못함', e);
}

if (note.textContent!.trim()) cls.add('no');
input.addEventListener('input', () => cls.remove('no'));
// 뒤로 가기로 돌아왔을 때 열린 채로 멈춰 있지 않게 한다
addEventListener('pageshow', (e) => e.persisted && location.reload());
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  note.textContent = '';
  cls.remove('no');
  let app = '';
  try {
    const r = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form) as unknown as Record<string, string>) });
    const why = new URL(r.url).searchParams.get('door');
    // 개발 서버에는 암호가 없다. 문 여는 장면만 볼 수 있게 그냥 연다
    if (import.meta.env.DEV) app = await (await fetch('/', { headers: { accept: 'text/html' } })).text();
    else if (why || !r.ok) throw new Error(why ?? 'error');
    else app = await r.text();
  } catch (err) {
    button.disabled = false;
    note.textContent = texts[(err as Error).message] ?? texts.error!;
    void document.body.offsetWidth;
    cls.add('no');
    input.select();
    input.focus();
    return;
  }
  input.blur();
  await open(app);
});

/** 앱을 이 페이지 안으로 불러온다. 한 단계라도 어긋나면 그냥 새로 연다 */
async function open(html: string) {
  const reload = () => location.replace(`/${location.hash}`);
  const s = scene;
  if (!s || calm) return reload();
  cls.add('open', 'arriving');
  s.greet();
  let left = false;
  const clear = async (slow: boolean) => {
    if (left) return;
    left = true;
    front.classList.add('gone');
    front.classList.toggle('slow', slow);
    await wait(slow ? 720 : 200);
    front.remove();
    s.dispose();
    cls.remove('door', 'open');
  };
  const door: Doorway = {
    handover: async () => {
      // 고개를 바로 하고 불이 다 켜진 뒤라야 두 그림이 똑같다
      for (let i = 0; i < 40 && !s.steady; i++) await wait(40);
      await clear(false);
    },
    through: async () => {
      await Promise.race([s.leave(), wait(6000)]);
      cls.remove('arriving');
      await clear(true);
    },
  };
  window.dmDoor = door;
  history.replaceState(null, '', `/${location.hash}`);
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const code = [...doc.querySelectorAll<HTMLScriptElement>('script[type=module][src]')].map((x) => x.getAttribute('src')!);
    if (!code.length) return reload();
    await Promise.all([...doc.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map((x) => new Promise<void>((ok, no) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = x.getAttribute('href')!;
      l.onload = () => ok();
      l.onerror = () => no(new Error('스타일을 받지 못함'));
      document.head.append(l);
    })));
    for (const src of code) await import(/* @vite-ignore */ new URL(src, location.origin).href);
  } catch (e) {
    console.warn('[digital-memory] 앱을 이어서 열지 못해 새로 엽니다', e);
    return reload();
  }
  // 앱이 문을 이어받지 못하면 갇혀 있지 않게 한다
  await wait(15000);
  if (!left) reload();
}
