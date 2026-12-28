// 보관함: 백업, 저장 공간, AI 모델, 휴지통, 설정
import { MODELS, allow, allowed, bytesOf, downloaded, removeModel, unavailable, type ModelInfo } from '../ai/models';
import { cancel } from '../ai/brain';
import { exportJson, exportZip, inspect, pick, restore, verifyStore, type RestoreMode, type Scope } from '../data/backup';
import { MIN_PASS, isLocked, lock, unlock } from '../data/crypt';
import { explain, getMeta, setMeta } from '../data/db';
import type { MigrationReport } from '../data/migrate';
import { memories, onChange, purge, putMemories, trashed } from '../data/repo';
import { autoDraw, setAutoDraw, setShowPlace, setTheme, showPlace, theme, type Theme } from '../data/settings';
import { askPersist, breakdown, dropOldViews, size, usage } from '../data/storage';
import type { MemoryRecord } from '../data/types';
import { prepareModel } from './consent';
import { awake, button, confirm, dialog, fmtDate, h, saveAs, toast } from './dom';
import { queue } from './drawing';
import { release, strip } from './photo';
import { runMigration } from './migration';
import type { View } from './view';

export function libraryView(): View {
  const root = h('main', { class: 'sheet library', tabIndex: -1 });
  const live = () => [...memories.values()].filter((m) => !m.deletedAt);

  /** 백업, 복원, 정리는 한 번에 하나만 한다 */
  let working = false;
  async function once(job: () => Promise<void>) {
    if (working) return toast('앞서 시작한 일이 끝난 뒤에 할 수 있습니다.');
    working = true;
    try {
      await job();
    } finally {
      working = false;
    }
  }

  async function draw() {
    const [u, last, report, models, parts] = await Promise.all([
      usage(), getMeta<number>('backupAt'), getMeta<MigrationReport>('migration'),
      Promise.all(MODELS.map(async (m) => ({ m, here: await downloaded(m.key).catch(() => false), why: await unavailable(m.key) }))),
      breakdown().catch(() => null),
    ]);
    const y = scrollY;
    release(root);
    const list = live();
    const years = [...new Set(list.map((m) => new Date(m.capturedAt).getFullYear()))].sort((a, b) => b - a);
    const albums = [...new Set(list.flatMap((m) => m.albums))].sort((a, b) => a.localeCompare(b, 'ko'));
    const scope = h('select', { 'aria-label': '백업할 범위' }, h('option', { value: '' }, `전체 (${list.length}개)`), years.map((x) => h('option', { value: `y${x}` }, `${x}년`)), albums.map((x) => h('option', { value: `a${x}` }, `앨범 ${x}`)));
    const get = (): Scope => (scope.value.startsWith('y') ? { year: Number(scope.value.slice(1)) } : scope.value ? { album: scope.value.slice(1) } : {});
    const file = h('input', { type: 'file', accept: '.zip,.dmbackup,application/zip', id: 'zip', class: 'sr', onchange: () => {
      const f = file.files?.[0];
      file.value = '';
      if (f) void once(() => openBackup(f));
    } });
    const bin = trashed();
    const kept = list.filter((m) => m.isArchived);

    root.replaceChildren(...([
      h('h1', {}, '보관함'),
      h('section', {}, h('h2', {}, '백업과 복원'),
        h('p', {}, '기억은 이 브라우저에만 있습니다. 브라우저 데이터를 지우거나 기기를 잃으면 함께 사라지니 백업 파일을 다른 곳에 보관하세요.'),
        h('p', { class: last ? 'mute' : 'warn' }, last ? `마지막 백업 ${fmtDate(last)}` : list.length ? '아직 백업한 적이 없습니다.' : '아직 담은 기억이 없습니다.'),
        list.length > 0 && h('div', { class: 'row' }, scope, button('원본까지 백업', () => void once(() => backup(get())), 'primary'), button('글 정보만 (JSON)', () => {
          if (!pick(get()).length) return toast('이 범위에 기억이 없습니다.');
          saveAs(exportJson(get()), 'digital-memory-metadata.json');
        })),
        h('div', { class: 'row' }, h('label', { class: 'btn', for: 'zip' }, '백업 파일에서 되살리기'), file),
        h('p', { class: 'mute' }, '백업에는 원본 사진이 들어 있어, 사진에 적힌 위치 정보도 함께 담깁니다. 다른 사람과 함께 쓰는 곳에 둘 파일은 암호로 잠그세요.')),
      h('section', {}, h('h2', {}, '저장 공간'),
        u.quota > 0 && h('meter', { min: 0, max: u.quota, value: u.used, high: u.quota * 0.85, 'aria-label': '저장 공간' }),
        h('p', {}, u.quota ? `${size(u.used)} 사용 중. 브라우저가 약 ${size(u.quota)}까지 허용합니다.` : '이 브라우저는 사용량을 알려 주지 않습니다.', u.quota > 0 && u.used / u.quota > 0.85 && h('b', { class: 'warn' }, ' 공간이 얼마 남지 않았습니다. 백업한 뒤 큰 영상이나 휴지통을 비우세요.')),
        parts && h('dl', { class: 'facts' }, ([['원본', parts.original], ['화면용 사진', parts.cache], ['AI 가 만든 것', parts.ai], ['3D 공간', parts.spaces], ['이 가운데 휴지통', parts.trash]] as const).filter(([, n]) => n > 0).flatMap(([k, n]) => [h('dt', {}, k), h('dd', {}, size(n))])),
        h('div', { class: 'row' }, h('span', { class: 'mute' }, u.persisted ? '브라우저가 이 저장소를 자동으로 지우지 않겠다고 허용했습니다.' : '공간이 모자라면 브라우저가 기억을 지울 수 있는 상태입니다.'), !u.persisted && button('지우지 않도록 요청', () => void askPersist().then((ok) => (toast(ok ? '브라우저가 허용했습니다.' : '브라우저가 허용하지 않았습니다. 사이트를 자주 쓰거나 즐겨찾기에 넣으면 허용될 수 있습니다.'), draw())), 'link')),
        h('div', { class: 'row' }, button('파일이 모두 있는지 확인', () => void verifyStore().then((r) => toast(r.missing.length ? `파일 ${r.media}개 중 ${r.missing.length}개의 원본이 없습니다: ${r.missing.slice(0, 3).map((a) => a.fileName).join(', ')}` : `파일 ${r.media}개의 원본이 모두 있습니다.`)), 'quiet'), parts !== null && parts.cache > 0 && button('오래된 화면용 사진 정리', () => void once(tidy), 'quiet'))),
      report && h('section', {}, h('h2', {}, '이전 버전의 기억'),
        h('p', {}, `이전 저장소의 기억 ${report.legacy}개 중 ${report.moved}개를 옮겼습니다. 이전 저장소는 지우지 않고 그대로 두었습니다.`),
        report.failed.length > 0 && h('div', {}, h('p', { class: 'warn' }, `옮기지 못한 기억이 ${report.failed.length}개 있습니다. ${report.failed[0]!.why}`), button('다시 옮기기', () => void runMigration().then(draw)))),
      h('section', {}, h('h2', {}, '이 기기에서 도는 AI'), h('p', {}, '모델을 받으면 이 브라우저 안에서만 계산합니다. 쓰지 않아도 다른 기능은 그대로입니다. 이용료는 없습니다.'),
        h('ul', { class: 'modellist' }, models.map(({ m, here, why }) => modelRow(m, here, why)))),
      h('section', {}, h('h2', {}, '화면'),
        h('div', { class: 'opts' },
          h('label', {}, '밝기', h('select', { onchange: (e: Event) => setTheme((e.target as HTMLSelectElement).value as Theme) }, ([['auto', '기기 설정 따르기'], ['light', '밝게'], ['dark', '어둡게']] as const).map(([v, t]) => h('option', { value: v, selected: theme() === v }, t)))),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: showPlace(), onchange: (e: Event) => setShowPlace((e.target as HTMLInputElement).checked) }), '장소와 좌표 보이기'))),
      h('section', {}, h('h2', {}, '주변 그리기'),
        h('p', {}, '사진의 줄인 그림을 Cloudflare 로 보내 AI 가 사진 바깥을 상상해 그립니다. 켜지 않으면 직접 누른 사진만 보냅니다. 하루 무료 한도 안에서만 그리고, 남은 사진은 다음 날 앱을 열었을 때 이어서 그립니다.'),
        h('div', { class: 'opts' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: autoDraw(), onchange: (e: Event) => setAutoDraw((e.target as HTMLInputElement).checked) }), '새로 담는 사진을 Cloudflare 로 보내 저절로 그리기')),
        queue.size > 0 && h('div', { class: 'row' }, h('span', { class: 'mute' }, `차례를 기다리는 사진 ${queue.size}장`), button('기다리는 사진 그리지 않기', () => (queue.clear(), void draw()), 'link'))),
      h('section', {}, h('h2', {}, '잠그기'), h('p', {}, '이 브라우저에서 나갑니다. 다음에 들어올 때 암호를 다시 묻습니다. 담은 기억은 그대로 남습니다.'),
        h('form', { method: 'post', action: '/api/door/out' }, h('button', { type: 'submit', class: 'btn' }, '잠그고 나가기'))),
      kept.length > 0 && h('section', {}, h('h2', {}, `따로 보관한 기억 ${kept.length}개`), strip(kept)),
      h('section', {}, h('h2', {}, `휴지통${bin.length ? ` ${bin.length}개` : ''}`), bin.length ? h('div', {}, h('p', { class: 'mute' }, '넣은 지 30일이 지나면 완전히 지워집니다.'), strip(bin), h('div', { class: 'row' }, button('모두 되살리기', () => void putMemories(bin.map(({ deletedAt: _, ...m }) => m as MemoryRecord)).then(() => toast('되살렸습니다.'))), button('휴지통 비우기', () => void emptyBin(bin), 'danger'))) : h('p', { class: 'mute' }, '비어 있습니다.')),
    ].filter(Boolean) as Node[]));
    scrollTo(0, y);
  }

  function modelRow(m: ModelInfo, here: boolean, why: string | null) {
    const walk = m.key === 'depth' || m.key === 'segment';
    return h('li', {}, h('div', {}, h('b', {}, m.name), h('small', {}, size(bytesOf(m.key)))), h('p', {}, m.note), h('p', { class: 'mute' }, h('a', { href: m.url, target: '_blank', rel: 'noreferrer' }, m.id.split('/')[1]!), ` · ${m.license}`),
      why ? h('p', { class: 'mute' }, why) : h('div', { class: 'row' }, h('span', { class: here ? 'ok' : 'mute' }, here ? (allowed(m.key) || walk ? '받아 둠, 켜짐' : '받아 둠, 꺼짐') : '받지 않음'),
        !walk && !allowed(m.key) && button(here ? '켜기' : '받기', () => void prepareModel(m.key).then((ok) => (ok && toast(`${m.name} 모델을 쓸 수 있습니다.`), draw())), 'link'),
        !walk && here && allowed(m.key) && button('끄기', () => (allow(m.key, false), void draw()), 'link'),
        here && button('모델 지우기', () => void removeModel(m.key).then(() => (cancel(), toast(`${m.name} 모델을 지웠습니다. 기억은 그대로입니다.`), draw())), 'link')));
  }

  async function tidy() {
    if (!(await confirm('오래된 화면용 사진 정리', '반년 넘게 열지 않은 사진의 화면용 사본을 지웁니다. 원본, 목록에 쓰는 작은 사진, 글은 그대로입니다. 다음에 볼 때는 원본을 바로 읽어 조금 늦게 뜰 수 있습니다.', '정리하기', false))) return;
    try {
      const r = await awake(dropOldViews());
      toast(r.count ? `화면용 사진 ${r.count}장, ${size(r.bytes)}를 정리했습니다.` : '정리할 만큼 오래된 화면용 사진이 없습니다.');
      void draw();
    } catch (e) {
      toast(`정리하지 못했습니다: ${explain(e)}`);
    }
  }

  /** 백업에 무엇을 담고 암호로 잠글지 묻는다. 그만두면 null */
  async function askBackup(): Promise<{ ai: boolean; pass: string } | null> {
    const ai = h('input', { type: 'checkbox', checked: true });
    const on = h('input', { type: 'checkbox', onchange: () => ((box.hidden = !on.checked), on.checked && p1.focus()) });
    const p1 = h('input', { type: 'password', autocomplete: 'new-password', minLength: MIN_PASS });
    const p2 = h('input', { type: 'password', autocomplete: 'new-password' });
    const bad = h('p', { class: 'warn', role: 'alert', hidden: true });
    const box = h('div', { class: 'editform', hidden: true }, h('label', {}, `백업 암호 (${MIN_PASS}자 이상)`, p1), h('label', {}, '한 번 더', p2), h('p', { class: 'warn' }, '암호는 어디에도 저장하지 않습니다. 잊으면 이 백업 파일은 누구도 열 수 없습니다.'));
    const ok = await dialog('원본까지 백업', (close) => [h('form', { onsubmit: (e: Event) => {
      e.preventDefault();
      const why = !on.checked ? '' : p1.value.length < MIN_PASS ? `암호를 ${MIN_PASS}자 이상 적어 주세요.` : p1.value !== p2.value ? '두 암호가 다릅니다.' : '';
      bad.textContent = why;
      bad.hidden = !why;
      if (!why) close('ok');
    } },
      h('label', { class: 'check' }, ai, 'AI 가 그린 풍경과 사진 분석도 담기'),
      h('label', { class: 'check' }, on, '암호로 잠그기'), box, bad,
      h('div', { class: 'row end' }, button('취소', () => close()), h('button', { class: 'btn primary' }, '백업 만들기')))]);
    return ok === 'ok' ? { ai: ai.checked, pass: on.checked ? p1.value : '' } : null;
  }
  async function backup(s: Scope) {
    if (!pick(s).length) return toast('이 범위에 기억이 없습니다.');
    const o = await askBackup();
    if (!o) return;
    try {
      const r = await awake((async () => {
        const z = await exportZip(s, (t) => toast(t, { stay: true }), { ai: o.ai });
        if (!o.pass) return z;
        return { ...z, name: z.name.replace(/\.zip$/, '.dmbackup'), blob: await lock(z.blob, o.pass, (p) => toast(`암호로 잠그는 중 ${Math.round(p * 100)}%`, { stay: true })) };
      })());
      saveAs(r.blob, r.name);
      if (!s.year && !s.album) await setMeta('backupAt', Date.now());
      toast(`기억 ${r.counts.memories}개, 파일 ${r.counts.media}개를 ${size(r.blob.size)} ${o.pass ? '잠긴 파일' : 'ZIP'}로 만들었습니다. 내려받기가 끝났는지 확인하세요.`);
      void draw();
    } catch (e) {
      toast(`백업하지 못했습니다: ${explain(e)}`);
    }
  }
  /** 잠긴 백업이면 암호를 물어 푼다. 그만두면 null */
  async function open(f: File): Promise<Blob | null> {
    if (!(await isLocked(f))) return f;
    const input = h('input', { type: 'password', autocomplete: 'off', required: true, 'aria-label': '백업 암호' });
    const ok = await dialog('잠긴 백업 파일', (close) => [h('form', { onsubmit: (e: Event) => (e.preventDefault(), close('ok')) }, h('p', {}, '백업할 때 정한 암호를 적어 주세요.'), input, h('div', { class: 'row end' }, button('취소', () => close()), h('button', { class: 'btn primary' }, '열기')))]);
    return ok === 'ok' ? awake(unlock(f, input.value, (p) => toast(`잠긴 백업을 여는 중 ${Math.round(p * 100)}%`, { stay: true }))) : null;
  }
  async function openBackup(f: File) {
    try {
      const file = await open(f);
      if (!file) return;
      const p = await awake(inspect(file, (t) => toast(t, { stay: true })));
      const c = p.manifest.counts;
      let mode = 'merge' as RestoreMode;
      toast('파일이 모두 온전합니다.');
      const way = (v: RestoreMode, title: string, note: string) => h('label', { class: 'check wide' }, h('input', { type: 'radio', name: 'mode', checked: v === mode, onchange: () => (mode = v) }), h('span', {}, title, h('small', { class: 'mute' }, note)));
      const r = await dialog('백업 파일 미리보기', (close) => [
        h('dl', { class: 'facts' }, [['만든 날', fmtDate(Date.parse(p.manifest.exportedAt) || Date.now())], ['담긴 것', `기억 ${c.memories}개, 파일 ${c.media}개${p.manifest.spaces.length ? `, 3D 공간 ${p.manifest.spaces.length}개` : ''}${p.manifest.groups?.length ? `, 묶음 ${p.manifest.groups.length}개` : ''} (${size(p.bytes)})`], ['기간', p.years ? (p.years[0] === p.years[1] ? `${p.years[0]}년` : `${p.years[0]}~${p.years[1]}년`) : '없음'], ['새로 들어올 기억', `${p.fresh.length}개`], ['이미 있는 기억', `${p.existing.length}개${p.binned.length ? ` (휴지통에 ${p.binned.length}개)` : ''}`]].flatMap(([k, v]) => [h('dt', {}, k!), h('dd', {}, v!)])),
        p.fresh.length > 0 && h('p', { class: 'mute' }, [...p.fresh].slice(0, 5).map((m) => m.title || fmtDate(m.capturedAt)).join(', ') + (p.fresh.length > 5 ? ' 등' : '')),
        way('merge', '없는 기억만 더하기', '지금 있는 기억은 건드리지 않습니다.'),
        p.newer.length > 0 && way('update', `더하고, 백업이 더 새로운 ${p.newer.length}개는 바꾸기`, '바뀌기 전 글은 수정 이력에 남습니다.'),
        way('replace', '백업 내용에 맞추기', `글을 백업 때로 되돌리고, 백업에 없는 기억 ${p.missing.length}개는 휴지통으로 옮깁니다. 30일 안에 되살릴 수 있습니다.`),
        h('div', { class: 'row end' }, button('취소', () => close()), button('되살리기', () => close('ok'), 'primary')),
      ]);
      if (r !== 'ok') return;
      if (mode === 'replace' && p.missing.length && !(await confirm('백업 내용에 맞추기', `백업에 없는 기억 ${p.missing.length}개를 휴지통으로 옮깁니다. 30일이 지나면 완전히 지워집니다.`, '맞추기'))) return;
      const done = await awake(restore(p, mode, (t) => toast(t, { stay: true })));
      toast([done.added && `기억 ${done.added}개를 되살렸습니다.`, done.verified ? `원본 ${done.verified}개가 백업과 같은지 확인했습니다.` : '더할 기억이 없었습니다.', done.updated && `${done.updated}개는 백업 내용으로 바꿨습니다.`, done.binned && `${done.binned}개는 휴지통으로 옮겼습니다.`, done.spaces && `3D 공간 ${done.spaces}개도 되살렸습니다.`].filter(Boolean).join(' '));
      void draw();
    } catch (e) {
      toast(`되살리지 못했습니다: ${explain(e)} 지금 있던 기억은 그대로입니다.`);
      void draw();
    }
  }
  async function emptyBin(l: MemoryRecord[]) {
    if (await confirm('휴지통 비우기', `기억 ${l.length}개와 원본 파일을 이 브라우저에서 지웁니다. 되돌릴 수 없습니다.`, '완전히 지우기')) {
      await purge(l.map((m) => m.id));
      toast('휴지통을 비웠습니다.');
    }
  }
  let off = () => {};
  return { el: root, title: '보관함', mounted: () => (void draw(), (off = onChange(() => void draw()))), destroy: () => (off(), release(root)) };
}
