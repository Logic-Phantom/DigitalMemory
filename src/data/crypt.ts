// 백업 파일 암호화. PBKDF2 로 암호에서 키를 만들고 AES-GCM 으로 4MB 씩 나눠 잠근다.
// 암호와 키는 어디에도 저장하지 않는다. 암호를 잊으면 누구도 열 수 없다.
const MAGIC = 'DMBK1';
export const ROUNDS = 600_000;
const CHUNK = 4 * 1024 * 1024;
const TAG = 16;
/** 표식 5 + 반복 횟수 4 + 소금 16 + 조각 번호 앞에 붙는 값 8 */
const HEAD = 33;
export const MIN_PASS = 8;
const enc = new TextEncoder();

async function keyOf(pass: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** 조각의 순서와 마지막 여부까지 묶어, 조각을 빼거나 바꾸면 열리지 않게 한다 */
function params(head: Uint8Array<ArrayBuffer>, i: number, last: boolean) {
  const iv = new Uint8Array(12);
  iv.set(head.subarray(25, 33));
  new DataView(iv.buffer).setUint32(8, i);
  const aad = new Uint8Array(HEAD + 1);
  aad.set(head);
  aad[HEAD] = last ? 1 : 0;
  return { name: 'AES-GCM', iv, additionalData: aad };
}

export async function isLocked(b: Blob): Promise<boolean> {
  return (await b.slice(0, MAGIC.length).text()) === MAGIC;
}

export async function lock(b: Blob, pass: string, say: (p: number) => void = () => {}, rounds = ROUNDS): Promise<Blob> {
  if (pass.length < MIN_PASS) throw new Error(`백업 암호는 ${MIN_PASS}자 이상이어야 합니다`);
  const head = crypto.getRandomValues(new Uint8Array(HEAD));
  head.set(enc.encode(MAGIC));
  new DataView(head.buffer).setUint32(5, rounds);
  const key = await keyOf(pass, head.slice(9, 25), rounds);
  const n = Math.max(1, Math.ceil(b.size / CHUNK));
  const out: BlobPart[] = [head];
  for (let i = 0; i < n; i++) {
    // 조각마다 Blob 으로 넘겨 큰 백업도 메모리에 다 올리지 않는다
    out.push(new Blob([await crypto.subtle.encrypt(params(head, i, i === n - 1), key, await b.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer())]));
    say((i + 1) / n);
  }
  return new Blob(out, { type: 'application/octet-stream' });
}

export async function unlock(b: Blob, pass: string, say: (p: number) => void = () => {}): Promise<Blob> {
  const head = new Uint8Array(await b.slice(0, HEAD).arrayBuffer());
  if (head.length < HEAD || !(await isLocked(b))) throw new Error('암호로 잠근 백업 파일이 아닙니다');
  const rounds = new DataView(head.buffer).getUint32(5);
  // 손댄 파일이 아주 큰 반복 횟수로 브라우저를 멈추게 하지 못하게 한다
  if (rounds < 1 || rounds > 5_000_000) throw new Error('손상된 백업 파일입니다');
  const key = await keyOf(pass, head.slice(9, 25), rounds);
  const size = CHUNK + TAG;
  const n = Math.max(1, Math.ceil((b.size - HEAD) / size));
  const out: Blob[] = [];
  for (let i = 0; i < n; i++) {
    const part = await b.slice(HEAD + i * size, HEAD + (i + 1) * size).arrayBuffer();
    const plain = await crypto.subtle.decrypt(params(head, i, i === n - 1), key, part).catch(() => {
      throw new Error(i ? '백업 파일이 손상됐습니다' : '암호가 맞지 않거나 파일이 손상됐습니다');
    });
    out.push(new Blob([plain]));
    say((i + 1) / n);
  }
  return new Blob(out, { type: 'application/zip' });
}
