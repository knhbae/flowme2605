import type { Metadata } from 'next';
import { notFound,redirect } from 'next/navigation';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'기존 글 옮기기 · FlowMe',robots:{index:false,follow:false}};
export default async function MigrationPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  if(process.env.FLOWME_ALPHA_TU!=='enabled')notFound();
  const input=await searchParams,params=new URLSearchParams({migration:'1'});
  for(const key of ['view','doc','line'])if(typeof input[key]==='string')params.set(key,input[key]);
  redirect('/alpha/tu?'+params);
}
