'use client';
// 줄 쓰기 v2.1 폴더 판 "다른 폴더" (11/24, 자동 완성): one field finds a folder or names a new one. Typing ranks the folders
// with the autocomplete engine (suggestFolders: 정확 일치 > 앞부분 > 포함 > 초성, then the most recently used); Enter picks
// the folder of that exact name or makes the new one. A Korean composition's Enter and a second Enter while the first is
// handled do nothing. Preview accounts only (LineV21); other accounts keep FolderSheet.
import { useRef, useState } from 'react';
import { suggestFolders } from '../../../../lib/flow/task-unit/compute/suggest';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { normalizedFolder } from './FolderSheet';
import styles from './PropertyBar.module.css';

export function FolderPick({ folders, lastUsed, value, choose, create }: {
  folders: readonly TuFolder[]; lastUsed: ReadonlyMap<string, string>; value: string | null;
  choose: (id: string | null) => void; create: (title: string) => void;
}) {
  const [name, setName] = useState('');
  const composing = useRef(false), sent = useRef(false);
  const visible = folders.filter(folder => !folder.deleted_at);
  const typed = name.normalize('NFC').trim().replace(/\s+/g, ' ');
  const exact = typed ? visible.find(folder => normalizedFolder(folder.title) === normalizedFolder(typed)) : undefined;
  const shown = typed
    ? suggestFolders(typed, visible.map(f => ({ id: f.id, name: f.title, lastUsedAt: lastUsed.get(f.id) ?? null })), { limit: 8 })
      .map(ref => visible.find(f => f.id === ref.id)!).filter(Boolean)
    : visible;
  const submit = () => {
    if (sent.current || !typed) return;
    sent.current = true;
    if (exact) choose(exact.id); else create(typed);
  };
  return <section className={styles.sheet} role="group" aria-label="폴더 고르기" data-folder-pick="">
    <input aria-label="폴더 찾기 또는 새 폴더 이름" placeholder="폴더 찾기 · 새 폴더 이름" maxLength={100} value={name}
      onChange={event => { sent.current = false; setName(event.target.value); }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        submit();
      }} />
    <div>
      {!typed && <button type="button" onClick={() => choose(null)} aria-pressed={value === null}>폴더 없음</button>}
      {shown.map(folder => <button type="button" key={folder.id} aria-pressed={value === folder.id} onClick={() => choose(folder.id)}>{folder.title}</button>)}
      {typed && !exact && <button type="button" data-folder-new="" onClick={submit}>“{typed}” 새 폴더</button>}
    </div>
  </section>;
}
