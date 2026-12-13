'use client';

import React,{lazy,Suspense,useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {TERMS_VERSION} from '../../../../lib/flow/task-unit/consent';
import css from './Consent.module.css';
const Draft=lazy(()=>import('./Draft'));

export function Layer({title,close,sheet=false,children}:{title:string;close:()=>void;sheet?:boolean;children:React.ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  return createPortal(<dialog ref={dialog} aria-label={title} className={sheet?css.confirm:css.draft}
    onCancel={e=>{e.preventDefault();close();}}>
    {!sheet&&<header><strong>{title} · 초안</strong><button type="button" className={css.link} onClick={close}>닫기</button></header>}
    {children}
  </dialog>,document.body);
}

type Page='terms'|'privacy';
export function DraftLink({page,children,compact=false}:{page:Page;children:React.ReactNode;compact?:boolean}){
  const [active,set]=useState<Page|null>(null);
  return <>
    <button type="button" className={compact?css.see:css.link} onClick={()=>set(page)}>{children}</button>
    {active&&<Layer key={active} title={active==='terms'?'이용약관 ('+TERMS_VERSION+')':'개인정보 처리방침'} close={()=>set(null)}>
      <Suspense fallback={<p role="status">초안을 열고 있어요.</p>}><Draft page={active} open={set}/></Suspense>
    </Layer>}
  </>;
}

export function PolicyLinks(){
  return <div className={css.links}><DraftLink page="terms">이용약관</DraftLink><DraftLink page="privacy">개인정보 처리방침</DraftLink></div>;
}

export type Checks={age:boolean;terms:boolean};
export const emptyChecks:Checks={age:false,terms:false};
export function ConsentFields({value,onChange,variant,disabled}:{value:Checks;onChange:(v:Checks)=>void;variant:'email'|'google'|'existing';disabled:boolean}){
  const version=<>이용약관 {TERMS_VERSION} · [시행일] 시행</>;
  return <fieldset disabled={disabled} className={css.checks} aria-label="가입 확인">
    <div><label><input type="checkbox" checked={value.age} onChange={e=>onChange({...value,age:e.target.checked})}/>
      <span><b>필수</b> 만 14세 이상이에요</span></label></div>
    <div><label><input type="checkbox" checked={value.terms} onChange={e=>onChange({...value,terms:e.target.checked})}/>
      <span><b>필수</b> 이용약관에 동의해요</span></label><DraftLink compact page="terms">보기</DraftLink></div>
    {variant==='existing'?<div className={css.version}>{version} · <DraftLink page="privacy">개인정보 처리방침</DraftLink></div>:<>
      <section className={css.summary}><strong>가입하면 이렇게 다뤄요</strong>
        <dl><dt>모으는 것</dt><dd>{variant==='email'?'이메일, 암호화한 비밀번호':'Google 계정 ID·이메일'}, 내가 쓴 할 일과 계획</dd>
          <dt>왜</dt><dd>로그인하고, 쓴 것을 저장해 다른 기기에서도 열려고</dd>
          <dt>언제까지</dt><dd>탈퇴할 때까지. 지운 것은 31일 동안 복구함에 있어요</dd></dl>
        <DraftLink page="privacy">개인정보 처리방침 전체 보기</DraftLink>
      </section><div className={css.version}>{version}</div>
    </>}
  </fieldset>;
}
