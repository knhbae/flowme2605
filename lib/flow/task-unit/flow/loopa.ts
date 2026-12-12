import { CHANGED_STEP_QA, FIRST_CUT_QA } from './first-cut-qa';
/**
 * 따라 하기 고리 A (MVP 2·3단계, REQ-v1.md v1.2.3): the switches, the assumptions taken before the user's answers, and the
 * pure rules the screens share. Everything here is off by default; with every switch off the app looks exactly as next26.
 *
 * 순서 1 (a) 만든 사람 표시 + 주의할 점 한 줄 ............ LOOPA_CREATOR
 * 순서 4 (c) 끝낼 때 바의 한 줄 (Flow 단계, DB 함수) ...... FLOW_NOTES_WRITE
 * 순서 5 (d) 받는 페이지의 한 줄·사람 수 + (e) 신고·운영자 숨기기·'무엇이 공개되나', 그리고 (c)의 공개 스위치
 *        .............................................. FLOW_NOTES_PUBLIC (d와 e는 이 하나로 함께 켜진다: 신고 없이 남의 글이
 *        보이는 일이 없게. 쓰기 스위치가 꺼져 있으면 공개도 꺼진 것으로 본다)
 */
export const LOOPA_CREATOR: boolean = FIRST_CUT_QA;
export const FLOW_NOTES_WRITE: boolean = FIRST_CUT_QA;
export const FLOW_NOTES_PUBLIC: boolean = FIRST_CUT_QA;
/**
 * ★9 따라 하는 사람 수 (Fable P1-1): its own switch, apart from FLOW_NOTES_WRITE. While off the bar sends no 'follow' and the
 * server refuses it, so turning the line writing on counts nobody. Turn on only with ★9 answered and a way to turn it off
 * on screen (UX-GAPS G3). When on, the bar sends it once a step is done (the DB counts from one finished step).
 */
export const FLOW_FOLLOW_COUNT: boolean = FIRST_CUT_QA;
/**
 * 첫 판 6 만든 사람 숨기기 (REQ 3-1, 시안 11-1·12-1): the maker hides a 후기 on their own page; everyone sees
 * '만든 사람이 숨긴 후기 N개' under that step. Needs the DB delta reviews-first-cut; off until then.
 */
export const FLOW_MAKER_HIDE: boolean = FIRST_CUT_QA;
/** 첫 판 5 (총괄 12/12): one account turns at most this many 후기 public a day (Asia/Seoul); the rest are saved 나만 보여요. */
export const PUBLIC_NOTES_DAY_CAP = 5;

/** (d)·(e) and the bar's public switch: never on without the write switch. */
export const notesPublicOn = (write = FLOW_NOTES_WRITE, pub = FLOW_NOTES_PUBLIC): boolean => write && pub;

/**
 * ★9~★13: the user has not answered yet (12/12). The recommended answers are assumed here, in one place, so a different
 * answer is one edit. The DB bundle (runbooks/mvp-stage3-db-draft README 2절) takes the same assumptions.
 */
export const LOOPA_ASSUME = {
  /** ★9 따라 하는 사람 수: counted by default (the import sheet's check starts on), and it can be turned off. Sent only while FLOW_FOLLOW_COUNT is on. */
  followCountedByDefault: true,
  /** ★10 바깥 AI (12/12 사용자 '다른 안'): only the 내가 쓴 글 the rules could not split, to a small cheap model. Behind PASTE_SPLIT_AI. */
  outsideAi: true,
  /** ★11 숨기기 (12/12 사용자 '다른 안'): the maker may hide on their own page too; the hidden count shows to everyone. */
  hideByOperatorOnly: false,
  /** ★12 고친 판: the same address (the DB groups versions by root_id). */
  editedVersionSameAddress: true,
  /** ★13 앞 판의 한 줄: still shown on the new version (grouped by root, not by flow_id). */
  earlierVersionNotesShow: true,
} as const;

/** REQ (a): field limits. The server takes authorLabel up to 100 and page.warn up to 1000; the screen holds these. */
export const CREATOR_NAME_MAX = 20;
export const CREATOR_WARN_MAX = 60;
/** REQ (c): one line, 80 characters (tu_flow_note_v1). */
export const FLOW_NOTE_MAX = 80;
/** The text a 후기 keeps once its writer deleted it but the row has to stay (reviews-first-cut: the maker had hidden it). */
export const FLOW_NOTE_CLEARED = '(지운 글)';
/** REQ (d): the newest line of a step is open; up to 3 per step, then "더 보기". Over 3 on the page, a chip under the head. */
export const STEP_NOTES_SHOWN = 3;
export const NOTES_CHIP_FROM = 4;

// ───────── (a) 만든 사람 표시 ─────────

/** https only, one address; anything else is not taken. */
export function channelUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 300 || /\s/.test(text) || !/^https:\/\//i.test(text)) return null;
  try {
    const u = new URL(text);
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password && u.href.length <= 300 ? u.href : null;
  } catch { return null; }
}

/** Where the channel is, read from the address: 유튜브, 인스타그램, 네이버 블로그, 티스토리, or the domain. */
export function channelPlace(url: string): string {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return '채널'; }
  host = host.replace(/^(www|m)\./, '');
  if (host === 'youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com')) return '유튜브';
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) return '인스타그램';
  if (host === 'blog.naver.com' || host.endsWith('.blog.naver.com')) return '네이버 블로그';
  if (host.endsWith('.tistory.com') || host === 'tistory.com') return '티스토리';
  return host || '채널';
}

export type CreatorLine = { name: string; channel: { url: string; place: string } | null };
/**
 * The receiving page's line under the title: "만든 사람 소라 · 유튜브 ↗" / "만든 사람 소라" / "만든 사람의 채널 ↗".
 * Null when both are empty (the page stays as it was). Only a 'mine' source with an https address counts as a channel.
 */
export function creatorLine(draft: { authorLabel?: string; source?: { kind?: string; url?: string } }): CreatorLine | null {
  const name = (draft.authorLabel ?? '').trim().slice(0, CREATOR_NAME_MAX);
  const url = draft.source?.kind === 'mine' ? channelUrl(draft.source.url ?? '') : null;
  if (!name && !url) return null;
  return { name, channel: url ? { url, place: channelPlace(url) } : null };
}
export const CREATOR_CHANNEL_REL = 'nofollow ugc noopener';
export const CREATOR_WARN_LEAD = '먼저 알아 둘 점: ';
export const CREATOR_FIELDS_NOTE = '별명·채널·주의할 점은 링크를 연 누구나 봐요.';

export type CreatorFields = { name: string; channel: string; warn: string };
export const NO_CREATOR: CreatorFields = { name: '', channel: '', warn: '' };

/** The channel shares the source slot. Only the author's own work can use the three fields. */
export function withCreator<T extends { authorLabel: string; source: { kind: 'mine' | 'official' | 'permission'; label: string; url: string }; page?: unknown }>(
  draft: T, fields: CreatorFields,
): T {
  if (draft.source.kind !== 'mine') return draft;
  const name = fields.name.trim().slice(0, CREATOR_NAME_MAX);
  const url = channelUrl(fields.channel) ?? '';
  const warn = fields.warn.trim().slice(0, CREATOR_WARN_MAX);
  if (!name && !url && !warn) return draft;
  return {
    ...draft,
    authorLabel: name,
    source: url ? { kind: 'mine', label: '', url } : draft.source,
    ...(warn ? { page: { check: '', where: '', left: '', checkedOn: null, cover: null,
      ...(draft.page && typeof draft.page === 'object' ? draft.page : {}), warn } } : {}),
  };
}

type CreatorHistory = readonly { link?: true; ask?: unknown; published?: { authorLabel?: string; source?: { kind?: string; url?: string }; page?: { warn?: string } | null; publishedAt?: string } | null }[] | undefined;

/** Local suggestions are separate from the draft. A link in the pasted text might be a shop, not the creator's channel. */
export function creatorSuggestions(flows: CreatorHistory, planText = ''): CreatorFields {
  let best = NO_CREATOR, at = '';
  for (const f of flows ?? []) {
    const p = f.published;
    if (!f.link || f.ask || !p || p.source?.kind !== 'mine') continue;
    const when = p.publishedAt ?? '';
    if (best !== NO_CREATOR && when <= at) continue;
    const url = channelUrl(p.source.url ?? '') ?? '';
    best = { name: (p.authorLabel ?? '').slice(0, CREATOR_NAME_MAX), channel: url, warn: (p.page?.warn ?? '').slice(0, CREATOR_WARN_MAX) };
    at = when;
  }
  for (const match of planText.matchAll(/https:\/\/[^\s<>"']+/gi)) {
    const url = channelUrl(match[0].replace(/[.,;!?)\]}]+$/, ''));
    if (url) return { ...best, channel: url };
  }
  return best;
}

/** A new send remembers only the nickname, including a deliberately blank one. */
export function lastCreatorFields(flows: CreatorHistory): CreatorFields {
  return { ...NO_CREATOR, name: creatorSuggestions(flows).name };
}

// ───────── (e) 전화번호·주소 모양 경고 (tu_flow_pii_v1과 같은 모양을 화면에서 먼저 본다) ─────────

const PII_PATTERNS: RegExp[] = [
  /(?:\+?82[-.\s]?)?0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/g, // 010-1234-5678, 02-123-4567, 0212345678
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // 이메일
  /[가-힣A-Za-z0-9]+동\s?\d+\s?호/g, // ○○동 ○○호
  /\d+\s?동\s?\d+\s?호/g, // 101동 202호
  /[가-힣0-9]+(?:로|길)\s?\d+(?:-\d+)?(?:번길\s?\d+)?/g, // ○○로 12, ○○길 3
  /\d[\d-]{9,}\d/g, // 숫자 10자리 넘음 (계좌번호 모양)
  // Gemini 12/12: addresses that lead elsewhere (also the first line against 광고·도배).
  /(?:https?:\/\/|www\.)\S+/gi, // 링크
  /(?<![A-Za-z0-9._%+-])@[A-Za-z0-9._]{3,30}/g, // @아이디
  /(?:카톡|카카오톡|오픈채팅|오픈톡|텔레그램|라인)\s?(?:아이디|ID|id)?\s?[:：]?\s?[A-Za-z0-9._-]{3,}/g, // 메신저 아이디
];
/** Pieces that look like a phone number, an e-mail, an address or an account number. Dates and times (12.11, 1:02:30) are not. */
export function piiPieces(text: string): string[] {
  const out: string[] = [];
  for (const re of PII_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const piece = m[0];
      if (re === PII_PATTERNS[5] && piece.replace(/\D/g, '').length <= 10) continue;
      if (!out.includes(piece)) out.push(piece);
    }
  }
  return out;
}
export const hasPii = (text: string): boolean => piiPieces(text).length > 0;
/** [그 부분 지우기]: only the pieces go; spaces left behind are tidied. */
export function stripPii(text: string): string {
  let next = text;
  for (const piece of piiPieces(text)) next = next.split(piece).join('');
  return next.replace(/\s{2,}/g, ' ').trim();
}
export const PII_WARNING = '연락처·주소처럼 보이는 글이 있어요. 링크가 있으면 누구나 볼 수 있어요.';

// ───────── (c) 끝낼 때 바: Flow 단계 찾기 ─────────

export type FlowStepOrigin = { flowId: string; versionId?: string; stepId: string; flowTitle: string; stepIndex: number; stepCount: number; stepTitle: string };
type ImportLike = { folderId: string; undone: boolean; flow: { flowId: string; versionId?: string; title: string; steps: readonly { id: string; title: string }[] }; items: readonly { id: string; stepId: string; parentId?: string | null }[] };
/** The Flow step a top-level task came from (a received folder's import that is not undone), or null for my own task. */
export function flowStepOf(imports: readonly ImportLike[] | undefined, task: { id: string; folder_id?: string | null; parent_id?: string | null } | undefined): FlowStepOrigin | null {
  if (!imports || !task || task.parent_id || !task.folder_id) return null;
  for (const run of imports) {
    if (run.undone || run.folderId !== task.folder_id) continue;
    const item = run.items.find(i => i.id === task.id && !i.parentId);
    if (!item) continue;
    const index = run.flow.steps.findIndex(s => s.id === item.stepId);
    if (index < 0) continue;
    return { flowId: run.flow.flowId, ...(run.flow.versionId ? { versionId: run.flow.versionId } : {}),
      stepId: item.stepId, flowTitle: run.flow.title, stepIndex: index + 1, stepCount: run.flow.steps.length, stepTitle: run.flow.steps[index].title };
  }
  return null;
}
export const REVIEW_QUESTION = '어디서 막혔나요? 뭘 바꿔 보니 어땠나요?';
export const FLOW_NOTE_PLACEHOLDER = FIRST_CUT_QA ? REVIEW_QUESTION : '막힌 곳이나 바꾼 점이 있나요? (선택)';
export const FLOW_NOTE_PEN = '✎ 후기 남기기';
export const FLOW_NOTE_PUBLIC_LABEL = '다른 사람에게도 보이기 (이름 없이)';
/** Always under the switch (Gemini 12/12): '이름 없이' alone did not say how wide. */
export const FLOW_NOTE_PUBLIC_WIDE = '이 계획 링크를 연 누구나 그 단계 아래에서 봐요. 로그인 없이도요.';
/** 12/12 사용자: '한 줄' is '후기' on every screen of the loop; [공개로 저장] when the switch is on. */
export const FLOW_NOTE_SAVE = '저장';
export const FLOW_NOTE_SAVE_PUBLIC = '공개로 저장';
export const WHAT_IS_PUBLIC_TITLE = '무엇이 공개되나요?';
/** What the bar says after sending a Flow line (Fable P1-2·P1-3). */
export const FLOW_LINE_COPY = {
  shown: '저장했어요 · 다른 사람에게도 보여요',
  shownCut: '저장했어요 · 다른 사람에게는 앞 80자만 보여요',
  hidden: '저장했어요 · 운영자가 숨긴 후기라 다른 사람에게는 안 보여요',
  /** QA mvp-first #6: written again on a 후기 the maker hid (the row keeps the hide). */
  makerHidden: '저장했어요 · 만든 사람이 숨긴 후기라 다른 사람에게는 안 보여요',
  unsendable: '후기는 내 기록에 남았어요. 쓸 수 없는 글자뿐이라 다른 사람에게는 못 보여요.',
  failedPublic: '후기는 내 기록에 남았어요. 아직 다른 사람에게 안 보여요.',
  failedPrivate: '후기는 내 기록에 남았어요. 계획 단계에는 아직 못 이었어요.',
  failedAgain: '이번에도 못 보냈어요. 후기는 내 기록에 남아 있어요.',
  offFailed: '공개를 끄지 못했어요. 할 일 자세히에서 다시 꺼 주세요.',
  keptPrivate: '나만 보이게 저장했어요 · 할 일 자세히에서 공개할 수 있어요',
  /** 첫 판 5: the Flow's maker is not on the operator's invited list, so [공개로 저장] saved it 나만 보여요. */
  closed: '이 Flow는 아직 후기를 공개하지 않아요. 나만 보이게 저장했어요.',
  /** 첫 판 5: the day's public 후기 are used up. */
  capped: `오늘은 후기를 ${PUBLIC_NOTES_DAY_CAP}개까지 공개할 수 있어요. 이 후기는 나만 보이게 저장했어요.`,
} as const;
/**
 * Fable P0-1 (v1.3): whether a saved Flow line goes public. Only an explicit press ([공개 저장] or Enter) with the switch on
 * and no open PII warning; ✕, a tap outside, Esc or the bar timing out save it private.
 */
export const flowLinePublic = (o: { explicit: boolean; switchOn: boolean; piiOpen: boolean }): boolean => o.explicit && o.switchOn && !o.piiOpen;
export const flowBarSub = (o: FlowStepOrigin) => `${o.flowTitle} · ${o.stepIndex}단계`;


// ───────── (d) 받는 페이지 ─────────

/** F0.6.2: only true warrants '앞 판 기록'. Pre-delta replies have no flag. */
export type PublicNote = { id: string; month: string; body?: string; earlierVersion?: boolean; folded?: true; /** folded in this browser by its own report */ mine?: true };
export const PUBLIC_NOTES_PAGE_SIZE = 20;
export type ChangedStep = { versionId: string; stepId: string; note: { id: string; month: string; body: string } };
function readChangedStep(raw: unknown): ChangedStep | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { versionId, stepId, note } = raw as Partial<ChangedStep>;
  if (typeof versionId !== 'string' || typeof stepId !== 'string' || !note || typeof note.id !== 'string' || !note.id
    || typeof note.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(note.month)
    || typeof note.body !== 'string' || !note.body.trim() || 'folded' in note || Array.from(note.body).length > FLOW_NOTE_MAX) return;
  return { versionId, stepId, note: { id: note.id, month: note.month, body: note.body } };
}
export type PublicNotes = { changedStep?: ChangedStep; notes: number; steps: {
  id: string; total: number; notes: PublicNote[]; makerHidden?: number;
  /** Last visible note id, only when this step has another page. */
  nextAfter?: string;
}[]; people: { any: boolean; count: number | null; finished: number | null } };
/** The reply of flowme_tu_flow_notes_public_v1 read strictly; anything else is null (the page then shows nothing new). */
export function readPublicNotes(raw: unknown): PublicNotes | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.ok !== true || !Array.isArray(r.steps) || !r.people || typeof r.people !== 'object') return null;
  const p = r.people as Record<string, unknown>;
  const steps: PublicNotes['steps'] = [];
  for (const s of r.steps as unknown[]) {
    if (!s || typeof s !== 'object') continue;
    const st = s as Record<string, unknown>;
    if (typeof st.id !== 'string' || !Array.isArray(st.notes)) continue;
    const notes: PublicNote[] = [];
    for (const n of st.notes as unknown[]) {
      if (!n || typeof n !== 'object') continue;
      const x = n as Record<string, unknown>;
      if (typeof x.id !== 'string' || typeof x.month !== 'string' || !/^\d{4}-\d{2}$/.test(x.month)) continue;
      if (x.folded === true) notes.push({ id: x.id, month: x.month, folded: true });
      else if (typeof x.body === 'string' && x.body.trim()) notes.push({ id: x.id, month: x.month, body: x.body.slice(0, FLOW_NOTE_MAX),
        ...(typeof x.earlierVersion === 'boolean' ? { earlierVersion: x.earlierVersion } : {}) });
    }
    const makerHidden = typeof st.makerHidden === 'number' && Number.isSafeInteger(st.makerHidden) && st.makerHidden > 0 ? st.makerHidden : 0;
    const total = typeof st.total === 'number' && Number.isSafeInteger(st.total) && st.total >= notes.length ? st.total : notes.length;
    const last = notes.at(-1);
    const more = notes.length === PUBLIC_NOTES_PAGE_SIZE && total > notes.length && last?.body && st.nextAfter === last.id;
    if (notes.length || makerHidden) steps.push({ id: st.id, total, notes,
      ...(makerHidden ? { makerHidden } : {}), ...(more ? { nextAfter: last.id } : {}) });
  }
  const int = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
  const count = int(p.count), finished = int(p.finished);
  const changed = CHANGED_STEP_QA && readChangedStep(r.changedStep);
  return {
    ...(changed && steps.some(st => st.id === changed.stepId && st.notes.length > 0) && { changedStep: changed }),
    notes: steps.reduce((a, s) => a + s.total, 0),
    steps,
    // The server cuts below 6; the page cuts again so a number under 6 never shows.
    people: { any: p.any === true, count: count !== null && count >= 6 ? count : null, finished: count !== null && count >= 6 && finished !== null && finished >= 3 ? finished : null },
  };
}
/** A page is for one step. Its total replaces the old total, even when items were removed between reads. */
export function appendReviewPage(data: PublicNotes, stepId: string, afterNote: string, page: PublicNotes): PublicNotes | null {
  const current = data.steps.find(s => s.id === stepId);
  const next = page.steps[0];
  if (current?.nextAfter !== afterNote || page.steps.length !== 1 || next.id !== stepId) return null;
  const seen = new Set(current.notes.map(n => n.id));
  const added = next.notes.filter(n => {
    if (n.folded || seen.has(n.id)) return false;
    seen.add(n.id);
    return true;
  });
  if (!added.length || (next.nextAfter && next.nextAfter !== added.at(-1)?.id)) return null;
  const steps = data.steps.map(s => s === current ? { ...next, notes: [...current.notes, ...added] } : s);
  return { ...data, steps, notes: steps.reduce((sum, s) => sum + s.total, 0) };
}

/** "따라 하는 사람 7명 · 끝까지 한 사람 2명", or null (5명 이하: nothing on the public page). */
export function peopleLine(people: PublicNotes['people']): string | null {
  if (people.count === null) return null;
  return people.finished !== null ? `따라 하는 사람 ${people.count}명 · 끝까지 한 사람 ${people.finished}명` : `따라 하는 사람 ${people.count}명`;
}
export const noteMonth = (month: string) => `${Number(month.slice(5, 7))}월`;
/** Shown only in the browser that reported it (Gemini 12/12): others see the line gone, not a trace of the report. */
/** 첫 판 6 copy (REQ 3-1 '만든 사람도 숨기기'). */
export const MAKER_HIDE_COPY = {
  hide: '내 페이지에서 숨기기',
  hideWhat: "숨기면 이 단계 아래에 '만든 사람이 숨긴 후기 1개'가 누구에게나 보여요. 쓴 사람의 기록은 그대로예요.",
  restore: '되살리기',
  dimmed: '숨긴 후기 (나만 보여요)',
  mine: '만든 사람이 숨겼어요',
  failed: '바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;
export const makerHiddenLine = (n: number) => `만든 사람이 숨긴 후기 ${n}개`;
export type MakerHiddenNote = { id: string; stepId: string; month: string; body: string };
/** The maker's own list of 후기 they hid on this Flow (flowme_tu_flow_maker_hidden_v1), read strictly. */
export function readMakerHidden(raw: unknown): MakerHiddenNote[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.ok !== true || !Array.isArray(r.notes)) return null;
  return (r.notes as unknown[]).flatMap(n => {
    const x = (n && typeof n === 'object' ? n : {}) as Record<string, unknown>;
    return typeof x.id === 'string' && typeof x.stepId === 'string' && typeof x.month === 'string' && /^\d{4}-\d{2}$/.test(x.month)
      && typeof x.body === 'string' && x.body.trim() ? [{ id: x.id, stepId: x.stepId, month: x.month, body: x.body.slice(0, FLOW_NOTE_MAX) }] : [];
  });
}
export const FOLDED_NOTE = '신고해서 가렸어요. 운영자가 확인해요.';

export type OwnerStats = { people: number; finished: number; calendar: number | null; notes: number; notesWeek: number };
export function readOwnerStats(raw: unknown): OwnerStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
  const people = n(r.people), finished = n(r.finished), calendar = n(r.calendar), notes = n(r.notes), notesWeek = n(r.notesWeek);
  if (r.ok !== true || people === null || finished === null || finished > people || notes === null || notesWeek === null) return null;
  return { people, finished, calendar, notes, notesWeek };
}
/** The maker's own line (나만 보여요): exact numbers even under 6 (REQ v1.2). */
export function ownerLine(s: OwnerStats): string {
  const parts = ['내가 만든 Flow예요', `따라 하는 사람 ${s.people}명`, `끝까지 ${s.finished}명`, '(나만 보여요)'];
  // 12/12 Codex: one person may take the file twice, so it is a count of requests, never people.
  parts.push(s.calendar === null ? '캘린더 파일 요청 수를 불러오지 못했어요' : `캘린더 파일 요청 ${s.calendar}건 (사람 수와 따로 세요)`);
  if (s.notesWeek > 0) parts.push(`지난 7일 후기 ${s.notesWeek}개`);
  return parts.join(' · ');
}

// ───────── (e) 신고 ─────────

export const REPORT_REASONS = [
  { key: 'privacy', label: '개인정보가 보여요' },
  { key: 'spam', label: '광고·도배·상관없는 글' },
  { key: 'abuse', label: '욕설·괴롭힘' },
  { key: 'copied', label: '내 글을 베꼈어요' },
  { key: 'other', label: '그 밖에' },
] as const;
export type ReportReason = typeof REPORT_REASONS[number]['key'];
/** A one-line report has no '베꼈어요' (80 characters are rarely copied); that stays on 이 Flow 신고 (Gemini 12/12). */
export const reportReasonsFor = (noteId: string | null) => REPORT_REASONS.filter(r => noteId === null || r.key !== 'copied');
export const isReportReason = (v: unknown): v is ReportReason => REPORT_REASONS.some(r => r.key === v);
/** REQ v1.1: a line reported for 개인정보·욕설 folds at once on this page (the server folds it for everyone). */
export const foldsAtOnce = (reason: ReportReason) => reason === 'privacy' || reason === 'abuse';
export const REPORT_SENT = '신고를 받았어요. 운영자가 확인하고 처리해요.';
/** 개인정보·욕설: the line is already folded, so say so (Gemini 12/12). */
export const REPORT_SENT_FOLDED = '바로 가렸어요. 운영자가 확인하고 처리해요.';
export const REPORT_BODY_MAX = 200;

/** The same browser reports the same thing once (the server keeps no reporter). */
const reportKey = (flowId: string, noteId: string | null) => 'flowme:loopa-report:v1:' + flowId + ':' + (noteId ?? 'flow');
export function reportedHere(storage: Pick<Storage, 'getItem'> | null, flowId: string, noteId: string | null): boolean {
  try { return !!storage?.getItem(reportKey(flowId, noteId)); } catch { return false; }
}
export function rememberReport(storage: Pick<Storage, 'setItem'> | null, flowId: string, noteId: string | null) {
  try { storage?.setItem(reportKey(flowId, noteId), '1'); } catch { /* private window: the server still counts once per reason */ }
}

/** '무엇이 공개되나' 한 쪽 (REQ e, POLICIES 4·8절 세 줄). */
export const WHAT_IS_PUBLIC = {
  shown: ['만든 사람의 별명, 채널 링크, 주의할 점 한 줄', "'다른 사람에게도 보이기 (이름 없이)'를 켠 후기와 그 단계 이름, 쓴 달", '따라 하는 사람 수(6명부터)'],
  hidden: ['후기를 쓴 사람의 이름과 계정', '내 다른 할 일, 실제 날짜와 시각, 메모', '캘린더로만 받은 사람'],
  // Only what the screens offer: 할 일 자세히 (Fable P0-1) and the saved notice, and unchecking (Fable P0-2).
  anytime: ['끝낸 할 일 자세히에서 후기 공개하기·공개 끄기·지우기', '체크를 되돌리면 그 후기도 같이 내려가요', '이상한 글은 ⋯에서 신고해요', '만든 사람도 자기 페이지에서 후기를 숨길 수 있어요. 숨긴 수는 누구나 봐요.'],
  guess: '아는 사람끼리 나눈 Flow라면 내용과 시기로 누가 썼는지 짐작될 수 있어요.',
  handling: ['신고는 운영자가 보고 숨기거나 그대로 둬요.', '개인정보·욕설로 신고된 후기는 운영자가 볼 때까지 가려요.', '숨겨진 후기도 쓴 사람의 기록에는 그대로 남아요.'],
  maker: '만든 사람에게는 따라 하는 사람 수만 보여요(이름은 안 보여요).',
} as const;
