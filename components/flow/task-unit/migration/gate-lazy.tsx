'use client';
// G-02 (today2 r1): the move pages (/alpha/migration: preview, archive, commit) are their own chunk, so the /alpha first
// load does not carry them. React.lazy, not next/dynamic (the latter brings its own loader code onto the first load).
// While the chunk loads, the gate shows its own first screen (the same line MigrationGate shows before its client is
// ready), so nothing changes on screen. TuApp starts the download as soon as it knows the page is a move page.
import { lazy, Suspense, type ComponentProps } from 'react';
import type { MigrationGate as Gate } from './MigrationApp';
import './migration.css';

const load = () => import('./MigrationApp');
const LazyGate = lazy(() => load().then(m => ({ default: m.MigrationGate })));
export function preloadMigrationGate() { void load().catch(() => undefined); }
export function MigrationGate(props: ComponentProps<typeof Gate>) {
  return <Suspense fallback={<main className="tuMigration" data-tu-preview={props.preview?'today-v4':undefined}><p role="status">옮길 글을 열고 있습니다.</p></main>}>
    <LazyGate {...props}/>
  </Suspense>;
}
