// 링크 칸: the grey 16px chain icon, drawn like the other 자세히 row icons (detail-icons.tsx DIcon). Lazy (TaskDetail).
const LINK_PATH = 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1';

export function LinkIcon({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-v4-dicon="link"><path d={LINK_PATH} /></svg>;
}
