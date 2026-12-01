'use client';
// 링크 칸 (LINK-FIELD-PLAN-v1.md 2·3절, 사용자 12/1 승인: 최대 5개, 사이트 + 직접 붙인 이름, http·https만). The 자세히 group
// '링크': one row per link (opens in a new tab), a '⋯' menu per row (이름 바꾸기 · 주소 고치기 · 주소 복사 · 지우기), then
// '+ 링크 더하기' or the add form. The screen only builds the new list; TaskDetail saves it (link-commands.ts). Lazy (TaskDetail).
import { useRef, useState, type KeyboardEvent } from 'react';
import { linkSite, linkTitle, sameLinks, type TuLink } from '../../../../../lib/flow/task-unit/model/task-links';
import { snack } from '../preview-context';
import dd from '../TaskDetail.module.css';
import v4 from '../TuTodayV4.module.css';
import {
  addLink, canAddLink, LINK_COPIED, LINK_COPY_FAILED, LINK_FULL, linkKey, readdressLink, removeLink, renameLink, safeLinkHref,
  type LinkEditResult,
} from './link-edit';
import { LinkIcon } from './link-icon';
import L from './Links.module.css';

export type LinkSectionProps = {
  links: readonly TuLink[];
  readOnly: boolean;
  adding: boolean;               // the add form is open (the '+ 링크' chip opens it)
  setAdding: (on: boolean) => void;
  onChange: (next: TuLink[]) => void;  // the whole new list, already cleaned with cleanLinks
  note?: string;                  // small caption next to the head, e.g. '이번만 · 12/5' or '모든 회차'
};

type Edit = { url: string; field: 'label' | 'url' };

/** Tracks Korean composition for one input so Enter / Esc / Tab only confirm the syllable. */
function useComposing() {
  const ref = useRef(false);
  return {
    ref,
    on: { onCompositionStart: () => { ref.current = true; }, onCompositionEnd: () => { ref.current = false; } },
  };
}

function InlineEdit({ link, field, close, apply }: {
  link: TuLink; field: Edit['field']; close: () => void; apply: (text: string) => string | null;
}) {
  const [text, setText] = useState(field === 'url' ? link.url : (link.label ?? ''));
  const [error, setError] = useState('');
  const comp = useComposing();
  const name = field === 'url' ? '주소' : '이름';
  const save = () => {
    const err = apply(text);
    if (err) setError(err); else close();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const k = linkKey(e, comp.ref.current);
    if (!k) return;
    e.preventDefault();
    if (k === 'save') save(); else close();
  };
  return (
    <div className={L.form} data-v4-link-edit={field}>
      <input className={L.input} autoFocus value={text} aria-label={name} enterKeyHint="done"
        type={field === 'url' ? 'url' : 'text'} inputMode={field === 'url' ? 'url' : undefined}
        placeholder={field === 'url' ? '주소 붙여 넣기' : '이름 (비우면 이름 없음)'} maxLength={field === 'url' ? 2048 : 100}
        aria-invalid={error ? true : undefined}
        onChange={e => { setText(e.target.value); if (error) setError(''); }} onKeyDown={onKeyDown} {...comp.on} />
      {error && <p className={L.err} role="alert" data-v4-link-error="">{error}</p>}
      <div className={L.btns}>
        <button type="button" className={L.btn} onClick={close}>취소</button>
        <button type="button" className={L.btn + ' ' + L.btnMain} onClick={save}>저장</button>
      </div>
    </div>
  );
}

function AddForm({ links, done, apply }: { links: readonly TuLink[]; done: () => void; apply: (r: LinkEditResult) => boolean }) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const urlComp = useComposing();
  const labelComp = useComposing();
  const submit = () => {
    const r = addLink(links, url, label);
    if ('error' in r) { setError(r.error); return; }
    if (apply(r)) done();
  };
  const keys = (composing: { current: boolean }) => (e: KeyboardEvent<HTMLInputElement>) => {
    const k = linkKey(e, composing.current);
    if (!k) return;
    e.preventDefault();
    if (k === 'save') submit(); else done();
  };
  return (
    <div className={L.form} role="group" aria-label="링크 더하기" data-v4-link-add="">
      <input className={L.input} type="url" inputMode="url" autoFocus value={url} placeholder="주소 붙여 넣기" aria-label="주소"
        maxLength={2048} enterKeyHint="done" autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-invalid={error ? true : undefined}
        onChange={e => { setUrl(e.target.value); if (error) setError(''); }} onKeyDown={keys(urlComp.ref)} {...urlComp.on} />
      <input className={L.input} type="text" value={label} placeholder="이름 (안 적어도 돼요)" aria-label="이름" maxLength={100}
        enterKeyHint="done" onChange={e => setLabel(e.target.value)} onKeyDown={keys(labelComp.ref)} {...labelComp.on} />
      {error && <p className={L.err} role="alert" data-v4-link-error="">{error}</p>}
      <div className={L.btns}>
        <button type="button" className={L.btn} onClick={done}>취소</button>
        <button type="button" className={L.btn + ' ' + L.btnMain} onClick={submit}>넣기</button>
      </div>
    </div>
  );
}

export function LinkSection({ links, readOnly, adding, setAdding, onChange, note }: LinkSectionProps) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const open = adding && !readOnly;
  if (!links.length && !open) return null;
  const full = !canAddLink(links);

  const apply = (r: LinkEditResult): boolean => {
    if ('error' in r) return false;
    if (!sameLinks(links, r.links)) onChange(r.links);
    return true;
  };
  const copy = (url: string) => {
    setMenuFor(null);
    const done = () => snack({ text: LINK_COPIED });
    const fail = () => snack({ text: LINK_COPY_FAILED });
    try {
      const p = navigator.clipboard?.writeText(url);
      if (p) p.then(done, fail); else fail();
    } catch { fail(); }
  };

  return (
    <>
      <div className={dd.ghead} data-v4-detail-group="links">링크{note && <span className={dd.gnote} data-v4-link-note="">{note}</span>}</div>
      <div className={v4.dsec} data-v4-dsec="links">
        {links.map((link, i) => {
          const href = safeLinkHref(link.url);
          const title = linkTitle(link);
          const menuOpen = menuFor === link.url;
          const editing = edit?.url === link.url ? edit : null;
          return (
            <div key={link.url} data-v4-link-item={i}>
              <div className={v4.drow + ' ' + L.row} data-v4-detail-row="link">
                <span className={v4.dl + ' ' + dd.lab} data-v4-detail-label={i === 0 ? '링크' : undefined} aria-hidden={i === 0 ? undefined : true}>
                  {i === 0 && <><LinkIcon className={dd.ic} />링크</>}
                </span>
                {href ? (
                  <a className={L.open} href={href} target="_blank" rel="noopener noreferrer" title={href} data-v4-link-open="">
                    {link.label && <span className={L.site} data-v4-link-site="">{linkSite(href)}</span>}
                    <span className={L.title}>{title}</span>
                    <span className={L.go} aria-hidden="true">↗</span>
                  </a>
                ) : <span className={L.bad}>{title}</span>}
                <button type="button" className={L.more} aria-label={title + ' 링크 메뉴'} aria-expanded={menuOpen}
                  data-v4-link-more="" onClick={() => { setEdit(null); setMenuFor(menuOpen ? null : link.url); }}>⋯</button>
              </div>
              {menuOpen && (
                <div className={L.menu} role="group" aria-label={title + ' 링크 메뉴'} data-v4-link-menu="">
                  {!readOnly && <button type="button" className={L.menuBtn}
                    onClick={() => { setMenuFor(null); setEdit({ url: link.url, field: 'label' }); }}>이름 바꾸기</button>}
                  {!readOnly && <button type="button" className={L.menuBtn}
                    onClick={() => { setMenuFor(null); setEdit({ url: link.url, field: 'url' }); }}>주소 고치기</button>}
                  <button type="button" className={L.menuBtn} onClick={() => copy(link.url)}>주소 복사</button>
                  {!readOnly && <button type="button" className={L.menuBtn + ' ' + L.menuRed}
                    onClick={() => { setMenuFor(null); apply(removeLink(links, link.url)); }}>지우기</button>}
                </div>
              )}
              {editing && !readOnly && (
                <InlineEdit key={editing.field} link={link} field={editing.field} close={() => setEdit(null)}
                  apply={text => {
                    const r = editing.field === 'url' ? readdressLink(links, link.url, text) : renameLink(links, link.url, text);
                    if ('error' in r) return r.error;
                    apply(r);
                    return null;
                  }} />
              )}
            </div>
          );
        })}
        {open && !full && <AddForm links={links} done={() => setAdding(false)} apply={apply} />}
        {!readOnly && !open && !full && (
          <button type="button" className={L.add} data-v4-link-add-btn="" onClick={() => { setMenuFor(null); setEdit(null); setAdding(true); }}>+ 링크 더하기</button>
        )}
        {!readOnly && full && <p className={L.full} data-v4-link-full="">{LINK_FULL}</p>}
      </div>
    </>
  );
}
