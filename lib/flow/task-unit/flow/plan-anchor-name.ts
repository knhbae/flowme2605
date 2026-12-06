/** Reads the anchor name written in a Flow plan, for example "기준 날: 아기 생일". */
export function planAnchorName(planText: string | null | undefined): string | null {
  if (!planText) return null;
  const match = /^\s*기준\s*날\s*[:：]\s*(.+?)\s*$/m.exec(planText.replace(/\r\n?/g, '\n'));
  return match && match[1] ? match[1] : null;
}
