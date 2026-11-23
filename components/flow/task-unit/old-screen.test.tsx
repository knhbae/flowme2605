import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {OldScreenProvider,closedBookmarkTarget,takeOldScreenNotice} from './old-screen';
import {legacyBookmarkTarget} from '../../../lib/flow/task-unit/entry-location';

const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};
(globalThis as {React?:typeof React}).React=React; // some modules TuApp pulls in use the classic JSX runtime

test('the notice key is taken once and removed from the address, keeping the rest',()=>{
  const calls:string[]=[];const hist={state:{k:1},replaceState:(_s:unknown,_t:string,url:string)=>{calls.push(url);}};
  assert.equal(takeOldScreenNotice({href:'https://a.test/alpha?old=closed&task=t1#x'},hist),true);
  assert.deepEqual(calls,['/alpha?task=t1#x']);
  assert.equal(takeOldScreenNotice({href:'https://a.test/alpha?task=t1'},hist),false);
  assert.equal(takeOldScreenNotice({href:'https://a.test/alpha?old=open'},hist),false);
  assert.equal(calls.length,1);
});

test('Codex QA P2: an old hash bookmark lands on /alpha?old=closed like a query one; sign-in and today fragments do not',()=>{
  const at=(hash:string,search='',closed=true)=>closedBookmarkTarget(legacyBookmarkTarget(hash,search),closed);
  for(const [hash,search] of [['#flowme/space',''],['#flowme/space','?task=t1'],['#flowme/flow/f1',''],['#flowme/community','']])
    assert.equal(at(hash,search),'/alpha?old=closed',hash+search);
  assert.equal(at('','?old=closed'),null,'the landing address is not a bookmark again');
  assert.equal(at('#access_token=x&refresh_token=y'),'/auth/callback','a sign-in fragment still reaches its callback');
  assert.equal(at(''),null);
  assert.equal(at('#flowme/space','',false),'/alpha/old#flowme/space','variable off: as before');
});

test('Codex QA P1: the gate\'s 예전 글 보기 (/alpha/original) reads an account that is not moved yet',()=>{
  const original=readFileSync(join(__dirname,'legacy-close/AccountOriginal.tsx'),'utf8');
  assert.match(original,/if\(info\.state!=='moved'&&info\.state!=='legacy'\)throw Error\('changed'\);/);
});

test('with the old screen closed the opening screen offers no way back to it',()=>{
  const {TuOpening}=req('./TuApp') as typeof import('./TuApp');
  const open=renderToStaticMarkup(React.createElement(TuOpening,{signedIn:true}));
  assert.ok(open.includes('옛 화면 계속 쓰기'),'unchanged without the variable');
  const shut=renderToStaticMarkup(React.createElement(OldScreenProvider,{closed:true,children:React.createElement(TuOpening,{signedIn:true})}));
  assert.ok(!shut.includes('/alpha/old')&&!shut.includes('옛 화면'));
});

test('every remaining link to /alpha/old is behind the closed check, and the return window reads it (11/23)',()=>{
  for(const file of ['TuApp.tsx','migration/MigrationApp.tsx','migration/Preview.tsx']){
    const src=readFileSync(join(__dirname,file),'utf8').split('\n');
    const links=src.filter(line=>line.includes('href="/alpha/old"'));
    assert.ok(links.length>0,file);
    for(const line of links)assert.match(line,/oldClosed/,file+': '+line.trim());
  }
  const returning=readFileSync(join(__dirname,'migration/return-window.ts'),'utf8');
  assert.match(returning,/return !oldClosed&&!!\(info\?\.canReturn/);
  const app=readFileSync(join(__dirname,'TuApp.tsx'),'utf8');
  assert.match(app,/const target=closedBookmarkTarget\(found,oldClosed\);/,'old bookmarks land on the notice address; sign-in fragments still reach the callback');
  const page=readFileSync(join(__dirname,'../../../app/alpha/tu/page.tsx'),'utf8');
  assert.match(page,/<OldScreenProvider closed=\{oldScreenClosed\(process\.env\)\}>/);
  const old=readFileSync(join(__dirname,'../../../app/alpha/page.tsx'),'utf8');
  assert.match(old,/FLOWME_ALPHA_OLD_SCREEN==='closed'\)\(await import\('next\/navigation'\)\)\.redirect\('\/alpha\?old=closed'\)/);
});

test('a brand-new account starts in the new structure only when open says it has nothing; any other start answer keeps the gate',()=>{
  const app=readFileSync(join(__dirname,'TuApp.tsx'),'utf8');
  const start=app.slice(app.indexOf('if (!result.value.exists) {'),app.indexOf('state === \'moved\') result = started;')+40);
  assert.match(start,/\(\{kind:'start'\}\)/);
  assert.match(start,/\.catch\(\(\) => null\)/,'a failed start is not an error screen');
  assert.match(start,/if \(isTuOpenResult\(started\) && started\.ok && started\.value\.exists && started\.value\.state === 'moved'\) result = started;/);
  assert.ok(app.indexOf("({kind:'open'})")<app.indexOf("({kind:'start'})"),'open first, start only after it');
});
