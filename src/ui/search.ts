// 기억에게 묻기: 저장된 기억만 근거로 답한다
import { cancel } from '../ai/brain';
import { indexTexts, meaningOf, pendingText, similarity, loadVectors } from '../ai/semantic';
import { summarize } from '../ai/summary';
import { allowed, unavailable } from '../ai/models';
import { explain } from '../data/db';
import { josa, parseQuery, type Query } from '../data/query';
import { active, mediaOf } from '../data/repo';
import { countPlaces, digest, passes, related, revisit, search, type Digest, type Hit } from '../data/search';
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

  /** 저장된 기억에서 실제로 답이 나오는 질문만 권한다 */
  function examples(): HTMLElement {
    const all = active();
    if (!all.length) return h('p', { class: 'none' }, '아직 담은 기억이 없어 찾을 것이 없습니다.');
    const years = [...new Set(all.map((m) => new Date(m.capturedAt).getFullYear()))].sort();
    const place = showPlace() ? countPlaces(all)[0]?.place : undefined;
    const person = all.find((m) => m.people.length)?.people[0];
    const ex = [`${years.at(-1)}년 기억을 정리해줘`, years.length > 1 && `${years[0]}년에 찍은 사진`, place && `${place}에서 찍은 사진`, place && '가장 많이 간 곳은 어디야?', person && `${josa(person, '과', '와')} 함께한 기억`, '다시 볼 만한 기억을 추천해줘'].filter((x): x is string => Boolean(x));
    return h('div', { class: 'examples' }, h('p', { class: 'mute' }, '이렇게 물어볼 수 있습니다'), ex.map((x) => button(x, () => ask(x), 'quiet')));
  }

  async function drawMode() {
    const on = allowed('text');
    const why = on ? null : await unavailable('text');
    const n = on ? await pendingText(active()).catch(() => 0) : 0;
    mode.replaceChildren(
      ...(on
        ? [h('span', {}, icon('check'), n ? `뜻으로 찾기 켜짐. 새로 쓴 기억 ${n}개는 다음에 찾을 때 읽습니다.` : '뜻으로 찾기 켜짐')]
        : [h('span', {}, '지금은 적힌 말, 날짜, 장소로 찾습니다.'), why ? h('small', { class: 'mute' }, why) : button('뜻으로도 찾기', () => void enable(), 'link')]),
    );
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
    history.replaceState(null, '', q ? `#/search/${encodeURIComponent(q)}` : '#/search');
    void answer();
  }

  async function answer() {
    const id = ++run;
    const text = input.value.trim();
    release(out);
    if (!text) return out.replaceChildren(examples());
    const all = active();
    const q = parseQuery(text);
    const draw = (meaning?: Map<string, number>, busy?: HTMLElement) => {
      const r = search(q, all, mediaOf, meaning);
      const parts: (Node | false | null | undefined)[] = [q.labels.length > 0 && h('p', { class: 'cond' }, q.labels.map((l) => h('span', { class: 'chip' }, l)), q.terms.map((t) => h('span', { class: 'chip term' }, t[0]!))), busy];
      if (q.intent === 'places') parts.push(places(q, all));
      else if (q.intent === 'digest') parts.push(...story(q, r.hits, r.loose));
      else if (q.intent === 'revisit' && !q.terms.length) parts.push(suggestOld(q, all));
      // 아직 뜻을 읽는 중이면 '없다'고 단정하지 않는다
      else if (!busy || (r.hits.length && !r.loose)) parts.push(...results(q, r.hits, r.loose));
      release(out);
      out.replaceChildren(...(parts.filter(Boolean) as Node[]));
    };
    if (!allowed('text') || !q.terms.length || q.intent === 'places') return draw();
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

  function results(q: Query, hits: Hit[], loose: false | 'period' | 'maybe'): Node[] {
    if (!hits.length) return [none(q)];
    const text = loose === 'period' ? `'${q.terms.map((t) => t[0]).join(' ')}'${josa(q.terms.at(-1)?.[0] ?? '', '이', '가').slice(-1)} 적힌 기억은 없습니다. 조건에 맞는 기간의 기억 ${hits.length}개입니다.` : loose === 'maybe' ? '딱 맞는 기억은 없습니다. 뜻이 조금 가까운 기억이며, 관계없을 수 있습니다.' : `기억 ${hits.length}개를 찾았습니다.`;
    return [h('p', { class: 'lead' }, text), h('div', { class: 'hits' }, hits.slice(0, 120).map(({ memory: m, why }) => tile(m, { caption: h('span', {}, h('b', {}, nameOf(m)), h('small', {}, [fmtDate(m.capturedAt), m.title && showPlace() && m.location, why === 'meaning' && '뜻이 가까움'].filter(Boolean).join(' · '))) }))), hits.length > 120 ? h('p', { class: 'mute' }, '앞의 120개만 보여 줍니다. 말을 더하면 좁혀집니다.') : h('span')];
  }

  function places(q: Query, all: MemoryRecord[]): Node {
    if (!showPlace()) return h('p', { class: 'none' }, '장소 표시를 꺼 두었습니다. 보관함에서 켤 수 있습니다.');
    const pool = all.filter((m) => passes(q, m, mediaOf(m)));
    const l = countPlaces(pool).slice(0, 8);
    if (!l.length) return h('p', { class: 'none' }, '이 기간에 장소를 적은 기억이 없어 답할 수 없습니다.');
    const top = l.filter((p) => p.days === l[0]!.days);
    const blank = pool.filter((m) => !m.location).length;
    return h('div', {}, h('p', { class: 'lead' }, top.length > 1 ? `${top.map((p) => p.place).join(', ')}에 똑같이 ${l[0]!.days}일씩 갔습니다.` : `가장 많이 간 곳은 ${l[0]!.place}입니다. 서로 다른 ${l[0]!.days}일에 찍은 기억이 ${l[0]!.memories.length}개 있습니다.`),
      blank > 0 && h('p', { class: 'mute' }, `장소를 적지 않은 기억 ${blank}개는 세지 않았습니다.`),
      l.map((p) => h('section', {}, h('h2', {}, p.place, h('small', {}, `${p.days}일, 기억 ${p.memories.length}개`)), strip(p.memories.slice(0, 12)))));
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
    destroy: () => (run++, release(root)),
  };
}
