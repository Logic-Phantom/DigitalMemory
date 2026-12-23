// AI 모델을 받기 전에 크기와 라이선스를 알리고 동의를 받는다
import { loadModel } from '../ai/brain';
import { allow, allowed, bytesOf, downloaded, model, unavailable, type ModelKey } from '../ai/models';
import { size } from '../data/storage';
import { button, dialog, h, hideToast, toast } from './dom';

export const loadingText = (k: ModelKey, p: number) => (p < 1 ? `${model(k).name} 모델을 준비하는 중 ${Math.round(p * 100)}%` : '모델을 여는 중');

/** 쓸 수 있으면 true. 처음이면 묻고, 받을 수 없으면 이유를 알린다 */
export async function ensureModels(keys: ModelKey[]): Promise<boolean> {
  for (const k of keys) {
    const why = await unavailable(k);
    if (why) return toast(why), false;
  }
  if (keys.every(allowed)) return true;
  const here = await Promise.all(keys.map(downloaded));
  const total = keys.reduce((n, k, i) => n + (here[i] ? 0 : bytesOf(k)), 0);
  const r = await dialog('AI 모델 받기', (close) => [
    h('p', { class: 'body' }, total ? `처음 한 번 ${size(total)}를 내려받습니다. 데이터 요금이 드는 연결이라면 와이파이에서 받으세요.` : '이미 받아 둔 모델을 다시 켭니다.'),
    h('dl', { class: 'models' }, keys.flatMap((k) => [h('dt', {}, model(k).name, h('small', {}, size(bytesOf(k)))), h('dd', {}, model(k).note, h('br'), h('a', { href: model(k).url, target: '_blank', rel: 'noreferrer' }, `${model(k).id.split('/')[1]}, ${model(k).license}`))])),
    h('p', { class: 'mute' }, '계산은 이 기기에서 합니다. 사진, 글, 음성은 밖으로 보내지 않습니다. 보관함에서 언제든 지울 수 있습니다.'),
    h('div', { class: 'row end' }, button('나중에', () => close()), button(total ? '받고 켜기' : '켜기', () => close('ok'), 'primary')),
  ]);
  if (r !== 'ok') return false;
  keys.forEach((k) => allow(k, true));
  return true;
}
/** 동의를 받고 모델까지 연다 */
export async function prepareModel(k: ModelKey): Promise<boolean> {
  if (!(await ensureModels([k]))) return false;
  try {
    await loadModel(k, { loading: (p) => toast(loadingText(k, p), { stay: true }) });
    hideToast();
    return true;
  } catch (e) {
    console.error('[digital-memory] 모델 준비 실패', e);
    allow(k, false);
    toast('AI 모델을 준비하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 다른 기능은 그대로 쓸 수 있습니다.');
    return false;
  }
}
