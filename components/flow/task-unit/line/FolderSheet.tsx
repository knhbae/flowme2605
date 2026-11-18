import { useState } from 'react';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import styles from './PropertyBar.module.css';

export function normalizedFolder(name: string) { return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase(); }
export function FolderSheet({folders, value, choose, create}: {folders: readonly TuFolder[]; value: string | null;
  choose: (id: string | null) => void; create: (title: string) => void}) {
  const [name, setName] = useState('');
  const visible = folders.filter(folder => !folder.deleted_at);
  return <section className={styles.sheet} role="group" aria-label="폴더 고르기">
    <div><button type="button" onClick={() => choose(null)} aria-pressed={value === null}>폴더 없음</button>
      {visible.map(folder => <button type="button" key={folder.id} aria-pressed={value === folder.id}
        onClick={() => choose(folder.id)}>{folder.title}</button>)}</div>
    <form onSubmit={event => {
      event.preventDefault();
      const title = name.normalize('NFC').trim().replace(/\s+/g, ' ');
      if (!title) return;
      const match = visible.find(folder => normalizedFolder(folder.title) === normalizedFolder(title));
      if (match) choose(match.id); else create(title);
    }}>
      <input aria-label="새 폴더 이름" placeholder="새 폴더 이름" maxLength={100} value={name}
        onChange={event => setName(event.target.value)} />
      <button type="submit" disabled={!name.trim()}>폴더 만들기</button>
    </form>
  </section>;
}
