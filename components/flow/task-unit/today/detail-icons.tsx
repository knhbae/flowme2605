// 자세히 한 뼈대 (묶음 5, 12/1 밤): the grey 16px icons at the left of each 자세히 row (detail-move-v1.html). Lazy (TaskDetail).
const PATHS = {
  rec: 'M12 3a9 9 0 1 0 9 9M12 7v5l3 2',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  hour: 'M6 3h12M6 21h12M7 3c0 5 10 6 10 9s-10 4-10 9M17 3c0 5-10 6-10 9',
  rule: 'M4 12a8 8 0 0 1 14-5M20 12a8 8 0 0 1-14 5M18 3v4h-4M6 21v-4h4',
  due: 'M5 21V4M5 4h11l-2 4 2 4H5',
  folder: 'M3 6h6l2 2h10v11H3z',
  sub: 'M6 4v10a3 3 0 0 0 3 3h9M14 13l4 4-4 4',
  memo: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  place: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  cost: 'M4 7h16v10H4zM12 9.5v5M9.5 12h5',
  supplies: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2',
  photo: 'M4 7h4l2-2h4l2 2h4v12H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
} as const;
export type DetailIconName = keyof typeof PATHS;
export const EXTRA_ICON: Record<string, DetailIconName> = { place: 'place', cost: 'cost', supplies: 'supplies', duration: 'hour' };

export function DIcon({ name, className }: { name: DetailIconName; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-v4-dicon={name}><path d={PATHS[name]} /></svg>;
}
