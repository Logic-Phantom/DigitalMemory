// 주변 그리기 차례표. 담은 사진을 한 장씩 그리고, 오늘 한도가 끝나면 다음 날로 미룬다. 앱을 닫아도 순서는 남는다.
export interface Turn {
  id: string;
  tries: number;
}
export interface Deps {
  load(): Turn[];
  save(l: Turn[]): void;
  /** 그릴 수 있고 아직 그리지 않은 사진인가 */
  needed(id: string): Promise<boolean>;
  /** 오늘 더 그릴 수 있는 장수 */
  left(): Promise<number>;
  /** @returns 그리는 사이 필요 없어졌으면 false */
  draw(id: string, step: (t: string) => void): Promise<boolean>;
  /** 하다 만 그림이 메모리에 남아 있는가 */
  begun(id: string): boolean;
  done(id: string): void;
  failed(id: string, e: unknown): void;
  /** 잠시 뒤 또는 한도가 다시 찬 뒤에 run 을 부른다 */
  later(when: 'soon' | 'tomorrow'): void;
}
const code = (e: unknown) => (e as { code?: string } | null)?.code;
/** 도중에 앱이 닫혀 처음부터 다시 그리는 일이 한도를 계속 쓰지 않게 막는다 */
const TRIES = 2;

export class Queue {
  private running = false;
  private now: { id: string; text: string } | null = null;
  private waiting: '' | 'soon' | 'tomorrow' = '';
  private heard = new Set<() => void>();
  constructor(private d: Deps) {}

  listen(f: () => void) {
    this.heard.add(f);
    return () => void this.heard.delete(f);
  }
  tell = () => this.heard.forEach((f) => f());
  get size() {
    return this.d.load().length;
  }
  /** 화면에 보일 상태. 차례표에 없으면 빈 글자 */
  state(id: string): string {
    if (this.now?.id === id) return this.now.text;
    if (!this.d.load().some((t) => t.id === id)) return '';
    return this.waiting === 'tomorrow' ? '오늘 무료 한도를 다 써서 내일 오전 9시 뒤에 그립니다' : this.waiting ? '연결을 기다렸다가 그립니다' : '차례가 되면 주변을 그립니다';
  }
  put(ids: string[], first = false) {
    const old = this.d.load().filter((t) => !(first && ids.includes(t.id)));
    const fresh = ids.filter((id) => !old.some((t) => t.id === id)).map((id) => ({ id, tries: 0 }));
    // 이미 그리고 있는 것은 맨 앞에 둔다
    const at = first ? (old[0] && old[0].id === this.now?.id ? 1 : 0) : old.length;
    this.d.save([...old.slice(0, at), ...fresh, ...old.slice(at)]);
    this.tell();
  }
  clear() {
    this.d.save(this.d.load().filter((t) => t.id === this.now?.id));
    this.tell();
  }
  private drop(id: string) {
    this.d.save(this.d.load().filter((t) => t.id !== id));
  }
  private count(id: string, n: number) {
    this.d.save(this.d.load().map((t) => (t.id === id ? { id, tries: t.tries + n } : t)));
  }
  private wait(when: 'soon' | 'tomorrow') {
    this.waiting = when;
    this.d.later(when);
  }
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.waiting = '';
    try {
      for (let t = this.d.load()[0]; t; t = this.d.load()[0]) {
        const { id } = t;
        const begun = this.d.begun(id);
        if (!(await this.d.needed(id)) || (t.tries >= TRIES && !begun)) {
          this.drop(id);
          continue;
        }
        let paid = false;
        try {
          // 끝까지 그릴 만큼 남지 않았으면 시작하지 않는다
          if (!begun && (await this.d.left()) < 1) return this.wait('tomorrow');
          this.count(id, 1);
          paid = true;
          this.now = { id, text: '주변을 그리는 중' };
          this.tell();
          const ok = await this.d.draw(id, (text) => {
            this.now = { id, text };
            this.tell();
          });
          this.drop(id);
          this.now = null;
          if (ok) this.d.done(id);
        } catch (e) {
          this.now = null;
          if (code(e) === 'daily_limit') {
            if (paid) this.count(id, -1);
            return this.wait('tomorrow');
          }
          // 한도를 쓰기 전에 끊긴 것은 잠시 뒤 다시 해 본다
          if (code(e) === 'offline' && !paid) return this.wait('soon');
          // 저절로 다시 부르지 않는다. 사진 속에서 직접 이어 그릴 수 있다
          this.drop(id);
          this.d.failed(id, e);
          // 암호나 설정 문제면 다음 사진도 마찬가지다
          if (code(e) === 'locked' || code(e) === 'not_configured') return;
        }
        this.tell();
      }
    } finally {
      this.running = false;
      this.tell();
    }
  }
}
