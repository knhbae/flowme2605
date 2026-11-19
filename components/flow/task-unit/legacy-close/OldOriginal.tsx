'use client';
import {useCallback,useEffect,useState} from 'react';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {parseProgramLocation} from '../../../../lib/flow/integrated-poc/navigation';
import type {MigrationArchive} from '../../../../lib/flow/task-unit/migration/session';
import {Documents} from '../migration/Archive';
import {migrationClient} from '../migration/client';
import {createTuEndpointTransport} from '../tu-transport';
import {OriginalDocuments} from './AccountOriginal';

type Props={config:AlphaAuthConfig;owner:string;archiveId:string|null;current:()=>string|null};
export default function OldOriginal({config,owner,archiveId,current}:Props){
  const [archive,setArchive]=useState<MigrationArchive|null>(null),[failed,setFailed]=useState(false),[attempt,retry]=useState(0);
  const backup=useCallback((signal:AbortSignal)=>{
    const read=createTuEndpointTransport<{kind:'backup'}>('/api/alpha/tasks/backup',getAlphaBrowserClient(config).auth,owner,signal,()=>current()===owner);
    return read({kind:'backup'});
  },[config,owner,current]);
  useEffect(()=>{
    if(archiveId===null)return;
    const controller=new AbortController(),active=()=>!controller.signal.aborted&&current()===owner;
    setFailed(false);setArchive(null);
    void (async()=>{
      const client=migrationClient(createTuEndpointTransport('/api/alpha/tasks/migration',getAlphaBrowserClient(config).auth,owner,controller.signal,active));
      const data=await client.archive();
      if(data.id!==archiveId)throw Error('changed');
      if(active())setArchive(data);
    })().catch(()=>{if(active())setFailed(true);});
    return ()=>controller.abort();
  },[owner,config,current,archiveId,attempt]);
  if(archiveId===null)return <OriginalDocuments {...{config,owner,current}}/>;
  if(failed)return <><p role="alert">예전 글을 읽지 못했습니다.</p><button onClick={()=>retry(n=>n+1)}>다시 읽기</button></>;
  if(!archive||archive.id!==archiveId)return <p role="status">예전 글을 읽고 있습니다.</p>;
  const place=parseProgramLocation(window.location.hash),params=new URLSearchParams();
  if(place.view==='space'&&place.id&&archive.documents.some(doc=>doc.id===place.id))params.set('doc',place.id);
  return <section className="tuMigration"><Documents {...{archive,params,owner,backup}}/></section>;
}
