'use client';
import React from 'react';

export class AlphaWritingBoundary extends React.Component<React.PropsWithChildren,{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    return <section><p role="alert">작성 화면을 불러오지 못했습니다.</p>
      <button type="button" onClick={()=>window.location.reload()}>다시 불러오기</button></section>;
  }
}
