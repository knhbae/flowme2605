/**
 * "N명이 가져갔어요" on the public Flow page. The server already answers null to anon below 3 (Codex security review
 * P2-3, 20261123190000); the screen also shows nothing for null, non-numbers or anything below 3, so a small group that
 * took a shared link is never visible.
 */
export const IMPORTERS_FLOOR=3;
export function importersLine(count:unknown):string|null{
  return typeof count==='number'&&Number.isInteger(count)&&count>=IMPORTERS_FLOOR?count+'명이 가져갔어요':null;
}
