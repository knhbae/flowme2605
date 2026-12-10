// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): the lines of a paste, read as it happens (the line's input, first screen). What the
// paste then does — asking, its notice, 되돌리기 — is in paste-lines.ts, which loads with the line that takes it (fix1 G-02).

/** One paste makes this many tasks at most. */
export const PASTE_MAX = 50;
export type PasteList = {
  /** One title per line, PASTE_MAX at most. */
  items: string[];
  /** Blank lines left out (a last line break is not one). */
  blank: number;
  /** Lines past PASTE_MAX, left out. */
  cut: number;
  /** '한 줄로 넣기': every line, joined by a space. */
  line: string;
  /** 부탁 링크 (ASK-LINK v1.1 2절 1·9절, Codex 2차 FIX 3): one line that reads like an ask; the line offers the ask draft. */
  ask?: true;
};

// A list mark at the start of a line: '-', '*', '•' (with a checkbox after it or not), '1.' · '12)', or a checkbox alone.
const MARK = /^(?:[-*•]\s*(?:\[[ xX]?\]\s*)?|\d{1,2}[.)]\s+|\[[ xX]?\]\s*)/;
// The control characters a title never keeps (cleanInput's set, tab included).
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** The lines of a paste; null when it is one line (it is pasted as it was). */
export function pasteList(raw: string): PasteList | null {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length < 2) return null;
  if (lines.at(-1)!.trim() === '') lines.pop();
  let blank = 0;
  const all: string[] = [];
  for (const line of lines) {
    const text = line.replace(CONTROL, ' ').trim().replace(MARK, '').trim();
    if (text) all.push(text); else blank++;
  }
  return { items: all.slice(0, PASTE_MAX), blank, cut: Math.max(0, all.length - PASTE_MAX), line: all.join(' ') };
}

// ASK-LINK v1.1 9절: at first an ask is a line with '~까지' or '해줘·부탁'; a wrong guess is one line to ignore.
const ASK_WORDS = /까지|해\s*줘|해\s*주세요|부탁/;
/** One pasted line that reads like an ask (a 카톡 "아빠 토요일까지 장보기 좀 해줘 (우유, 계란, 두부)"); null otherwise. */
export function askPaste(raw: string): PasteList | null {
  const one = raw.trim();
  if (!one || /[\r\n]/.test(one) || one.length > 300) return null;
  const text = one.replace(CONTROL, ' ').trim();
  return ASK_WORDS.test(text) ? { items: [text], blank: 0, cut: 0, line: text, ask: true } : null;
}
