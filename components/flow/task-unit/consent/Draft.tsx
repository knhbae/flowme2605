import React from 'react';
import terms from './terms.json';
import privacy from './privacy.json';
import css from './Consent.module.css';

type Page='terms'|'privacy';
// Only the formatting used by the two checked-in drafts. Never parse raw HTML.
function inline(text:string, open:(page:Page)=>void) {
  return text.split(/(\*\*.+?\*\*|\[[^\]]+\]\([^)]+\)|`[^`]+`)/g).map((part,i)=>{
    if(part.startsWith('**'))return <strong key={i}>{part.slice(2,-2)}</strong>;
    if(part.startsWith('`'))return <code key={i}>{part.slice(1,-1)}</code>;
    const link=/^\[(.+)\]\((.+)\)$/.exec(part);
    if(!link)return part;
    const [,label,href]=link;
    if(href==='PRIVACY.md'||href==='TERMS.md')
      return <button type="button" key={i} className={css.link} onClick={()=>open(href==='PRIVACY.md'?'privacy':'terms')}>{label}</button>;
    return href.startsWith('https://')?<a key={i} href={href} rel="noreferrer" target="_blank">{label}</a>:label;
  });
}

export default function Draft({page,open}:{page:Page;open:(page:Page)=>void}){
  const blocks=page==='terms'?terms:privacy;
  return <article className={css.document}>{blocks.map((block,i)=>{
    if(block.startsWith('|')){
      const rows=block.split('\n').filter(line=>!line.startsWith('|---'));
      return <div className={css.table} key={i} tabIndex={0}><table><tbody>{rows.map((line,r)=>{
        const Cell=r===0?'th':'td';
        return <tr key={r}>{line.slice(1,-1).split('|').map((cell,c)=><Cell key={c}>{inline(cell.trim(),open)}</Cell>)}</tr>;
      })}</tbody></table></div>;
    }
    const heading=/^#{1,3} /.test(block);
    const Tag=heading?'h3':block.startsWith('> ')?'aside':'p';
    return <Tag key={i}>{inline(block.replace(/^(?:#{1,3}|>) /,''),open)}</Tag>;
  })}</article>;
}
