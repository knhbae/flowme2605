// 끝이 있는 폴더 v1.2: the 기준 날 mark where the old ⚑ sat in a sheet or a page line (Flow 보내기·받기·붙여 넣기, 공개 페이지).
// The same two-tone calendar as an 일정 (line/EventMark) with '기준' beside it. No CSS module: these sheets load without one.
export function BaseDayTag({ size = 16 }: { size?: number }) {
  return (
    <span role="img" aria-label="기준 날" data-base-day-mark=""
      style={{ display: 'inline-flex', alignItems: 'center', gap: 2, flex: 'none', color: '#5b34a3' }}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ display: 'block', flex: 'none' }}>
        <rect x="3" y="4.5" width="18" height="16.5" rx="3" fill="#efe7fb" stroke="#5b34a3" strokeWidth="1.6" />
        <path d="M3 7.5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3V10H3z" fill="#5b34a3" />
        <path d="M8 2.5v4M16 2.5v4" stroke="#5b34a3" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <small aria-hidden="true" style={{ fontSize: 9, lineHeight: 1, fontWeight: 700, letterSpacing: '-.02em', whiteSpace: 'nowrap' }}>기준</small>
    </span>
  );
}
