// 찾은 기억만 근거로 짧은 글을 쓴다. 모델이 지어낸 해나 장소가 있으면 그 문장은 버린다.
import { placeNames } from '../data/places';
import { josa } from '../data/query';
import type { MediaAsset, MemoryRecord } from '../data/types';
import { chat, type Say } from './brain';

const MAX = 8;
export function sourceLines(list: MemoryRecord[], media: (m: MemoryRecord) => MediaAsset[]): string[] {
  return list.slice(0, MAX).map((m) => {
    const d = new Date(m.capturedAt);
    const said = media(m).map((a) => a.transcript).filter(Boolean).join(' ');
    const who = m.people.length ? `${josa(m.people.join(', '), '과', '와')} 함께 ` : '';
    // 표처럼 주면 작은 모델이 그대로 베껴 쓰므로 문장으로 준다
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일. ${who}${m.location}${m.title ? ` '${m.title}'` : ''}. ${`${m.description} ${said}`.trim().slice(0, 200)}`.replace(/\s+\./g, '.').trim();
  });
}

/** 근거에 없는 연도·지명이 든 문장을 뺀다 */
export function ground(text: string, lines: string[]): string {
  const src = lines.join('\n');
  return text
    .split(/(?<=[.!?。])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => {
      if (!s || !/[가-힣]/.test(s)) return false;
      if ([...s.matchAll(/(\d{4})\s*년/g)].some((m) => !src.includes(`${m[1]}년`))) return false;
      return placeNames.every((n) => !s.includes(n) || src.includes(n));
    })
    .join(' ');
}

export async function summarize(list: MemoryRecord[], media: (m: MemoryRecord) => MediaAsset[], say?: Say): Promise<string> {
  const lines = sourceLines(list, media);
  const out = await chat(
    '사용자의 기록을 이어지는 글로 다듬으세요. 한국어 존댓말로 두세 문장만 씁니다. 기록에 있는 말만 쓰고 장소, 사람, 감정, 사건을 새로 만들지 마세요. 목록, 번호, 제목은 쓰지 마세요.',
    `기록:\n${lines.join('\n')}\n\n위 기록을 두세 문장의 글로 써 주세요.`,
    say,
  );
  return ground(out, lines);
}
