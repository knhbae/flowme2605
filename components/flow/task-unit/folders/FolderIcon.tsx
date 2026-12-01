// Parts rules v1.3 (1-4 폴더 색): CSS values, so dark mode can swap them (--fc-* in TuTodayV4.module.css .root). The stored key
// `indigo` stays; it now shows as a sky-side blue named 파랑 so it never reads as the cobalt of progress.
export const folderColors:Record<string,[string,string]> = {
  indigo:['파랑','var(--fc-indigo, #0f78b5)'],teal:['청록','var(--fc-teal, #13807a)'],green:['초록','var(--fc-green, #3d8a2f)'],amber:['노랑','var(--fc-amber, #946700)'],
  orange:['주황','var(--fc-orange, #c0560f)'],pink:['분홍','var(--fc-pink, #c23a6e)'],purple:['보라','var(--fc-purple, #7a46c9)'],slate:['회색','var(--fc-slate, #5f6470)'],
};
const shapes:Record<string,[string,React.ReactNode]> = {
  folder:['폴더',<><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></>],
  work:['가방',<><rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5M3.5 12.5h17"/></>],
  home:['집',<><path d="M4 11l8-6.5 8 6.5"/><path d="M6 9.5V19a1 1 0 0 0 1 1h3.5v-5h3v5H17a1 1 0 0 0 1-1V9.5"/></>],
  box:['상자',<><path d="M3.5 8l8.5-4 8.5 4v8.5L12 20.5l-8.5-4z"/><path d="M3.5 8L12 12l8.5-4M12 12v8.5"/></>],
  cake:['케이크',<><path d="M4.5 20h15M5.5 20v-6.5A1.5 1.5 0 0 1 7 12h10a1.5 1.5 0 0 1 1.5 1.5V20"/><path d="M5.5 16c1.1.8 2.2.8 3.3 0s2.2-.8 3.2 0 2.2.8 3.2 0 2.2-.8 3.3 0M12 12V9"/><path d="M12 4.5c.9 1 1 2 0 2.6-1-.6-.9-1.6 0-2.6z"/></>],
  gift:['선물',<><rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3.5 9h17M12 9v11"/><path d="M12 9C10.5 6 7.5 5.5 7.5 7.3 7.5 8.6 9.5 9 12 9zM12 9c1.5-3 4.5-3.5 4.5-1.7 0 1.3-2 1.7-4.5 1.7z"/></>],
  heart:['하트',<><path d="M12 19.5s-7.5-4.4-7.5-10A4 4 0 0 1 12 7.2a4 4 0 0 1 7.5 2.3c0 5.6-7.5 10-7.5 10z"/></>],
  star:['별',<><path d="M12 4l2.4 5 5.4.7-4 3.7 1 5.4L12 16.2 7.2 18.8l1-5.4-4-3.7 5.4-.7z"/></>],
  book:['책',<><path d="M4.5 5.5A1.5 1.5 0 0 1 6 4h13.5v13H6a1.5 1.5 0 0 0-1.5 1.5z"/><path d="M4.5 18.5A1.5 1.5 0 0 0 6 20h13.5v-3"/></>],
  pencil:['연필',<><path d="M15.5 4.5l4 4L9 19H5v-4z"/><path d="M13 7l4 4"/></>],
  fit:['운동',<><path d="M6.5 7.5v9M17.5 7.5v9M3.5 10v4M20.5 10v4M6.5 12h11"/></>],
  plane:['비행기',<><path d="M12 3c.8 0 1.3.7 1.3 1.6V10l7.2 4v2l-7.2-2.2V18l2.2 1.7V21L12 20l-3.5 1v-1.3l2.2-1.7v-4.2L3.5 16v-2l7.2-4V4.6C10.7 3.7 11.2 3 12 3z"/></>],
  cart:['장보기',<><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/><path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H6.6"/></>],
  wallet:['지갑',<><rect x="3.5" y="6.5" width="17" height="13" rx="2.5"/><path d="M20.5 11h-4a2 2 0 0 0 0 4h4M6 6.5l9-3 1 3"/></>],
  leaf:['잎',<><path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14z"/><path d="M5 19l8-8"/></>],
  car:['자동차',<><path d="M5 11l1.6-4.2A1.5 1.5 0 0 1 8 5.8h8a1.5 1.5 0 0 1 1.4 1L19 11"/><rect x="3.5" y="11" width="17" height="6" rx="1.5"/><path d="M6.5 17v2M17.5 17v2M7 14h.01M17 14h.01"/></>],
  health:['건강',<><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/></>],
  music:['음악',<><path d="M9 17.5V5.5l10-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/></>],
  flag:['깃발',<><path d="M5.5 21V4M5.5 4.5h11l-2 3.5 2 3.5h-11"/></>],
  people:['사람들',<><circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="16.5" cy="9.5" r="2.5"/><path d="M15.5 14.2A4.5 4.5 0 0 1 20.5 19"/></>],
  flow:['Flow',<><circle cx="5.5" cy="6" r="2"/><path d="M7.5 6h7a3 3 0 0 1 0 6h-5a3 3 0 0 0 0 6h7"/><circle cx="18.5" cy="18" r="2"/></>],
};
export const folderIcons = Object.entries(shapes).filter(([key])=>key!=='flow').map(([key,[name]])=>({key,name}));
export function FolderIcon({icon,color,size=24}:{icon?:string|null;color?:string|null;size?:number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" style={{stroke:folderColors[color??'']?.[1]??'currentColor'}}
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{(shapes[icon??'']??shapes.folder)[1]}</svg>;
}
