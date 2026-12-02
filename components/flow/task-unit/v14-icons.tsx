'use client';
import type { CSSProperties } from 'react';

export type V14IconName =
  | 'x'
  | 'back'
  | 'go'
  | 'down'
  | 'plus'
  | 'more'
  | 'cal'
  | 'folder'
  | 'flag'
  | 'link'
  | 'wait'
  | 'clock'
  | 'edit'
  | 'split'
  | 'archive'
  | 'trash'
  | 'share'
  | 'view'
  | 'undo'
  | 'info'
  | 'rep';

export function V14Icon({ name, size = 20, className, style }: {
  name: V14IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      style={style}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === 'x' && <path d="M6 6l12 12M18 6L6 18" />}
      {name === 'back' && <path d="M14.5 6l-6 6 6 6" />}
      {name === 'go' && <path d="M9.5 6l6 6-6 6" />}
      {name === 'down' && <path d="M6 9.5l6 6 6-6" />}
      {name === 'plus' && <path d="M12 5v14M5 12h14" />}
      {name === 'more' && (
        <>
          <circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </>
      )}
      {name === 'cal' && (
        <>
          <rect x="4" y="5" width="16" height="15" rx="2" />
          <path d="M4 10h16M9 3v4M15 3v4" />
        </>
      )}
      {name === 'folder' && <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />}
      {name === 'flag' && (
        <>
          <path d="M6 21V4" />
          <path d="M6 4.5h11.5l-2.8 4 2.8 4H6z" fill="currentColor" opacity="0.18" stroke="none" />
          <path d="M6 4.5h11.5l-2.8 4 2.8 4H6" />
        </>
      )}
      {name === 'link' && (
        <>
          <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
          <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
        </>
      )}
      {name === 'wait' && (
        <>
          <path d="M7 3.5h10M7 20.5h10" />
          <path d="M8 3.5v3l4 5.5 4-5.5v-3" />
          <path d="M8 20.5v-3l4-5.5 4 5.5v3" />
        </>
      )}
      {name === 'clock' && (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </>
      )}
      {name === 'edit' && <path d="M4 20h4L19 9l-4-4L4 16z" />}
      {name === 'split' && (
        <>
          <path d="M4 7h9M4 12h6" />
          <path d="M14 13l5 5M19 13l-5 5" />
        </>
      )}
      {name === 'archive' && (
        <>
          <rect x="3.5" y="4.5" width="17" height="4.5" rx="1" />
          <path d="M5 9v10.5h14V9" />
          <path d="M10 13h4" />
        </>
      )}
      {name === 'trash' && <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />}
      {name === 'share' && (
        <>
          <circle cx="17.5" cy="5.5" r="2.5" />
          <circle cx="6.5" cy="12" r="2.5" />
          <circle cx="17.5" cy="18.5" r="2.5" />
          <path d="M8.7 10.8l6.6-4M8.7 13.2l6.6 4" />
        </>
      )}
      {name === 'view' && <path d="M4 6.5h16M4 12h10M4 17.5h13" />}
      {name === 'undo' && (
        <>
          <path d="M9 5.5L4.5 10 9 14.5" />
          <path d="M4.5 10H14a5.5 5.5 0 0 1 0 11h-3" />
        </>
      )}
      {name === 'info' && (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5.5M12 7.8v.2" />
        </>
      )}
      {name === 'rep' && (
        <>
          <path d="M4.5 11a7.5 7.5 0 0 1 13-4.2L19.5 9M19.5 4.5V9H15" />
          <path d="M19.5 13a7.5 7.5 0 0 1-13 4.2L4.5 15M4.5 19.5V15H9" />
        </>
      )}
    </svg>
  );
}
