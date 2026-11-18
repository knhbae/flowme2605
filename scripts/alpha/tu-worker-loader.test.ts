import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp,mkdir,readFile,rm,writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import nextConfig from '../../next.config';
import { createProgramPrivateSpace } from '../../lib/flow/integrated-poc/program-data';
import type { WorkerInput,WorkerReply } from '../../components/flow/task-unit/migration/work';

const root=path.resolve(__dirname,'../..');
const resource='components/flow/task-unit/migration/migration.worker.ts',query='?tu-standalone';
const requireHere=createRequire(__filename);
const kit=requireHere('next/dist/compiled/webpack/webpack');
kit.init();

async function temporary(){
  const dir=await mkdtemp(path.join(os.tmpdir(),'flowme-tu-worker-test-'));
  return {dir,async clean(){
    const resolved=path.resolve(dir);
    assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));
    assert.match(path.basename(resolved),/^flowme-tu-worker-test-[\w-]+$/);
    await rm(resolved,{recursive:true,force:true});
  }};
}
function send(worker:Worker,request:WorkerInput):Promise<WorkerReply>{
  return new Promise((resolve,reject)=>{
    const error=(e:Error)=>{worker.off('message',message);reject(e);};
    const message=(reply:WorkerReply)=>{worker.off('error',error);resolve(reply);};
    worker.once('error',error);worker.once('message',message);worker.postMessage(request);
  });
}
test('Next webpack treats the exact worker URL as one self-contained asset, watches its inputs and executes migration and export in that asset',async()=>{
  const temp=await temporary();
  try{
    const strip=path.join(temp.dir,'strip-types.cjs'),out=path.join(temp.dir,'out');
    await writeFile(strip,"module.exports = source => require('node:module').stripTypeScriptTypes(source,{mode:'transform'});");
    const entry=path.resolve(root,'components/flow/task-unit/migration/work.ts');
    const config={context:root,target:'web',mode:'production',entry,devtool:false,
      output:{path:out,filename:'main.js',publicPath:'/_next/'},
      optimization:{minimize:false,usedExports:false},module:{rules:[{resource:entry,use:[strip]}]}};
    const withRule=nextConfig.webpack!(config,{isServer:false} as Parameters<NonNullable<typeof nextConfig.webpack>>[1]);
    const rule=withRule.module.rules[0];
    assert(rule.resource(path.resolve(root,resource)));assert(!rule.resource(entry));assert(rule.resourceQuery.test(query));
    assert(!rule.resourceQuery.test(''));assert(!rule.resourceQuery.test(query+'-other'));
    const compiler=kit.webpack(withRule);
    type Stats={hasErrors:()=>boolean;toString:(options:object)=>string;compilation:{fileDependencies:Set<string>}};
    let stats:Stats;
    try{
      stats=await new Promise<Stats>((resolve,reject)=>compiler.run((error:Error|null,value:Stats)=>error?reject(error):resolve(value)));
      assert(!stats.hasErrors(),stats.toString({all:false,errors:true,errorDetails:true}));
    }finally{await new Promise<void>((resolve,reject)=>compiler.close((e:Error|null)=>e?reject(e):resolve()));}
    const {readdir}=await import('node:fs/promises');
    assert.deepEqual((await readdir(out)).sort(),['main.js','static']);
    const assets=await readdir(path.join(out,'static/workers'));assert.equal(assets.length,1);assert.match(assets[0],/^tu-work\.[a-f0-9]{16}\.js$/);
    const main=await readFile(path.join(out,'main.js'),'utf8');assert.ok(main.includes(assets[0]));assert.doesNotMatch(main,/BEGIN:VCALENDAR|flowme-tu-backup\/1/);
    assert.doesNotMatch(main,/webpack\/runtime\/relative url/i,'opening a TU worker must not install the relative URL runtime on other routes');
    for(const file of ['lib/flow/task-unit/export/calendar.ts','lib/flow/task-unit/migration/plan.ts','lib/flow/task-unit/migration/device-leavings.ts'])
      assert(stats.compilation.fileDependencies.has(path.resolve(root,file)),file);
    assert(!stats.compilation.fileDependencies.has(path.resolve(root,'lib/flow/integrated-poc/alpha-persistence/environment.ts')));
    const bootstrap=path.join(temp.dir,'bootstrap.mjs');
    await writeFile(bootstrap,"import {parentPort,workerData} from 'node:worker_threads';globalThis.postMessage=m=>parentPort.postMessage(m);await import(workerData.url);parentPort.on('message',data=>onmessage({data}));");
    const worker=new Worker(bootstrap,{execArgv:[],workerData:{url:pathToFileURL(path.join(out,'static/workers',assets[0])).href}});
    try{
      const owner='synthetic',source={rows:{tasks:[],folders:[],dayRecords:[]},today:'2026-11-19',scope:{kind:'all' as const}};
      const text=await send(worker,{kind:'export',owner,source,format:'text',omit:false});
      assert.equal(text.kind,'export');assert.equal(text.value.format,'text');assert.match(text.value.text,/FlowMe 할 일/);
      const calendar=await send(worker,{kind:'export',owner,source,format:'ics',omit:false});
      assert.equal(calendar.kind,'export');assert.match(calendar.value.text,/BEGIN:VCALENDAR\r\n/);
      const preview=await send(worker,{kind:'preview',owner,source:{revision:1,sourceToken:'synthetic',account:{space:createProgramPrivateSpace()}},answers:{},lines:[]});
      assert.equal(preview.kind,'preview');assert.equal(preview.value.status,'preview');
      const device=await send(worker,{kind:'device',owner,documents:[],stores:{local:[],session:[],complete:true}});
      assert.equal(device.kind,'device');assert.deepEqual(device.value,{ok:true,lines:[]});
    }finally{await worker.terminate();}
  }finally{await temp.clean();}
});

test('loader rejects a different resource query, server code and non-relative packages before emitting',async()=>{
  const temp=await temporary();
  try{
    const file=path.resolve(temp.dir,resource);await mkdir(path.dirname(file),{recursive:true});
    const server=path.join(temp.dir,'lib/flow/server/probe.ts');await mkdir(path.dirname(server),{recursive:true});
    await writeFile(server,'export const value=42;');
    const loader=requireHere('./tu-worker-loader.cjs');
    function compile(resourceQuery:string):Promise<Buffer>{
      return new Promise((resolve,reject)=>loader.call({rootContext:temp.dir,resourcePath:file,resourceQuery,
        cacheable(){},addDependency(){},addBuildDependency(){},async(){return (e:Error|null,data:Buffer)=>e?reject(e):resolve(data);}}));
    }
    await assert.rejects(compile('?raw'),/Invalid TU worker entry/);
    await writeFile(file,"export {value} from '../../../../lib/flow/server/probe';");
    await assert.rejects(compile(query),/Invalid TU worker input/);
    await writeFile(file,"export {readFileSync} from 'node:fs';");
    await assert.rejects(compile(query),/relative client sources/);
  }finally{await temp.clean();}
});
