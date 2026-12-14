// 자세히 한 뼈대 (묶음 5, 12/1 밤, style-mockup/detail-move-v1.html 2·3·5·8절): the pure rules behind TaskDetail's order.
// Ordinary, repeat and 하는 중 share one skeleton: 체크·제목 → 기록 → 언제 (날짜·시간, 걸리는 시간) → 하위 할 일 → 폴더 → 메모·알림 →
// 값 있는 추가 항목 → '+' 칩 → 선 아래 복사·지우기. An item with a value leaves the chips and shows as its row.

/** The toast of the '사진·파일' chip (결정 12/1: photos and files are plan-only for now). */
export const PHOTO_FILE_NOTICE = '사진·파일은 아직 지원하지 않아요. 지금은 링크로 붙여 두세요.';
/** The '링크' chip while LINKS_WRITE is off: links live in the memo. */
export const LINK_IN_MEMO_NOTICE = '메모에 주소를 붙이면 링크로 열려요.';

export type DetailKind = 'task' | 'sub' | 'ongoing' | 'repeat';
/** The section order (data-v4-dsec) of each kind; a section without anything to show is left out by the caller. */
export const DETAIL_SECTIONS: Record<DetailKind, readonly string[]> = {
  // 묶음 5 2단계: 링크 (links) and 이어진 일 (after, top-level ordinary tasks only) come after 메모·알림.
  task: ['title', 'record', 'when', 'subtasks', 'where', 'notes', 'links', 'after', 'extra'],
  ongoing: ['title', 'record', 'when', 'subtasks', 'where', 'notes', 'links', 'after', 'extra'],
  repeat: ['title', 'record', 'when', 'subtasks', 'where', 'notes', 'links', 'extra'],
  // A subtask has no subtasks of its own and follows the folder of the task above it. 다음 묶음 C⑤: its '이 단계 기록' sits under 언제.
  sub: ['title', 'when', 'record', 'where', 'notes', 'links', 'extra'],
};

export type ChipKey = 'sub' | 'due' | 'repeat' | 'kind' | 'place' | 'cost' | 'supplies' | 'after' | 'link' | 'photo' | (string & {});
export type Chip = { key: ChipKey; label: string };
export type ChipInput = {
  kind: DetailKind;
  /** Nothing can be changed (read-only store, past repeat rule): no chips at all. */
  readOnly: boolean;
  /** The 하위 할 일 section is showing (it has subtasks, or one is being written). */
  subtasksShown: boolean;
  /** 마감 has a value or its picker is open (normal tasks only). */
  dueShown: boolean;
  /** No 마감 on this row (an 일정 or a 기준 날, event-read dueAllowed): no '+ 마감'. */
  noDue?: boolean;
  /** Made from a repeat (반복에서 만든 일): its 반복 row shows instead. */
  repeatFrom: boolean;
  /** No '+ 반복' (an 일정: 반복 일정 waits for 2b). */
  noRepeat?: boolean;
  /** The '목표 / 기록 종류' chip (a check task whose 기록 row and choices are folded). */
  kindChip: boolean;
  /** The extra keys without a value (장소 · 비용 · 준비물; 걸리는 시간 always has its row under 언제). */
  emptyExtras: readonly string[];
  /** Extras cannot be written (a repeat before REPEAT_EXTRAS_WRITE). */
  extrasLocked: boolean;
  /** The 링크 group shows (it has links or one is being added; LINKS_WRITE off: the memo already has a link). */
  hasLink: boolean;
  /** The '+ 이어진 일' chip (묶음 5 2단계): a top-level task without a link either way, not done. */
  afterChip?: boolean;
};
const EXTRA_LABEL: Record<string, string> = { place: '장소', cost: '비용', supplies: '준비물' };

/**
 * The 마감 picker shows only while the row can take a 마감 (Codex 2f29811f): when a sync gives the row the 일정 marker while
 * the picker is open (a moved 기준 날), it closes on that render instead of offering a choice the save refuses.
 */
export const duePickerOpen = (open: boolean, allowed: boolean): boolean => open && allowed;

/** '+' chips in the mockup order: 하위 할 일 · 마감 · 반복 · (목표 / 기록 종류) · 장소 · 비용 · 준비물 · (이어진 일) · 링크 · 사진·파일. */
export function detailChips(i: ChipInput): Chip[] {
  if (i.readOnly) return [];
  const out: Chip[] = [];
  const root = i.kind !== 'sub';
  if (root && !i.subtasksShown) out.push({ key: 'sub', label: '하위 할 일' });
  if ((i.kind === 'task' || i.kind === 'sub' || i.kind === 'ongoing') && !i.dueShown && !i.noDue) out.push({ key: 'due', label: '마감' });
  // 하는 중 has no '+ 반복' (mockup 3절); a subtask cannot repeat on its own.
  if (i.kind === 'task' && !i.repeatFrom && !i.noRepeat) out.push({ key: 'repeat', label: '반복' });
  if (i.kindChip) out.push({ key: 'kind', label: '목표 / 기록 종류' });
  if (!i.extrasLocked) for (const key of i.emptyExtras) if (key !== 'duration') out.push({ key, label: EXTRA_LABEL[key] ?? key });
  if (i.afterChip) out.push({ key: 'after', label: '이어진 일' });
  if (!i.hasLink) out.push({ key: 'link', label: '링크' });
  out.push({ key: 'photo', label: '사진·파일' });
  return out;
}

/** '시작 11/28 · 4일째' (a start written after today reads today, as the 하는 중 row does). */
export function ongoingSinceText(startedOn: string, today: string, daysBetween: (a: string, b: string) => number): string {
  const start = startedOn > today ? today : startedOn;
  const n = Math.max(0, Math.round(daysBetween(start, today))) + 1;
  return '시작 ' + Number(start.slice(5, 7)) + '/' + Number(start.slice(8)) + ' · ' + n + '일째';
}
