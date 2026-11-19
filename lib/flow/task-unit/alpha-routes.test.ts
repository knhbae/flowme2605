import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { middleware } from '../../../middleware';
import config from '../../../next.config';
import { alphaWorkspaceRoute } from './alpha-routes';

function route(path: string, enabled = true) {
  const url = new URL(path, 'https://alpha.example.test');
  return alphaWorkspaceRoute(url.pathname, url.searchParams, enabled);
}

test('new home, PWA start and old app are selected without changing the visible URL', () => {
  for (const path of ['/alpha', '/alpha?task=t-1', '/alpha?folderId=f-1', '/alpha?bench=300', '/alpha?legacyRead=1',
    '/alpha?migration=1&view=archive&doc=d&line=8', '/alpha?_rsc=abcd']) {
    assert.deepEqual(route(path), {kind:'rewrite',pathname:'/alpha/tu'});
    assert.equal(route(path,false), null);
  }
  assert.deepEqual(route('/alpha/old?doc=d'),{kind:'rewrite',pathname:'/alpha'});
  assert.deepEqual(route('/alpha/old?doc=d',false),{kind:'redirect',pathname:'/alpha',status:307});
  assert.deepEqual(route('/alpha/migration?doc=d'),{kind:'rewrite',pathname:'/alpha/tu',migration:true});
  assert.equal(route('/alpha/migration',false),null);
  assert.deepEqual(route('/alpha/settings'),{kind:'rewrite',pathname:'/alpha/tu'});
  assert.equal(route('/alpha/settings',false),null);
});

test('legacy query bookmarks use the old app, callbacks and separately guarded routes stay at their own addresses', () => {
  for (const path of ['/alpha?doc=d', '/alpha?personalWorkspacePoc=v1', '/alpha?view=x&line=2'])
    assert.deepEqual(route(path),{kind:'redirect',pathname:'/alpha/old',status:307});
  for (const path of ['/auth/callback?code=demo', '/alpha/login', '/alpha/legacy', '/alpha/original',
    '/alpha/f/flow-example?version=v', '/alpha/manifest.webmanifest', '/alpha/apple-touch-icon.png']) assert.equal(route(path),null);
  for (const key of ['code','token_hash','access_token','refresh_token','error_description'])
    assert.deepEqual(route('/alpha?doc=d&'+key+'=value'),{kind:'redirect',pathname:'/auth/callback',status:307,dropSearch:true});
});

test('old task-unit bookmarks permanently move on the forwarded host, including encoded and repeated query values', () => {
  for (const suffix of ['', '/migration','/original','/legacy','/f/flow-id','/settings']) {
    const input='/alpha/tu'+suffix+'?view=archive&doc=%ED%95%9C%20%EA%B8%80&tag=a&tag=b';
    const request=new NextRequest('http://127.0.0.1:3105'+input,{headers:{host:'alpha.example.test','x-forwarded-proto':'https'}});
    const response=middleware(request);
    assert.equal(response.status,308);
    assert.equal(response.headers.get('Location'),'https://alpha.example.test/alpha'+suffix+request.nextUrl.search);
    assert.equal(route(input,false)?.kind,'redirect');
  }
  assert.equal(route('/alpha/tutorial?doc=d'),null);
});

test('home selection stays inside Next route matching, preserving the tunnel Host and removing a forged flag on rollback', async()=>{
  const rules=await config.rewrites!();
  assert.ok(!Array.isArray(rules));
  assert.deepEqual(rules.beforeFiles.map(rule=>[rule.source,rule.destination]),[
    ['/alpha','/alpha/tu'],['/alpha/old','/alpha'],['/alpha/migration','/alpha/tu?migration=1'],['/alpha/settings','/alpha/tu']
  ]);
  const previous=process.env.FLOWME_ALPHA_TU,marker='x-flowme-workspace-route';
  try{
    const request=()=>new NextRequest('http://127.0.0.1:3105/alpha',{headers:{
      host:'alpha.example.test','x-forwarded-proto':'https',[marker]:'enabled'
    }});
    process.env.FLOWME_ALPHA_TU='enabled';
    const active=middleware(request()).headers;
    assert.equal(active.get('x-middleware-next'),'1');
    assert.equal(active.get('x-middleware-rewrite'),null);
    assert.equal(active.get('x-middleware-request-'+marker),'enabled');
    assert.equal(active.get('x-middleware-request-host'),'alpha.example.test');
    delete process.env.FLOWME_ALPHA_TU;
    const inactive=middleware(request()).headers;
    assert.equal(inactive.get('x-middleware-request-'+marker),null);
    assert.ok(!inactive.get('x-middleware-override-headers')?.split(',').includes(marker));
  }finally{
    if(previous===undefined)delete process.env.FLOWME_ALPHA_TU;
    else process.env.FLOWME_ALPHA_TU=previous;
  }
});
