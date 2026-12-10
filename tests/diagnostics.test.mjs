import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {checkClientVersion,etimeSeconds,findCommand,inspectMcp,isNewerClientVersion,listHiddenConversations,setMcpServerEnabled} from '../lib/diagnostics.mjs';
import {createHookBus} from '../packages/core/hook-bus.mjs';
import {registerModule as registerWorkspaceNav} from '../packages/workspace-nav/service.mjs';

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'agy-diag-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const appDir=join(root,'antigravity'),configDir=join(root,'config'),dataDir=join(root,'data');
  mkdirSync(join(appDir,'conversations'),{recursive:true});mkdirSync(configDir,{recursive:true});mkdirSync(dataDir,{recursive:true});
  const summaries=(rows,parents=[])=>{
    const db=new DatabaseSync(join(appDir,'conversation_summaries.db'));
    db.exec('DROP TABLE IF EXISTS conversation_summaries;DROP TABLE IF EXISTS conversation_parents;CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, title text NOT NULL DEFAULT "");CREATE TABLE conversation_parents (conversation_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL)');
    for(const [id,title] of rows)db.prepare('INSERT INTO conversation_summaries VALUES (?,?)').run(id,title);
    for(const id of parents)db.prepare('INSERT INTO conversation_parents VALUES (?,?)').run(id,'parent');
    db.close();
  };
  const conv=id=>writeFileSync(join(appDir,'conversations',`${id}.db`),'');
  return {appDir,configDir,dataDir,summaries,conv};
}

test('hidden conversations are files the sidebar does not know, minus child conversations',t=>{
  const {appDir,summaries,conv}=fixture(t);
  for(const id of ['known','indexed','child','orphan'])conv(id);
  summaries([['known','Known'],['indexed','Indexed title']],['child']);
  const logs=join(appDir,'brain','orphan','.system_generated','logs');mkdirSync(logs,{recursive:true});
  writeFileSync(join(logs,'transcript.jsonl'),`${JSON.stringify({type:'USER_INPUT',content:'<USER_REQUEST>迁移数据库到 Postgres\n细节</USER_REQUEST>'})}\n`);
  const hidden=listHiddenConversations(appDir,['known','../bad']);
  assert.deepEqual(hidden.map(h=>[h.id,h.title]).sort(),[['indexed','Indexed title'],['orphan','迁移数据库到 Postgres']]);
  assert.deepEqual(listHiddenConversations(join(appDir,'missing'),[]),[]);
});

test('MCP inspection flags bad JSON, missing commands, unloaded servers and disabled servers still running',t=>{
  const {appDir,configDir}=fixture(t);
  writeFileSync(join(configDir,'mcp_config.json'),JSON.stringify({mcpServers:{
    good:{command:'node',args:['good.js']},
    missing:{command:'definitely-not-a-real-command-xyz'},
    off:{command:'node',args:['slack.js'],disabled:true},
    old:{serverUrl:'https://example.com/mcp'},
    early:{serverUrl:'https://example.com/early'},
    never:{serverUrl:'https://example.com/other'}
  }}));
  mkdirSync(join(configDir,'plugins','broken'),{recursive:true});
  writeFileSync(join(configDir,'plugins','broken','mcp_config.json'),'{\n  "mcpServers": {\n    "a": {},\n  }\n}');
  const now=Date.now()/1000;
  // 'good' was reloaded on its own after the others; that must not make 'early' look stale.
  for(const [name,ageSec] of [['good',0],['early',3000],['old',7200]]){
    const dir=join(appDir,'mcp',name);mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,'tool.json'),'{}');utimesSync(join(dir,'tool.json'),now-ageSec,now-ageSec);
  }
  const processes=[{pid:10,ppid:1,etime:'01:00:00',cmd:'/opt/language_server_macos_arm --flag'},{pid:13,ppid:10,etime:'00:05',cmd:'/opt/language_server multicall schedule'},{pid:11,ppid:10,cmd:'node slack.js'},{pid:12,ppid:1,cmd:'node slack.js'}];
  const res=inspectMcp({configDir,appDir,env:{PATH:dirname(process.execPath)},processes});
  const status=Object.fromEntries(res.servers.map(s=>[s.name,s.status]));
  assert.deepEqual(status,{good:'loaded',missing:'command-missing',off:'disabled-running',old:'stale',early:'loaded',never:'never-loaded'});
  assert.equal(inspectMcp({configDir,appDir,env:{PATH:dirname(process.execPath)},processes:[]}).servers.find(s=>s.name==='old').status,'loaded','no language server start time means no stale verdict');
  assert.deepEqual(res.servers.find(s=>s.name==='off').pids,[11]);
  const broken=res.configs.find(c=>c.plugin==='broken');
  assert.ok(broken.error.line>=4,`line ${broken.error.line}`);
  assert.equal(findCommand('',{}),false);
  assert.deepEqual(['05:07','01:00:00','2-03:04:05','bad'].map(etimeSeconds),[307,3600,183845,null]);
});

test('client version guard snapshots the index daily and reports what changed across an upgrade',t=>{
  const {appDir,dataDir,summaries,conv}=fixture(t);
  for(const id of ['a','b','c'])conv(id);
  summaries([['a','A'],['b','Bee'],['c','C']]);
  const t0=Date.UTC(2026,11,1,8);
  const first=checkClientVersion({appDir,dataDir,version:'2.38.0',now:t0});
  assert.equal(first.upgraded,null);
  assert.equal(first.snapshots.length,1);
  assert.equal(first.snapshots[0].summaries,3);
  assert.equal(checkClientVersion({appDir,dataDir,version:'2.38.0',now:t0+3600e3}).snapshots.length,1,'no second snapshot within a day');
  rmSync(join(appDir,'conversations','b.db'));
  summaries([['a','A'],['c','C']]);
  const up=checkClientVersion({appDir,dataDir,version:'2.39.0',now:t0+7200e3});
  assert.equal(up.upgraded.from,'2.38.0');assert.equal(up.upgraded.to,'2.39.0');
  assert.deepEqual([up.upgraded.before.summaries,up.upgraded.after.summaries,up.upgraded.after.files],[3,2,2]);
  assert.deepEqual(up.upgraded.missing,[{id:'b',title:'Bee'}]);
  assert.equal(up.snapshots.length,2);
  const later=checkClientVersion({appDir,dataDir,version:'2.39.0',now:t0+8000e3});
  assert.equal(later.upgraded,null);assert.equal(later.lastUpgrade.to,'2.39.0');
  // Switching back to an older/stable build and returning to 2.39.0 must never ping-pong upgrade notifications
  const olderBuild=checkClientVersion({appDir,dataDir,version:'2.38.0',now:t0+9000e3});
  assert.equal(olderBuild.upgraded,null);
  assert.equal(olderBuild.version,'2.39.0');
  const backToNewer=checkClientVersion({appDir,dataDir,version:'2.39.0',now:t0+10000e3});
  assert.equal(backToNewer.upgraded,null);
  assert.equal(isNewerClientVersion('2.40.0','2.40.0-beta.1'),true);
  assert.equal(isNewerClientVersion('2.40.0-beta.1','2.40.0'),false);
  for(let d=1;d<=4;d++)checkClientVersion({appDir,dataDir,version:'2.39.0',now:t0+d*86400e3+8000e3});
  assert.equal(checkClientVersion({appDir,dataDir,version:'2.39.0',now:t0+5*86400e3}).snapshots.length,3,'keeps the newest three');
});

test('setMcpServerEnabled toggles global and plugin MCP configs atomically while preserving fields and blocking traversal',t=>{
  const {appDir,configDir}=fixture(t);
  writeFileSync(join(configDir,'mcp_config.json'),JSON.stringify({mcpServers:{
    fetch:{command:'/usr/bin/true',args:['mcp-fetch'],env:{DO_NOT_TRACK:'1'}},
    exa:{serverUrl:'https://mcp.exa.ai/mcp'}
  }},null,2));
  mkdirSync(join(configDir,'plugins','agy-fast'),{recursive:true});
  writeFileSync(join(configDir,'plugins','agy-fast','mcp_config.json'),JSON.stringify({mcpServers:{
    fast:{command:'node',args:['${PLUGIN_ROOT}/dist/mcp-server.mjs'],tools:{quick_outline:{eager:true}}}
  }},null,2));

  setMcpServerEnabled({configDir,appDir,name:'fetch',enabled:false});
  const afterDisableGlobal=JSON.parse(readFileSync(join(configDir,'mcp_config.json'),'utf8'));
  assert.equal(afterDisableGlobal.mcpServers.fetch.disabled,true);
  assert.deepEqual(afterDisableGlobal.mcpServers.fetch.args,['mcp-fetch']);
  assert.deepEqual(afterDisableGlobal.mcpServers.fetch.env,{DO_NOT_TRACK:'1'});
  assert.equal(afterDisableGlobal.mcpServers.exa.disabled,undefined);

  setMcpServerEnabled({configDir,appDir,name:'fetch',enabled:true});
  const afterEnableGlobal=JSON.parse(readFileSync(join(configDir,'mcp_config.json'),'utf8'));
  assert.equal('disabled' in afterEnableGlobal.mcpServers.fetch,false);

  setMcpServerEnabled({configDir,appDir,plugin:'agy-fast',name:'fast',enabled:false});
  const afterDisablePlugin=JSON.parse(readFileSync(join(configDir,'plugins','agy-fast','mcp_config.json'),'utf8'));
  assert.equal(afterDisablePlugin.mcpServers.fast.disabled,true);
  assert.deepEqual(afterDisablePlugin.mcpServers.fast.tools,{quick_outline:{eager:true}});

  const nowMs=Date.now();
  const staleSec=(nowMs-7200e3)/1000;
  mkdirSync(join(appDir,'mcp','agy-fast_fast'),{recursive:true});
  writeFileSync(join(appDir,'mcp','agy-fast_fast','quick_outline.json'),'{}');
  utimesSync(join(appDir,'mcp','agy-fast_fast','quick_outline.json'),staleSec,staleSec);
  const processes=[{pid:10,ppid:1,etime:'01:00:00',cmd:'/opt/language_server_macos_arm'}];
  assert.equal(inspectMcp({configDir,appDir,env:{PATH:dirname(process.execPath)},processes,now:nowMs}).servers.find(s=>s.plugin==='agy-fast'&&s.name==='fast').status,'disabled');

  setMcpServerEnabled({configDir,appDir,plugin:'agy-fast',name:'fast',enabled:true});
  const liveReady=inspectMcp({
    configDir,appDir,env:{PATH:dirname(process.execPath)},processes,now:nowMs,
    liveStates:[{serverName:'agy-fast_fast',ready:true,failed:false,toolCount:5,disabled:false}]
  }).servers.find(s=>s.plugin==='agy-fast'&&s.name==='fast');
  assert.equal(liveReady.status,'loaded','live ready state overrides unchanged older tool cache mtime');
  assert.equal(liveReady.toolCount,5);
  assert.equal(liveReady.loadedAtMs,nowMs);

  const liveFailed=inspectMcp({
    configDir,appDir,env:{PATH:dirname(process.execPath)},processes,now:nowMs,
    liveStates:[{serverName:'exa',ready:false,failed:true,error:'HTTP 502',disabled:false}]
  }).servers.find(s=>s.name==='exa');
  assert.equal(liveFailed.status,'never-loaded');
  assert.equal(liveFailed.error,'HTTP 502');

  assert.throws(()=>setMcpServerEnabled({configDir,appDir,plugin:'../outside',name:'fast',enabled:false}),/插件名称无效/);
  assert.throws(()=>setMcpServerEnabled({configDir,appDir,name:'__proto__',enabled:false}),/服务名称无效/);
  assert.throws(()=>setMcpServerEnabled({configDir,appDir,name:'nonexistent',enabled:false}),/未找到 MCP 服务配置/);
  if(process.platform!=='win32'){
    symlinkSync(join(configDir,'mcp_config.json'),join(configDir,'plugins','agy-fast','link.json'));
    rmSync(join(configDir,'plugins','agy-fast','mcp_config.json'));
    symlinkSync(join(configDir,'mcp_config.json'),join(configDir,'plugins','agy-fast','mcp_config.json'));
    assert.throws(()=>setMcpServerEnabled({configDir,appDir,plugin:'agy-fast',name:'fetch',enabled:false}),/符号链接/);
    // A plugin folder that is itself a symlink (agy-fast dev symlink mode) is allowed; the linked file is edited.
    const devCheckout=mkdtempSync(join(tmpdir(),'agy-fast-dev-'));
    t.after(()=>rmSync(devCheckout,{recursive:true,force:true}));
    writeFileSync(join(devCheckout,'mcp_config.json'),JSON.stringify({mcpServers:{fast:{command:'node'}}}));
    symlinkSync(devCheckout,join(configDir,'plugins','linked-dev'));
    setMcpServerEnabled({configDir,appDir,plugin:'linked-dev',name:'fast',enabled:false});
    assert.equal(JSON.parse(readFileSync(join(devCheckout,'mcp_config.json'),'utf8')).mcpServers.fast.disabled,true);
  }
});

test('workspace-nav diagnostics.toggleMcp updates config, triggers live refresh, and renders interactive switches in Diagnostics UI',async t=>{
  const {appDir,configDir,dataDir}=fixture(t);
  writeFileSync(join(configDir,'mcp_config.json'),JSON.stringify({mcpServers:{
    exa:{serverUrl:'https://mcp.exa.ai/mcp'}
  }},null,2));
  mkdirSync(join(configDir,'plugins','gemini-api'),{recursive:true});
  writeFileSync(join(configDir,'plugins','gemini-api','mcp_config.json'),JSON.stringify({mcpServers:{
    'gemini-api-docs':{serverUrl:'https://gemini-api-docs-mcp.dev'}
  }},null,2));

  const evalCalls=[];
  const liveMap=new Map([
    ['exa',{serverName:'exa',ready:true,failed:false,toolCount:2,disabled:false}],
    ['gemini-api_gemini-api-docs',{serverName:'gemini-api_gemini-api-docs',ready:true,failed:false,toolCount:2,disabled:false}]
  ]);
  const bus=createHookBus();
  await registerWorkspaceNav(bus,{
    pluginRoot:fileURLToPath(new URL('..',import.meta.url)),
    dataDir,appDir,
    settings:{get:()=>({enabled:true,sessionSearch:true})},
    remote:{},
    hubWindows:{
      list:()=>[{targetId:'win-local',sshHost:'',sshKind:''}],
      evalIn:async(targetId,expression)=>{
        evalCalls.push({targetId,expression});
        const globalCfg=JSON.parse(readFileSync(join(configDir,'mcp_config.json'),'utf8'));
        const plugCfg=JSON.parse(readFileSync(join(configDir,'plugins','gemini-api','mcp_config.json'),'utf8'));
        liveMap.set('exa',{serverName:'exa',ready:!globalCfg.mcpServers.exa.disabled,failed:false,toolCount:2,disabled:Boolean(globalCfg.mcpServers.exa.disabled)});
        liveMap.set('gemini-api_gemini-api-docs',{serverName:'gemini-api_gemini-api-docs',ready:!plugCfg.mcpServers['gemini-api-docs'].disabled,failed:false,toolCount:2,disabled:Boolean(plugCfg.mcpServers['gemini-api-docs'].disabled)});
        return [...liveMap.values()];
      }
    }
  });

  const localCtx={clientId:'win-local',sshKind:'',resolveHost:async()=>''};
  const remoteCtx={clientId:'win-ssh',sshKind:'ssh',resolveHost:async()=>'gpu-box'};
  await assert.rejects(
    ()=>bus.dispatchRpc('diagnostics.toggleMcp',{name:'exa',enabled:false},remoteCtx),
    /SSH 远端窗口不支持修改本机 MCP 配置/
  );

  // Mount Diagnostics panel against workspace-nav RPCs
  const states=[],effects=[];let idx=0;
  const React={
    createElement:(type,props,...children)=>({type,props:props||{},children}),
    Fragment:'fragment',
    useState:init=>{const n=idx++;if(!(n in states))states[n]=typeof init==='function'?init():init;return[states[n],v=>{states[n]=typeof v==='function'?v(states[n]):v;}];},
    useEffect:fn=>effects.push(fn)
  };
  const context=vm.createContext({
    React,
    navigator:{userAgent:'Antigravity/2.39.0'},
    location:{pathname:'/powertools'},
    document:{createElement:()=>({dataset:{},remove(){}}),head:{append(){}},querySelector:()=>null},
    URL,setInterval:()=>1,clearInterval(){},
    UP:'row',TP:'card',VP:'section',Uy:'button',XP:'switch',k0:'disclosure',dq:'icon',Sy:'tooltip'
  });
  vm.runInContext(readFileSync(new URL('../lib/native-panels.js',import.meta.url),'utf8'),context);
  const inflight=[];
  const panels=context.__agyPanels({
    version:'1.4.9',
    t:v=>v,
    options:()=>({language:'zh-CN',enabled:true}),
    adapter:{conversationDirectory:()=>({byId:{c1:{}},subagentIds:[]})},
    request:(method,payload)=>{
      const p=bus.dispatchRpc(method,{...payload,method},localCtx).then(res=>res.reply);
      inflight.push(p);
      return p;
    }
  });
  const flush=async()=>{while(inflight.length){const batch=inflight.splice(0);await Promise.allSettled(batch);}await new Promise(r=>setImmediate(r));};
  const render=()=>{effects.length=0;idx=0;return panels.Diagnostics({active:true});};
  const find=(node,id)=>{
    if(!node||typeof node!=='object')return null;
    if(node.props?.['data-testid']===id)return node;
    for(const child of [].concat(node.children||[])){const hit=find(child,id);if(hit)return hit;}
    return null;
  };

  let tree=render();
  effects[0]();
  await flush();
  tree=render();
  const exaSwitch=find(tree,'agy-mcp-toggle-exa');
  const plugSwitch=find(tree,'agy-mcp-toggle-gemini-api_gemini-api-docs');
  assert.ok(exaSwitch,'renders global MCP switch');
  assert.ok(plugSwitch,'renders plugin MCP switch');
  assert.equal(exaSwitch.props.checked,true);
  assert.equal(plugSwitch.props.checked,true);

  // Turn off plugin MCP server; while it refreshes, the other rows stay usable
  plugSwitch.props.onCheckedChange(false);
  tree=render();
  assert.equal(find(tree,'agy-mcp-toggle-gemini-api_gemini-api-docs').props.disabled,true);
  assert.equal(find(tree,'agy-mcp-toggle-exa').props.disabled,false);
  await flush();
  tree=render();
  assert.equal(find(tree,'agy-mcp-toggle-gemini-api_gemini-api-docs').props.checked,false);
  assert.equal(JSON.parse(readFileSync(join(configDir,'plugins','gemini-api','mcp_config.json'),'utf8')).mcpServers['gemini-api-docs'].disabled,true);
  assert.ok(evalCalls.some(c=>c.expression.includes('syncMcpServers?.(true, "gemini-api_gemini-api-docs")')),'reloads only the toggled plugin server');
  assert.ok(!evalCalls.some(c=>/syncMcpServers\?\.\(true, ""\)/.test(c.expression)),'never asks for a full MCP reload');

  // Turn plugin MCP server back on
  find(tree,'agy-mcp-toggle-gemini-api_gemini-api-docs').props.onCheckedChange(true);
  await flush();
  tree=render();
  assert.equal(find(tree,'agy-mcp-toggle-gemini-api_gemini-api-docs').props.checked,true);
  assert.equal('disabled' in JSON.parse(readFileSync(join(configDir,'plugins','gemini-api','mcp_config.json'),'utf8')).mcpServers['gemini-api-docs'],false);
});
