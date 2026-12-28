// 기억에게 묻기: 저장된 기억만 근거로 답한다
import { cancel } from '../ai/brain';
import { indexTexts, looksOf, meaningOf, pendingText, readPhotos, similarity, loadVectors, unread } from '../ai/semantic';
import { summarize } from '../ai/summary';
import { allowed, unavailable } from '../ai/models';
import { explain } from '../data/db';
import { josa, parseQuery, without, type Query } from '../data/query';
import { forgetRecent, keyOf, mark, marksOf, recent, remember, saved, toggleSaved, type Marks } from '../data/recall';
import { active, mediaOf } from '../data/repo';
import { countPlaces, daysOf, digest, passes, photosIn, related, revisit, search, tally, visitsOf, type Digest, type Hit } from '../data/search';
import { showPlace } from '../data/settings';
import type { MemoryRecord } from '../data/types';
import { loadingText, prepareModel } from './consent';
import { awake, button, fmtDate, h, hideToast, icon, toast } from './dom';
import { nameOf, release, strip, tile } from './photo';
import type { View } from './view';

const link = (m: MemoryRecord) => h('a', { href: `#/m/${m.id}` }, nameOf(m));

export function searchView(first: string): View {
  const root = h('main', { class: 'sheet search', tabIndex: -1 });
  const input = h('input', { type: 'search', id: 'q', value: first, placeholder: '작년 여름에 바다 갔던 사진', 'aria-label': '기억 찾기', enterKeyHint: 'search', autocomplete: 'off' });
  const out = h('div', { class: 'answer', 'aria-live': 'polite' });
  const mode = h('div', { class: 'mode' });
  let run = 0;
  /** 화면에서 뺀 조건. 새로 물으면 비운다 */
  let dropped: string[] = [];
  let fixing = false;
  let reading = false;
  let stop = false;

  /** 저장된 기억에서 실제로 답이 나오는 질문만 권한다 */
  function examples(): HTMLElement {
    const all = active();
    if (!all.length) return h('p', { class: 'none' }, '아직 담은 기억이 없어 찾을 것이 없습니다.');
    const years = [...new Set(all.map((m) => new Date(m.capturedAt).getFullYear()))].sort();
    const place = showPlace() ? countPlaces(all)[0]?.place : undefined;
    const person = all.find((m) => m.people.length)?.people[0];
    const ex = [`${years.at(-1)}년 기억을 정리해줘`, years.length > 1 && `${years[0]}년에 찍은 사진`, place && `${place}에서 찍은 사진`, place && '가장 많이 간 곳은 어디야?', years.length > 1 && '사진을 가장 많이 찍은 연도는?', person && `${josa(person, '과', '와')} 함께한 기억`, '다시 볼 만한 기억을 추천해줘'].filter((x): x is string => Boolean(x));
    const old = h('div', {});
    void Promise.all([saved(), recent()]).then(([s, r]) => {
      const rest = r.filter((x) => !s.some((y) => keyOf(y) === keyOf(x)));
      old.replaceChildren(...[s.length > 0 && h('div', { class: 'examples' }, h('p', { class: 'mute' }, '저장한 검색'), s.map((x) => button(x, () => ask(x), 'quiet'))), rest.length > 0 && h('div', { class: 'examples' }, h('p', { class: 'mute' }, '최근 검색'), rest.map((x) => button(x, () => ask(x), 'quiet')), button('최근 검색 지우기', () => void forgetRecent().then(() => answer()), 'link'))].filter((x) => x !== false));
    }).catch(() => {});
    return h('div', { class: 'asks' }, old, h('div', { class: 'examples' }, h('p', { class: 'mute' }, '이렇게 물어볼 수 있습니다'), ex.map((x) => button(x, () => ask(x), 'quiet'))));
  }

  async function drawMode() {
    const on = allowed('text');
    const why = on ? null : await unavailable('text');
    const n = on ? await pendingText(active()).catch(() => 0) : 0;
    mode.replaceChildren(
      ...(on
        ? [h('span', {}, icon('check'), n ? `뜻으로 찾기 켜짐. 새로 쓴 기억 ${n}개는 다음에 찾을 때 읽습니다.` : '뜻으로 찾기 켜짐')]
        : [h('span', {}, '지금은 적힌 말, 날짜, 장소로 찾습니다.'), why ? h('small', { class: 'mute' }, why) : button('뜻으로도 찾기', () => void enable(), 'link')]),
      ...(await photoMode()),
    );
  }
  /** 적은 글이 없는 사진도 찾을 수 있게, 사용자가 시작할 때만 사진을 읽는다 */
  async function photoMode(): Promise<Node[]> {
    if (reading) return [h('span', { id: 'reading' }, '사진을 읽는 중'), button('멈추기', () => ((stop = true), cancel()), 'link')];
    const { fresh, failed } = unread(active());
    if ((!fresh.length && !failed.length) || (await unavailable('image'))) return [];
    return [fresh.length ? button(`아직 읽지 않은 사진 ${fresh.length}장을 AI 로 읽어 찾기`, () => void readAll(fresh), 'link') : null, failed.length ? button(`읽지 못한 ${failed.length}장만 다시`, () => void readAll(failed), 'link') : null].filter((x) => x !== null);
  }
  async function readAll(list: MemoryRecord[]) {
    if (reading || !(await prepareModel('image'))) return;
    reading = true;
    stop = false;
    await drawMode();
    const t0 = Date.now();
    try {
      const r = await awake(readPhotos(list, {
        loading: (p) => toast(loadingText('image', p), { stay: true }),
        stopped: () => stop,
        step: (d, t) => {
          hideToast();
          const left = (((Date.now() - t0) / d) * (t - d)) / 1000;
          const e = document.getElementById('reading');
          if (e) e.textContent = `이 기기에서 사진을 읽는 중 ${d}/${t}${d > 4 && left > 5 ? `, 약 ${left > 90 ? `${Math.ceil(left / 60)}분` : `${Math.ceil(left)}초`} 남음` : ''}`;
        },
      }));
      toast(`사진 ${r.done}장을 읽었습니다.${r.failed ? ` ${r.failed}장은 읽지 못했습니다.` : ''}${stop ? ' 남은 사진은 다음에 이어서 읽을 수 있습니다.' : ''}`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(`사진을 읽지 못해 멈췄습니다: ${explain(e)} 읽은 것은 남아 있습니다.`);
    } finally {
      reading = false;
      if (root.isConnected) void drawMode().then(() => (input.value.trim() ? answer() : undefined));
    }
  }
  async function enable() {
    if (!(await prepareModel('text'))) return;
    hideToast();
    await drawMode();
    if (input.value.trim()) void answer();
    else toast('이제 "바닷가 산책"처럼 적지 않은 말로도 찾을 수 있습니다.');
  }

  function ask(q: string) {
    input.value = q;
    submit();
  }
  function submit() {
    const q = input.value.trim();
    dropped = [];
    fixing = false;
    if (q) void remember(q).catch(() => {});
    history.replaceState(null, '', q ? `#/search/${encodeURIComponent(q)}` : '#/search');
    void answer();
  }

  async function answer() {
    const id = ++run;
    const text = input.value.trim();
    release(out);
    if (!text) return out.replaceChildren(examples());
    const all = active();
    const q = dropped.reduce(without, parseQuery(text));
    const [marks, kept] = await Promise.all([marksOf(text).catch((): Marks => ({ good: [], bad: [] })), saved().catch(() => [] as string[])]);
    if (id !== run) return;
    const isKept = kept.some((x) => keyOf(x) === keyOf(text));
    const chip = (l: string, kind = '') => h('button', { type: 'button', class: `chip ${kind}`.trim(), title: '누르면 이 조건을 뺍니다', 'aria-label': `조건 ${l} 빼기`, onclick: () => (dropped.push(l), void answer()) }, l, h('span', { 'aria-hidden': 'true' }, ' ×'));
    const draw = (meaning?: Map<string, number>, busy?: HTMLElement) => {
      const r = search(q, all, mediaOf, meaning, { looks: looksOf, ...marks });
      const parts: (Node | false | null | undefined)[] = [h('p', { class: 'cond' }, q.labels.map((l) => chip(l)), q.terms.map((t) => chip(t[0]!, 'term')), button(isKept ? '저장한 검색에서 빼기' : '이 검색 저장', () => void toggleSaved(text).then((on) => (toast(on ? '저장했습니다. 찾기 첫 화면에 나옵니다.' : '저장한 검색에서 뺐습니다.'), answer())), 'link')), busy];
      if (q.intent === 'places') parts.push(places(q, all));
      else if (q.intent === 'stats') parts.push(counted(q, all));
      else if (q.intent === 'digest') parts.push(...story(q, r.hits, r.loose));
      else if (q.intent === 'revisit' && !q.terms.length) parts.push(suggestOld(q, all));
      // 아직 뜻을 읽는 중이면 '없다'고 단정하지 않는다
      else if (!busy || (r.hits.length && !r.loose)) parts.push(...results(q, r.hits, r.loose, text, marks));
      release(out);
      out.replaceChildren(...(parts.filter(Boolean) as Node[]));
    };
    if (!allowed('text') || !q.terms.length || q.intent === 'places' || q.intent === 'stats') return draw();
    // 적힌 말로 찾은 것을 먼저 보이고, 뜻이 가까운 것은 읽는 대로 더한다
    const busy = h('p', { class: 'mute reading' }, '뜻이 가까운 기억을 읽는 중');
    draw(undefined, busy);
    let meaning: Map<string, number> | undefined;
    try {
      const loading = (p: number) => (busy.textContent = loadingText('text', p));
      await awake(indexTexts(all, { loading, step: (d, t) => (busy.textContent = `새로 쓴 기억의 뜻을 읽는 중 ${d}/${t}`) }));
      if (id !== run) return;
      meaning = await meaningOf(q.terms.map((t) => t[0]).join(' '), all, { loading });
    } catch (e) {
      console.warn('[digital-memory] 뜻 검색 실패, 일반 검색으로 대체', e);
      if (id === run) toast('AI 모델을 쓰지 못해 적힌 말로만 찾았습니다.');
    }
    if (id !== run) return;
    draw(meaning);
    void drawMode();
  }

  // ---------- 답 ----------
  const none = (q: Query) => h('div', { class: 'none' }, h('p', {}, '저장된 기억에서 찾지 못했습니다.'), h('p', { class: 'mute' }, allowed('text') || !q.terms.length ? '제목, 장소, 태그, 이야기를 적어 두면 더 잘 찾습니다.' : '제목, 장소, 태그, 이야기에 이 말이 적힌 기억이 없습니다. 뜻으로 찾기를 켜면 비슷한 말도 찾습니다.'));

  function results(q: Query, hits: Hit[], loose: false | 'period' | 'maybe', asked: string, marks: Marks): Node[] {
    const undo = marks.bad.length > 0 && button(`관련 없음으로 뺀 ${marks.bad.length}개 다시 보기`, () => void (async () => { for (const x of marks.bad) await mark(asked, x, null); await answer(); })(), 'link');
    if (!hits.length) return [none(q), ...(undo ? [undo] : [])];
    const guesses = hits.filter((x) => !x.evidence.some((e) => e.sure)).length;
    const set = (id: string, how: 'good' | 'bad' | null) => void mark(asked, id, how).then(() => answer());
    const text = loose === 'period' ? `'${q.terms.map((t) => t[0]).join(' ')}'${josa(q.terms.at(-1)?.[0] ?? '', '이', '가').slice(-1)} 적힌 기억은 없습니다. 조건에 맞는 기간의 기억 ${hits.length}개입니다.` : loose === 'maybe' ? '딱 맞는 기억은 없습니다. 뜻이 조금 가까운 기억이며, 관계없을 수 있습니다.' : `기억 ${hits.length}개를 찾았습니다.`;
    return [h('p', { class: 'lead' }, text), h('div', { class: 'row tune' }, guesses > 0 && !loose && h('span', { class: 'mute' }, `적힌 기록이 맞은 것 ${hits.length - guesses}개, AI 가 짐작한 것 ${guesses}개`), q.terms.length > 0 && button(fixing ? '다듬기 끝' : '결과 다듬기', () => ((fixing = !fixing), void answer()), 'link'), undo),
      h('div', { class: 'hits' }, hits.slice(0, 120).map(({ memory: m, evidence }) => h('div', { class: 'hit' },
        tile(m, { caption: h('span', {}, h('b', {}, nameOf(m)), h('small', {}, [fmtDate(m.capturedAt), m.title && showPlace() && m.location].filter(Boolean).join(' · '))) }),
        q.terms.length > 0 && evidence.length > 0 && h('ul', { class: 'why' }, evidence.filter((e) => showPlace() || !e.text.startsWith('장소')).slice(0, 3).map((e) => h('li', { class: e.sure ? 'sure' : 'guess' }, e.sure ? '' : '짐작: ', e.text))),
        fixing && h('div', { class: 'row' }, button('맞아요', () => set(m.id, marks.good.includes(m.id) ? null : 'good'), `quiet ${marks.good.includes(m.id) ? 'on' : ''}`, { 'aria-pressed': String(marks.good.includes(m.id)) }), button('관련 없음', () => set(m.id, 'bad'), 'quiet'))))), hits.length > 120 ? h('p', { class: 'mute' }, '앞의 120개만 보여 줍니다. 말을 더하면 좁혀집니다.') : h('span')];
  }

  /** 저장된 값을 세어 답한다. AI 의 짐작은 숫자에 넣지 않는다 */
  function counted(q: Query, all: MemoryRecord[]): Node {
    const r = search(q, all, mediaOf);
    const list = r.loose ? [] : r.hits.filter((x) => x.evidence.every((e) => e.sure)).map((x) => x.memory);
    if (!list.length) return h('div', { class: 'none' }, h('p', {}, '조건에 맞는 기억이 없어 셀 것이 없습니다.'), q.terms.length > 0 && h('p', { class: 'mute' }, '제목, 장소, 사람, 태그, 앨범, 이야기에 적힌 말만 셉니다.'));
    const photos = photosIn(list, mediaOf);
    if (q.stat === 'count') {
      const far = visitsOf(list);
      const blind = list.filter((m) => m.latitude === undefined).length;
      return h('div', {}, h('p', { class: 'lead' }, `사진 ${photos}장이 있습니다. 기억으로는 ${list.length}개, 서로 다른 ${daysOf(list)}일의 기록입니다.`),
        q.terms.length > 0 && h('p', { class: 'mute' }, far ? `사진의 위치 정보로 확인되는 날은 ${far}일입니다.${blind ? ` 위치 정보가 없는 기억 ${blind}개는 방문한 날로 세지 않았습니다.` : ''}` : '사진에 위치 정보가 없어 실제로 몇 번 갔는지는 알 수 없습니다.'), strip(list.slice(0, 24)));
    }
    const stat = q.stat!;
    const { rows, blank } = tally(stat, list, mediaOf);
    const name = { year: '연도', month: '달', album: '앨범', person: '사람' }[stat];
    if (!rows.length) return h('p', { class: 'none' }, `${name === '앨범' ? '앨범에 넣은' : '함께한 사람을 적은'} 기억이 없어 답할 수 없습니다.`);
    const ties = rows.filter((x) => x.photos === rows[0]!.photos);
    // 달은 많은 순서보다 시간 순서가 읽기 쉽다
    const order = stat === 'month' || stat === 'year' ? [...rows].sort((a, b) => a.memories[0]!.capturedAt - b.memories[0]!.capturedAt) : rows;
    return h('div', {}, h('p', { class: 'lead' }, ties.length > 1 ? `${ties.slice(0, 4).map((x) => x.label).join(', ')}${ties.length > 4 ? ` 등 ${ties.length}개 ${name}` : ''}에 사진이 똑같이 ${ties[0]!.photos}장씩 있습니다.` : `사진이 가장 많은 ${josa(name, '은', '는')} ${rows[0]!.label}입니다. 사진 ${rows[0]!.photos}장, 기억 ${rows[0]!.memories.length}개입니다.`),
      blank > 0 && h('p', { class: 'mute' }, `${josa(name, '을', '를')} 적지 않은 기억 ${blank}개는 세지 않았습니다.`),
      h('table', { class: 'count' }, h('thead', {}, h('tr', {}, h('th', {}, name), h('th', {}, '사진'), h('th', {}, '기억'))), h('tbody', {}, order.slice(0, 60).map((x) => h('tr', {}, h('th', { scope: 'row' }, h('a', { href: `#/search/${encodeURIComponent(x.label)}` }, x.label)), h('td', {}, h('i', { style: `--w:${Math.round((x.photos / Math.max(1, rows[0]!.photos)) * 100)}%` }), `${x.photos}장`), h('td', {}, `${x.memories.length}개`))))),
      order.length > 60 ? h('p', { class: 'mute' }, `${order.length}개 가운데 60개만 보여 줍니다.`) : null);
  }

  function places(q: Query, all: MemoryRecord[]): Node {
    if (!showPlace()) return h('p', { class: 'none' }, '장소 표시를 꺼 두었습니다. 보관함에서 켤 수 있습니다.');
    const pool = all.filter((m) => passes(q, m, mediaOf(m)));
    const known = countPlaces(pool);
    const seen = known.filter((p) => p.visits).sort((a, b) => b.visits - a.visits || b.memories.length - a.memories.length);
    // 좌표가 하나도 없으면 방문이 아니라 기록의 수로만 답한다
    const l = (seen.length ? seen : known).slice(0, 8);
    const n = (p: (typeof l)[number]) => (seen.length ? p.visits : p.days);
    if (!l.length) return h('p', { class: 'none' }, '이 기간에 장소를 적은 기억이 없어 답할 수 없습니다.');
    const top = l.filter((p) => n(p) === n(l[0]!));
    const blank = pool.filter((m) => !m.location).length;
    const blind = pool.filter((m) => m.location && m.latitude === undefined).length;
    return h('div', {}, h('p', { class: 'lead' }, seen.length ? (top.length > 1 ? `${top.map((p) => p.place).join(', ')}에 똑같이 ${n(l[0]!)}일씩 갔습니다.` : `가장 많이 간 곳은 ${l[0]!.place}입니다. 사진의 위치 정보로 확인되는 날이 ${n(l[0]!)}일입니다.`) : `사진에 위치 정보가 없어 실제로 간 횟수는 알 수 없습니다. 장소를 적은 기록은 ${top.map((p) => p.place).join(', ')}에 가장 많습니다.`),
      seen.length > 0 && blind > 0 && h('p', { class: 'mute' }, `위치 정보 없이 장소만 적힌 기억 ${blind}개는 방문한 날로 세지 않았습니다.`),
      blank > 0 && h('p', { class: 'mute' }, `장소를 적지 않은 기억 ${blank}개는 세지 않았습니다.`),
      l.map((p) => h('section', {}, h('h2', {}, p.place, h('small', {}, `${seen.length ? `확인된 방문 ${p.visits}일` : `기록 ${p.days}일`}, 기억 ${p.memories.length}개`)), strip(p.memories.slice(0, 12)))));
  }

  function story(q: Query, hits: Hit[], loose: false | 'period' | 'maybe'): Node[] {
    const list = hits.map((x) => x.memory);
    const dg = digest(list);
    if (!dg) return [none(q)];
    const box = h('div', { class: 'llm' });
    void drawLlm(box, list);
    return [
      loose ? h('p', { class: 'mute' }, loose === 'period' ? '말이 꼭 맞는 기억이 없어 기간으로만 모았습니다.' : '뜻이 조금 가까운 기억을 모았습니다. 관계없는 것이 섞였을 수 있습니다.') : h('span'),
      h('p', { class: 'lead' }, sentence(dg)), box,
      ...dg.years.map(({ year, memories }) => h('section', {}, h('h2', {}, String(year), h('small', {}, `기억 ${memories.length}개`)), h('ul', { class: 'lines' }, memories.slice(0, 40).map((m) => h('li', {}, h('time', {}, `${new Date(m.capturedAt).getMonth() + 1}월 ${new Date(m.capturedAt).getDate()}일`), link(m), m.description && h('span', { class: 'mute' }, m.description.slice(0, 60))))), strip(memories.slice(0, 16)))),
    ];
  }
  const sentence = (g: Digest) => [`${fmtDate(g.from)}부터 ${fmtDate(g.to)}까지 기억 ${g.count}개가 있습니다.`, showPlace() && g.places.length && `간 곳은 ${g.places.slice(0, 5).map((p) => p.place).join(', ')}${g.places.length > 5 ? ` 등 ${g.places.length}곳` : ''}입니다.`, g.people.length && `${g.people.slice(0, 3).map(([p, n]) => `${p}(${n}번)`).join(', ')}와 함께였습니다.`].filter(Boolean).join(' ');

  async function drawLlm(box: HTMLElement, list: MemoryRecord[]) {
    // 이 기기에서 쓸 수 없으면 버튼을 보이지 않는다
    if (await unavailable('llm')) return;
    const b = button('AI 로 짧은 글 쓰기 (실험)', () => void (async () => {
      if (!(await prepareModel('llm'))) return;
      b.disabled = true;
      const text = h('p', { class: 'story' }, '쓰는 중');
      const t0 = Date.now();
      // 내장 그래픽에서는 1~2분이 걸린다. 언제든 멈출 수 있게 한다
      const tick = setInterval(() => (text.textContent = `쓰는 중 ${Math.round((Date.now() - t0) / 1000)}초. 그래픽 성능에 따라 1~2분 걸립니다.`), 1000);
      const quit = button('그만두기', cancel, 'link');
      box.append(text, quit);
      try {
        const src = list.slice(0, 8);
        const s = await awake(summarize(src, mediaOf, { loading: (p) => toast(loadingText('llm', p), { stay: true }), partial: () => hideToast() }));
        hideToast();
        text.textContent = s || '근거에서 벗어난 문장뿐이어서 보여 주지 않습니다.';
        if (s) box.append(h('p', { class: 'mute' }, 'AI 가 쓴 글이라 틀릴 수 있습니다. 읽은 기억: ', ...src.flatMap((m, i) => [i ? ', ' : '', link(m)])));
      } catch (e) {
        text.remove();
        b.disabled = false;
        if ((e as Error).name === 'AbortError') return;
        toast(`글을 쓰지 못했습니다: ${explain(e)}`);
      } finally {
        clearInterval(tick);
        quit.remove();
      }
    })(), 'quiet');
    box.append(b);
  }

  function suggestOld(q: Query, all: MemoryRecord[]): Node {
    const old = all.filter((m) => passes(q, m, mediaOf(m)));
    const r = revisit(old);
    const pick = [...new Map([...r.onThisDay.map((m) => [m, '오늘 날짜의 기억'] as const), ...old.filter((m) => m.isFavorite && !m.viewedAt).map((m) => [m, '즐겨찾기인데 아직 안 본 기억'] as const), ...r.unopened.map((m) => [m, m.viewedAt ? '오래 열지 않음' : '아직 열지 않음'] as const), ...old.filter((m) => m.isFavorite).map((m) => [m, '즐겨찾기'] as const)].reverse())].reverse().slice(0, 12);
    if (!pick.length) return old.length ? h('div', {}, h('p', { class: 'lead' }, `조건에 맞는 오래된 순서의 기억입니다.`), strip([...old].sort((a, b) => a.capturedAt - b.capturedAt).slice(0, 12))) : h('div', { class: 'none' }, h('p', {}, '그만큼 오래된 기억이 저장돼 있지 않습니다.'));
    const why = new Map(pick);
    return h('div', {}, h('p', { class: 'lead' }, `다시 볼 만한 기억 ${pick.length}개입니다.`), strip(pick.map(([m]) => m), (m) => `${fmtDate(m.capturedAt)}, ${why.get(m)}`));
  }

  /** 서로 이어진 기억 묶음을 보여 준다 */
  async function threads(): Promise<Node | null> {
    await loadVectors().catch(() => {});
    const all = active();
    if (all.length < 4) return null;
    const seen = new Set<string>();
    const out: Node[] = [];
    for (const m of all.slice(0, 200)) {
      if (seen.has(m.id) || out.length >= 3) continue;
      const r = related(m, all, similarity, 10).filter((x) => !seen.has(x.memory.id) && new Date(x.memory.capturedAt).toDateString() !== new Date(m.capturedAt).toDateString());
      if (r.length < 2) continue;
      [m, ...r.map((x) => x.memory)].forEach((x) => seen.add(x.id));
      out.push(h('section', {}, h('h2', {}, nameOf(m), h('small', {}, `에서 이어지는 기억`)), strip([m, ...r.map((x) => x.memory)])));
    }
    return out.length ? h('div', { class: 'threads' }, out) : null;
  }

  root.append(h('h1', {}, '기억 찾기'), h('form', { class: 'ask', role: 'search', onsubmit: (e: Event) => (e.preventDefault(), submit()) }, input, h('button', { class: 'btn primary' }, '찾기')), mode, out);
  return {
    el: root,
    title: '찾기',
    mounted: () => {
      void drawMode();
      void answer().then(async () => {
        if (input.value.trim()) return;
        const t = await threads();
        if (t && !input.value.trim()) out.append(t);
      });
      if (!first && matchMedia('(pointer: fine)').matches) input.focus();
    },
    destroy: () => (run++, (stop = true), release(root)),
  };
}
