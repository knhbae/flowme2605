import React, { type ReactNode } from 'react';

export type ImportIconName = 'flag' | 'link' | 'down' | 'x' | 'info' | 'clock';

function iconContent(name: ImportIconName): ReactNode {
  switch (name) {
    case 'flag':
      return (
        <>
          <path d="M6 21V4" />
          <path d="M6 4.5h11.5l-2.8 4 2.8 4H6z" fill="currentColor" opacity={0.18} stroke="none" />
          <path d="M6 4.5h11.5l-2.8 4 2.8 4H6" />
        </>
      );
    case 'link':
      return (
        <>
          <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
          <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
        </>
      );
    case 'down':
      return <path d="M6 9.5l6 6 6-6" />;
    case 'x':
      return <path d="M6 6l12 12M18 6L6 18" />;
    case 'info':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5.5M12 7.8v.2" />
        </>
      );
    case 'clock':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </>
      );
  }
}

export function ImportIcon({ name, className }: { name: ImportIconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {iconContent(name)}
    </svg>
  );
}
