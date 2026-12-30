// 암호 화면(door.ts)이 앱에 넘겨주는 것. 앱은 이것으로 문을 열고 암호 화면을 걷는다.
export interface Doorway {
  /** 전시실이 문 앞의 같은 장면을 그렸을 때. 암호 화면을 걷는다 */
  handover(): Promise<void>;
  /** 전시실이 아닌 화면으로 들어갈 때. 문이 열리고 빛 속으로 들어가 그 화면이 나타난다 */
  through(): Promise<void>;
}
declare global {
  interface Window {
    dmDoor?: Doorway;
  }
}
/** 한 번만 쓴다 */
export function takeDoor(): Doorway | null {
  const d = window.dmDoor ?? null;
  delete window.dmDoor;
  return d;
}
