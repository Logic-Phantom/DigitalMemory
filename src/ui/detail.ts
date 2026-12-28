// 기억 상세: 사진을 가장 크게, 이야기는 옆에
import { transcribe } from '../ai/brain';
import { madeBy } from '../ai/models';
import { looksOf, lookalikes, loadVectors, similarity, suggest } from '../ai/semantic';
import { explain } from '../data/db';
import { attachTo, prepare } from '../data/import';
import { active, bestFile, coverOf, deleteLabels, deleteSphere, deleteWalk, derivedOf, edit, groupsOf, getFile, mediaOf, memories, onChange, purge, putMemories, putTranscript, removeMedia, touch } from '../data/repo';
import { josa } from '../data/query';
import { related } from '../data/search';
import { showPlace } from '../data/settings';
import { size } from '../data/storage';
import { nearestPlace } from '../data/places';
import type { Change, DerivedRecord, MediaAsset, MemoryRecord } from '../data/types';
import { loadingText, prepareModel } from './consent';
import { awake, button, confirm, dialog, fmtDate, fmtLong, fmtTime, h, hideToast, icon, iconButton, saveAs, splitList, toast, toLocal } from './dom';
import { drawNow, queue } from './drawing';
import { nameOf, photo, placeOf, release, strip } from './photo';
import { zoomable } from './zoom';

let sequence: string[] = [];
/** 앞뒤로 넘길 순서. 누른 목록의 순서를 따른다 */
export const setSequence = (ids: string[]) => (sequence = ids);

const FIELD: Record<string, string> = { title: '제목', description: '이야기', capturedAt: '날짜', location: '장소', people: '사람', tags: '태그', albums: '앨범', category: '종류', mood: '분위기' };
const DATE_NOTE: Record<string, string> = { file: '파일 날짜라 실제 찍은 날과 다를 수 있습니다', legacy: '이전 버전에서 옮긴 날짜', google: '구글 포토의 날짜', user: '직접 적은 날짜' };
const show = (k: string, v: unknown) => (v === null || v === '' || (Array.isArray(v) && !v.length) ? '비어 있음' : k === 'capturedAt' ? fmtLong(v as number) : Array.isArray(v) ? v.join(', ') : String(v));
const options = (f: (m: MemoryRecord) => string | string[], extra: string[] = []) => [...new Set([...[...memories.values()].flatMap(f), ...extra])].filter(Boolean).map((x) => h('option', { value: x }));

export function openDetail(id: string, leave: () => void): { close: () => void } {
  const d = h('dialog', { class: 'detail', 'aria-label': '기억' });
  const stage = h('div', { class: 'stage' });
  const film = h('div', { class: 'film' });
  const panel = h('div', { class: 'panel', tabIndex: -1 });
  let cur = id;
  let shown = '';
  // 큰 화면과 옆 글의 파일 주소는 따로 치운다
  const stageUrls: string[] = [];
  const panelUrls: string[] = [];
  let editing = false;
  let recorder: MediaRecorder | null = null;
  let suggestions: { id: string; labels: string[] } | null = null;
  let zoom: ReturnType<typeof zoomable> | null = null;
  const get = () => memories.get(cur);
  const free = (l: string[]) => l.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const urlOf = (b: Blob, l = stageUrls) => {
    const u = URL.createObjectURL(b);
    l.push(u);
    return u;
  };

  const order = () => {
    const live = new Set(active().map((m) => m.id));
    const s = sequence.filter((x) => live.has(x) || x === cur);
    return s.includes(cur) ? s : active().map((m) => m.id);
  };
  const step = (dir: 1 | -1) => {
    const s = order();
    const next = s[s.indexOf(cur) + dir];
    if (next) location.replace(`#/m/${next}`);
  };

  // ---------- 큰 사진 ----------
  async function showMedia(a: MediaAsset | undefined) {
    shown = a?.id ?? '';
    free(stageUrls);
    zoom = null;
    const next = stage.cloneNode(false) as HTMLElement;
    next.classList.remove('zoomed');
    const m = get();
    if (!a || !m) {
      next.append(h('p', { class: 'words' }, m?.description || m?.title || '사진이 없는 기억입니다'));
    } else
      try {
        if (a.type === 'image') {
          const img = h('img', { alt: m.title || `${fmtDate(m.capturedAt)}에 찍은 사진`, draggable: false, class: 'main' });
          const thumb = await getFile(a.id, 'thumb');
          if (thumb) img.src = urlOf(thumb);
          img.width = a.width;
          img.height = a.height;
          let deep = false;
          zoom = zoomable(next, img, {
            swipe: step,
            // 크게 확대하면 그때 원본을 읽는다
            deep: () => {
              if (deep) return;
              deep = true;
              void getFile(a.id, 'original').then((b) => b && shown === a.id && (img.src = urlOf(b)));
            },
          });
          void bestFile(a, 'view').then(async (b) => {
            const u = urlOf(b);
            const pre = new Image();
            pre.src = u;
            await pre.decode().catch(() => {});
            if (!deep && shown === a.id) img.src = u;
          });
          next.append(img);
        } else {
          const b = (await getFile(a.id, 'original'))!;
          if (shown !== a.id) return;
          next.append(a.type === 'video' ? h('video', { src: urlOf(b), controls: true, playsInline: true, class: 'main' }) : h('div', { class: 'words' }, h('p', {}, a.transcript || nameOf(m)), h('audio', { src: urlOf(b), controls: true })));
        }
      } catch (e) {
        next.append(h('p', { class: 'words' }, explain(e)));
      }
    if (shown !== (a?.id ?? '')) return;
    const s = order();
    const i = s.indexOf(cur);
    next.append(
      h('div', { class: 'bar' }, iconButton('close', '닫기', () => d.close()), h('span', { class: 'grow' }), a?.type === 'image' && iconButton('plus', '확대', () => zoom?.by(1.6)), iconButton('full', '전체 화면', () => void full())),
      iconButton('prev', '앞 기억', () => step(-1), i > 0 ? 'side l' : 'side l off'),
      iconButton('next', '다음 기억', () => step(1), i >= 0 && i < s.length - 1 ? 'side r' : 'side r off'),
    );
    const old = d.querySelector('.stage');
    old?.replaceWith(next);
  }
  async function full() {
    if (document.fullscreenElement) return document.exitFullscreen();
    await d.requestFullscreen?.().catch(() => toast('이 브라우저에서는 전체 화면을 켤 수 없습니다.'));
  }
  d.addEventListener('fullscreenchange', () => d.classList.toggle('full', Boolean(document.fullscreenElement)));

  function drawFilm(m: MemoryRecord) {
    const l = mediaOf(m);
    release(film);
    film.hidden = l.length < 2;
    film.replaceChildren(...l.map((a) => h('button', { type: 'button', class: a.id === shown ? 'on' : '', 'aria-label': `${a.fileName} 보기`, onclick: () => void showMedia(a).then(() => drawFilm(m)) }, photo(a, a.fileName))));
  }

  // ---------- 고치기 ----------
  async function save(patch: Partial<MemoryRecord>, text = '저장했습니다.') {
    try {
      const old = await edit(cur, patch);
      toast(text, { action: ['되돌리기', () => void putMemories([old])] });
    } catch (e) {
      toast(explain(e));
    }
  }
  function form(m: MemoryRecord): HTMLElement {
    const f = {
      title: h('input', { value: m.title, maxLength: 80 }),
      date: h('input', { type: 'datetime-local', value: toLocal(m.capturedAt), required: true }),
      location: h('input', { value: m.location, maxLength: 80 }),
      people: h('input', { value: m.people.join(', ') }),
      tags: h('input', { value: m.tags.join(', ') }),
      albums: h('input', { value: m.albums.join(', ') }),
      category: h('input', { value: m.category, maxLength: 30 }),
      mood: h('input', { value: m.mood, maxLength: 40 }),
      description: h('textarea', { value: m.description, rows: 6 }),
    };
    const dl = (k: 'location' | 'category' | 'mood', id: string, extra: string[] = []) => {
      f[k].setAttribute('list', id);
      return h('datalist', { id }, options((x) => x[k], extra));
    };
    const el = h('form', {
      class: 'editform',
      onsubmit: (e: Event) => {
        e.preventDefault();
        const changed = f.date.value !== toLocal(m.capturedAt);
        editing = false;
        void save({
          title: f.title.value.trim(), description: f.description.value.trim(), location: f.location.value.trim(), people: splitList(f.people.value), tags: splitList(f.tags.value), albums: splitList(f.albums.value), category: f.category.value.trim(), mood: f.mood.value.trim(),
          ...(f.location.value.trim() !== m.location ? { placeSource: 'user' as const } : {}),
          ...(changed ? { capturedAt: new Date(f.date.value).getTime(), dateSource: 'user' as const } : {}),
        }).then(draw);
      },
    },
      h('label', {}, '제목', f.title), h('label', {}, '날짜와 시각', f.date), h('label', {}, '장소', f.location, dl('location', 'ed-loc')),
      h('label', {}, '함께한 사람', f.people, h('small', {}, '쉼표로 구분')), h('label', {}, '그날의 이야기', f.description),
      h('label', {}, '태그', f.tags, h('small', {}, '쉼표로 구분')), h('label', {}, '앨범', f.albums, h('small', {}, '쉼표로 구분')),
      h('div', { class: 'two' }, h('label', {}, '종류', f.category, dl('category', 'ed-cat', ['여행', '일상', '가족', '행사', '음식', '풍경'])), h('label', {}, '분위기', f.mood, dl('mood', 'ed-mood', ['평온한', '즐거운', '설레는', '그리운', '벅찬']))),
      h('div', { class: 'row end sticky' }, button('취소', () => ((editing = false), draw())), h('button', { class: 'btn primary' }, '저장')));
    return el;
  }

  // ---------- 음성 ----------
  async function record(btn: HTMLButtonElement) {
    if (recorder) return recorder.stop();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return toast('마이크를 쓸 수 없습니다. 브라우저의 마이크 권한을 확인해 주세요.');
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
    const target = cur;
    const parts: Blob[] = [];
    const r = (recorder = new MediaRecorder(stream, type ? { mimeType: type } : {}));
    const t0 = Date.now();
    const tick = setInterval(() => (btn.textContent = `녹음 끝내기 ${fmtTime((Date.now() - t0) / 1000)}`), 250);
    btn.classList.add('rec');
    btn.textContent = '녹음 끝내기 0:00';
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = () => {
      clearInterval(tick);
      recorder = null;
      stream.getTracks().forEach((t) => t.stop());
      const mime = (r.mimeType || 'audio/webm').split(';')[0]!;
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      void addFiles(target, [new File(parts, `녹음 ${toLocal(Date.now()).replace('T', ' ').replace(':', '-')}.${ext}`, { type: mime })]);
    };
    r.start(1000);
  }
  async function addFiles(target: string, files: File[]) {
    let ok = 0;
    for (const f of files)
      try {
        toast(`${f.name} 담는 중`, { stay: true });
        await awake(prepare(f).then((p) => attachTo(target, [p])));
        ok++;
      } catch (e) {
        toast(`${f.name}: ${explain(e)}`);
        return;
      }
    toast(`${ok}개를 이 기억에 더했습니다.`);
  }
  async function write(a: MediaAsset, btn: HTMLButtonElement) {
    if (!(await prepareModel('speech'))) return;
    btn.disabled = true;
    const t0 = performance.now();
    try {
      const text = await awake(transcribe((await getFile(a.id, 'original'))!, {
        loading: (p) => toast(loadingText('speech', p), { stay: true }),
        progress: (p) => {
          const left = p ? ((performance.now() - t0) / p) * (1 - p) : 0;
          toast(`받아 적는 중 ${Math.round(p * 100)}%${left > 3000 ? `, 약 ${Math.ceil(left / 1000)}초 남음` : ''}`, { stay: true });
        },
      }));
      if (!text) return toast('알아들을 수 있는 말소리가 없습니다.');
      await putTranscript(a.id, text, madeBy('speech'));
      toast(`받아 적었습니다 (${Math.round((performance.now() - t0) / 1000)}초). 틀린 곳은 눌러서 고치세요.`);
    } catch (e) {
      toast(`받아 적지 못했습니다: ${explain(e)}`);
    } finally {
      btn.disabled = false;
    }
  }
  function sound(a: MediaAsset): HTMLElement {
    const player = h('audio', { controls: true, preload: 'none' });
    if (a.type === 'audio') void getFile(a.id, 'original').then((b) => b && (player.src = urlOf(b, panelUrls)));
    const text = h('textarea', { value: a.transcript ?? '', rows: Math.min(8, Math.max(2, Math.ceil((a.transcript?.length ?? 0) / 32))), 'aria-label': '받아 적은 글', onchange: () => void putTranscript(a.id, text.value.trim()).then(() => toast('고친 글을 저장했습니다.')) });
    const go = button(a.transcript ? '다시 받아 적기' : '글로 받아 적기', () => void write(a, go), 'quiet');
    return h('div', { class: 'sound' }, a.type === 'audio' ? player : h('p', { class: 'mute' }, '영상의 소리'), a.transcript !== undefined && text, a.transcript !== undefined && madeNote(derivedOf(a.id, 'transcript')), h('div', { class: 'row' }, go, a.type === 'audio' && button('이 음성 지우기', () => void drop(a), 'link')));
  }
  async function drop(a: MediaAsset) {
    if (await confirm('파일 지우기', `${a.fileName} (${size(a.fileSize)})을 이 기억에서 지웁니다. 되돌릴 수 없습니다.`, '지우기')) {
      await removeMedia(a.id);
      toast('파일을 지웠습니다.');
    }
  }

  // ---------- 이어진 기억 ----------
  async function link(m: MemoryRecord) {
    const list = h('div', { class: 'choose' });
    const input = h('input', { type: 'search', placeholder: '제목, 장소, 태그로 찾기', 'aria-label': '이을 기억 찾기', oninput: () => fill() });
    let picked = '';
    const fill = () => {
      release(list);
      const w = input.value.trim().toLowerCase();
      const l = active().filter((x) => x.id !== m.id && !m.relatedMemoryIds.includes(x.id) && (!w || `${x.title} ${x.location} ${x.tags.join(' ')} ${x.description} ${fmtDate(x.capturedAt)}`.toLowerCase().includes(w))).slice(0, 60);
      list.replaceChildren(...(l.length ? l.map((x) => h('button', { type: 'button', onclick: () => ((picked = x.id), close()) }, coverOf(x) ? photo(coverOf(x)!, '') : h('span', { class: 'ph text' }, x.title), h('span', {}, nameOf(x)))) : [h('p', { class: 'mute' }, '맞는 기억이 없습니다.')]));
    };
    let close = () => {};
    const p = dialog('기억 잇기', (c) => ((close = () => c()), fill(), [input, list]));
    await p;
    release(list);
    if (picked) await save({ relatedMemoryIds: [...m.relatedMemoryIds, picked], hiddenRelatedIds: m.hiddenRelatedIds.filter((x) => x !== picked) }, '두 기억을 이었습니다.');
  }
  async function unlink(m: MemoryRecord, other: string) {
    const o = memories.get(other)!;
    const old = [m, o];
    await putMemories([{ ...m, relatedMemoryIds: m.relatedMemoryIds.filter((x) => x !== other), hiddenRelatedIds: [...new Set([...m.hiddenRelatedIds, other])] }, { ...o, relatedMemoryIds: o.relatedMemoryIds.filter((x) => x !== m.id), hiddenRelatedIds: [...new Set([...o.hiddenRelatedIds, m.id])] }]);
    toast('이음을 끊었습니다.', { action: ['되돌리기', () => void putMemories(old)] });
  }

  async function askLabels(m: MemoryRecord) {
    if (!(await prepareModel('image'))) return;
    try {
      toast('사진을 읽는 중', { stay: true });
      const l = await suggest(m);
      suggestions = { id: m.id, labels: l.map((x) => x.label) };
      hideToast();
      if (!suggestions.labels.length) toast('자신 있게 제안할 만한 종류를 찾지 못했습니다.');
      if (!editing) draw();
    } catch (e) {
      toast(`사진을 읽지 못했습니다: ${explain(e)}`);
    }
  }

  // ---------- AI 가 만든 것 ----------
  const STATE = { unverified: '확인하지 않음', confirmed: '확인함', edited: '직접 고침' };
  const madeNote = (d: DerivedRecord | undefined) => (d ? h('small', { class: 'mute' }, `AI 결과, ${STATE[d.verificationStatus]}. ${d.modelId ? `모델 ${d.modelId.split('/').at(-1)}${d.modelVersion ? ` (${d.modelVersion.slice(0, 10)})` : ''}` : '모델은 기록되지 않음'}, ${fmtDate(d.updatedAt)}`) : null);
  const wipe = async (title: string, text: string, job: () => Promise<void>) => {
    if (!(await confirm(title, `${text} 원본 사진과 직접 쓴 이야기는 그대로 남습니다.`, '지우기'))) return;
    await job();
    toast('AI 결과를 지웠습니다. 원본은 그대로입니다.');
  };
  /** AI 가 읽거나 추정한 것. 저장된 사실과 섞이지 않게 따로 보인다 */
  function analysis(m: MemoryRecord, a: MediaAsset): Node | null {
    const l = derivedOf(a.id, 'labels');
    const z = derivedOf(a.id, 'depth');
    if (!l && !z) return null;
    const looks = looksOf(m).filter((x) => x.p >= 0.1 && !m.rejectedTags?.includes(x.label));
    return h('details', {}, h('summary', {}, 'AI 분석'), h('div', { class: 'made' },
      l && h('div', {}, l.generationStatus === 'failed' ? h('p', { class: 'mute' }, `사진을 읽지 못했습니다. ${l.error ?? ''}`) : h('p', {}, looks.length ? `사진에서 읽은 것: ${looks.map((x) => `${x.label} ${Math.round(x.p * 100)}%`).join(', ')}` : '뚜렷하게 읽은 것이 없습니다.'), madeNote(l), button('읽은 결과 지우기', () => void wipe('읽은 결과 지우기', 'AI 가 사진에서 읽은 내용을 지웁니다.', () => deleteLabels(a.id)), 'link')),
      z && h('div', {}, h('p', {}, '사진 한 장으로 추정한 깊이가 있습니다. 실제 거리가 아닙니다.'), madeNote(z), button('추정한 깊이 지우기', () => void wipe('추정한 깊이 지우기', '입체로 볼 때 쓰는 깊이를 지웁니다. 다시 만들 수 있습니다.', () => deleteWalk(m)), 'link'))));
  }
  /** AI 가 새로 그린 그림. 실제로 찍힌 것이 아니라고 언제나 밝힌다 */
  function drawn(m: MemoryRecord, a: MediaAsset): Node | null {
    const d = derivedOf(a.id, 'sphere');
    const waiting = queue.state(m.id);
    if (!d && !waiting) return null;
    return h('section', {}, h('h2', {}, 'AI 가 그린 바깥 풍경'),
      waiting ? h('p', { class: 'mute' }, waiting) : d!.generationStatus === 'failed' ? h('p', { class: 'warn' }, `그리지 못했습니다. ${d!.error ?? ''}`) : h('p', {}, '사진에 없는 옆, 뒤, 위아래를 AI 가 상상해 그렸습니다. 실제 모습과 다를 수 있습니다.'),
      madeNote(d),
      !waiting && h('div', { class: 'row' }, d!.generationStatus === 'done' && h('a', { class: 'btn quiet', href: `#/in/${m.id}` }, '들어가 보기'), d!.generationStatus === 'failed' && button('다시 그리기', () => void confirm('다시 그리기', '이 사진을 줄인 그림이 Cloudflare 로 보내집니다. 오늘의 무료 한도를 씁니다.', '보내고 그리기', false).then((ok) => ok && (drawNow(m.id), draw())), 'quiet'), button(d!.generationStatus === 'failed' ? '기록 지우기' : '그린 풍경 지우기', () => void wipe('그린 풍경 지우기', 'AI 가 그린 바깥 풍경만 지웁니다.', () => deleteSphere(a.id)), 'link')));
  }

  // ---------- 옆 글 ----------
  function draw() {
    const m = get();
    if (!m) return d.close();
    drawFilm(m);
    release(panel);
    free(panelUrls);
    if (editing) return panel.replaceChildren(h('h2', {}, '기억 고치기'), form(m));
    const all = mediaOf(m);
    const cover = coverOf(m);
    const rel = related(m, active(), similarity);
    const like = lookalikes(m, active()).filter((x) => !rel.some((r) => r.memory.id === x.memory.id));
    const rec = button('녹음하기', () => void record(rec), 'quiet');
    const more = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*,audio/*,.heic', id: 'more', class: 'sr', onchange: () => void addFiles(m.id, [...(more.files ?? [])]) });
    const chip = (text: string) => h('a', { class: 'chip', href: `#/search/${encodeURIComponent(text)}` }, text);
    const row = (k: string, ...v: (Node | string | false | '')[]) => (v.some(Boolean) ? [h('dt', {}, k), h('dd', {}, v.filter(Boolean) as Node[])] : []);
    const place = placeOf(m);
    const near = showPlace() && !m.location && m.latitude !== undefined ? nearestPlace(m.latitude, m.longitude!) : null;
    const packs = groupsOf(m.id);
    const tagChip = (t: string) => (m.aiTags?.includes(t) ? h('span', { title: 'AI 가 제안하고 직접 확인한 태그' }, chip(t), h('small', { class: 'mute inline' }, 'AI 제안, 확인함 ')) : chip(t));
    const meta = Object.entries((all.find((a) => a.id === shown) ?? cover)?.metadata ?? {});
    const file = all.find((a) => a.id === shown) ?? cover;
    const s = suggestions?.id === m.id ? suggestions.labels : [];
    panel.replaceChildren(...([
      m.deletedAt && h('p', { class: 'warn' }, '휴지통에 있는 기억입니다. ', button('되살리기', () => void putMemories([omit(m)]).then(() => toast('되살렸습니다.')), 'link')),
      m.isArchived && h('p', { class: 'mute' }, '따로 보관한 기억이라 타임라인에 나오지 않습니다. ', button('타임라인으로', () => void putMemories([{ ...m, isArchived: false }]), 'link')),
      h('p', { class: 'when' }, fmtLong(m.capturedAt), DATE_NOTE[m.dateSource] && h('small', {}, DATE_NOTE[m.dateSource])),
      h('h1', { class: m.title ? '' : 'untitled' }, m.title || '제목 없음'),
      h('div', { class: 'row acts' },
        h('button', { type: 'button', class: `btn quiet fave ${m.isFavorite ? 'on' : ''}`, 'aria-pressed': String(m.isFavorite), onclick: () => void putMemories([{ ...m, isFavorite: !m.isFavorite }]) }, icon('heart'), '즐겨찾기'),
        button('고치기', () => ((editing = true), draw(), panel.querySelector('input')?.focus()), 'quiet')),
      m.description ? h('p', { class: 'story' }, m.description) : h('p', { class: 'mute' }, '아직 적어 둔 이야기가 없습니다.'),
      m.aiSummary && h('p', { class: 'ai' }, h('small', {}, 'AI 가 쓴 요약'), m.aiSummary),
      h('dl', { class: 'facts' },
        row('장소', place && h('a', { class: 'chip', href: `#/place/${encodeURIComponent(place)}` }, place), near !== null && h('span', {}, `${near} 근처로 추정 `, button('맞습니다', () => void save({ location: near, placeSource: 'gps' }, '장소로 저장했습니다.'), 'link')), showPlace() && m.latitude !== undefined && h('small', { class: 'mute' }, `사진의 위치 정보 ${m.latitude.toFixed(4)}, ${m.longitude!.toFixed(4)}`), place && m.placeSource === 'gps' && h('small', { class: 'mute' }, '위치 정보로 추정한 이름을 직접 확인했습니다'), place && m.latitude === undefined && h('small', { class: 'mute' }, '직접 적은 장소이며 사진에 위치 정보는 없습니다')),
        row('사람', ...m.people.map(chip)), row('태그', ...m.tags.map(tagChip)), row('앨범', ...m.albums.map(chip)), row('묶음', ...packs.map((g) => h('a', { class: 'chip', href: `#/group/${g.id}` }, g.title))), row('종류', m.category && chip(m.category)), row('분위기', m.mood)),
      s.length > 0 && h('div', { class: 'suggest' }, h('p', {}, 'AI 가 제안한 태그입니다. 맞는 것만 더하세요. 아니라고 한 것은 다시 제안하지 않습니다.'), ...s.map((x) => {
        const rest = () => (suggestions = { id: m.id, labels: s.filter((y) => y !== x) });
        return h('div', { class: 'row' }, h('span', { class: 'chip' }, x), button('맞아요', () => (rest(), void save({ tags: [...m.tags, x], aiTags: [...(m.aiTags ?? []), x] }, `태그 '${x}'${josa(x, '을', '를').slice(-1)} 더했습니다.`)), 'quiet'), button('아니에요', () => (rest(), void save({ rejectedTags: [...(m.rejectedTags ?? []), x] }, '다시 제안하지 않습니다.')), 'quiet'));
      }), h('div', { class: 'row' }, button('나중에', () => ((suggestions = null), draw()), 'link'))),
      cover?.type === 'image' && drawn(m, cover),
      cover?.type === 'image' && analysis(m, cover),
      h('section', {}, h('h2', {}, '음성'), ...all.filter((a) => a.type !== 'image').map(sound), h('div', { class: 'row' }, 'MediaRecorder' in window && rec, h('label', { class: 'btn quiet', for: 'more' }, '사진·영상·음성 더하기'), more)),
      h('section', {}, h('div', { class: 'headrow' }, h('h2', {}, '이어진 기억'), button('직접 잇기', () => void link(m), 'link')),
        rel.length ? h('div', { class: 'links' }, rel.map((r) => h('div', {}, strip([r.memory], () => nameOf(r.memory)), h('small', { class: 'mute' }, showPlace() ? r.why : r.pinned ? r.why : '이어진 기억'), button('끊기', () => void unlink(m, r.memory.id), 'link', { 'aria-label': `${nameOf(r.memory)}와 끊기` })))) : h('p', { class: 'mute' }, '날짜, 장소, 사람, 태그가 겹치는 기억이 생기면 여기에 이어집니다.')),
      like.length > 0 && h('section', {}, h('h2', {}, '분위기가 비슷한 사진'), h('p', { class: 'mute' }, '사진의 색과 밝기를 견준 결과입니다.'), strip(like.map((x) => x.memory))),
      m.history.length > 0 && h('details', {}, h('summary', {}, `수정 이력 ${m.history.length}번`), h('ol', { class: 'history' }, [...m.history].reverse().map((c) => h('li', {}, h('time', {}, fmtLong(c.at)), h('ul', {}, Object.entries(c.before).filter(([k]) => FIELD[k]).map(([k, v]) => h('li', {}, `${FIELD[k]} 이전 값: ${show(k, v)}`))), button('이때 내용으로', () => void save(revert(c), '이전 내용으로 되돌렸습니다.'), 'link'))))),
      file && h('details', {}, h('summary', {}, '파일 정보'), h('dl', { class: 'facts' }, row('파일', file.fileName), row('크기', `${file.width ? `${file.width}×${file.height}, ` : ''}${size(file.fileSize)}`), ...meta.map(([k, v]) => row(k, v)), row('담은 날', fmtDate(m.createdAt)))),
      h('div', { class: 'row tail' },
        cover?.type === 'image' && button('AI 태그 제안', () => void askLabels(m), 'quiet'),
        cover?.type === 'image' && h('a', { class: 'btn quiet', href: `#/in/${m.id}` }, '사진 속으로'),
        cover?.type === 'image' && h('a', { class: 'btn quiet', href: `#/walk/${m.id}` }, '입체로 걷기'),
        file && button('원본 저장', () => void getFile(file.id, 'original').then((b) => b && saveAs(b, file.fileName)), 'quiet'),
        all.length > 1 && file && button('이 파일만 지우기', () => void drop(file), 'quiet'),
        !m.isArchived && !m.deletedAt && button('따로 보관', () => void putMemories([{ ...m, isArchived: true }]).then(() => toast('타임라인에서 빼고 보관함에 두었습니다.', { action: ['되돌리기', () => void putMemories([m])] })), 'quiet'),
        m.deletedAt ? button('완전히 지우기', () => void erase(m), 'danger') : button('휴지통으로', () => void trash(m), 'danger')),
    ].flat().filter(Boolean) as Node[]));
  }
  const revert = (c: Change) => {
    const p = Object.fromEntries(Object.entries(c.before).map(([k, v]) => [k, v ?? undefined])) as Partial<MemoryRecord>;
    return 'capturedAt' in p ? { ...p, dateSource: 'user' as const } : p;
  };
  const omit = (m: MemoryRecord) => {
    const { deletedAt: _, ...rest } = m;
    return rest;
  };
  async function trash(m: MemoryRecord) {
    const s = order();
    const next = s[s.indexOf(m.id) + 1] ?? s[s.indexOf(m.id) - 1];
    await putMemories([{ ...m, deletedAt: Date.now() }]);
    if (next) location.replace(`#/m/${next}`);
    else d.close();
    toast('휴지통에 넣었습니다. 30일 뒤에 지워집니다.', { action: ['되돌리기', () => void putMemories([m])] });
  }
  async function erase(m: MemoryRecord) {
    if (!(await confirm('완전히 지우기', '이 기억과 원본 파일을 이 브라우저에서 지웁니다. 되돌릴 수 없습니다.', '완전히 지우기'))) return;
    d.close();
    await purge([m.id]);
    toast('완전히 지웠습니다.');
  }

  async function go(next: string) {
    if (!memories.has(next)) {
      d.close();
      return toast('그 기억은 지금 이 브라우저에 없습니다.');
    }
    recorder?.stop();
    cur = next;
    editing = false;
    const m = get()!;
    panel.scrollTop = 0;
    draw();
    await showMedia(coverOf(m) ?? mediaOf(m)[0]);
    drawFilm(m);
    void touch(next).catch(() => {});
  }

  d.append(h('div', { class: 'left' }, stage, film), panel);
  d.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).matches('input, textarea, select, audio, video') || document.querySelectorAll('dialog[open]').length > 1) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === '+' || e.key === '=') zoom?.by(1.4);
    else if (e.key === '-') zoom?.by(1 / 1.4);
    else if (e.key === 'f') void full();
    else return;
    e.preventDefault();
  });
  // 고치던 글이 Esc 한 번에 사라지지 않게 한다
  d.addEventListener('cancel', (e) => {
    if (!editing) return;
    e.preventDefault();
    editing = false;
    draw();
  });
  const off = onChange((ids) => {
    const m = get();
    if (!ids.includes(cur) || editing) return;
    if (!m) return d.close();
    if (!mediaOf(m).some((a) => a.id === shown)) void showMedia(coverOf(m) ?? mediaOf(m)[0]);
    draw();
  });
  let silent = false;
  d.addEventListener('close', () => {
    off();
    recorder?.stop();
    release(d);
    free(stageUrls);
    free(panelUrls);
    if (document.fullscreenElement) void document.exitFullscreen();
    document.body.append(...d.querySelectorAll('.toast'));
    d.remove();
    if (!silent) leave();
  });
  document.body.append(d);
  d.showModal();
  void loadVectors().catch(() => {}).then(() => go(id));
  return Object.assign({ close: () => ((silent = true), d.close()) }, { go });
}
export type Detail = ReturnType<typeof openDetail> & { go: (id: string) => Promise<void> };
