// Reproducible snapshot of a trusted local release, never the running installation.
// The stock build mutates vendor/seeds, so run it only in an exported tree.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const repo = resolve(import.meta.dirname,'../..');
const git = (...args) => execFileSync('git',args,{cwd:repo, encoding:'utf8'});
const baseline = 'v1.5.1';
const clients = ['v1.4.4','v1.4.5','v1.4.6','v1.4.7','v1.4.8','v1.4.9','v1.4.10','v1.5.0',baseline];
const probes = ['scripts/ssh-mcp-server.mjs','scripts/ssh-boundary-hook.mjs','scripts/cache-keepalive-hook.mjs',
  'scripts/image-compact-hook.mjs','lib/image-compact-hook.mjs'];
const treeBytes = path => statSync(path).isFile() ? statSync(path).size :
  readdirSync(path).reduce((a,file)=>a+treeBytes(join(path,file)),0);
function attempt(f) {
  try { f(); return 'ok'; } catch (e) { return e.message; }
}

export async function audit(candidatePath) {
  const temp = mkdtempSync(join(tmpdir(),'agy-preflight-'));
  try {
    const root=join(temp,'source'), out=join(temp,'dist'), home=join(temp,'home');
    for(const dir of [root,out,home]) mkdirSync(dir);
    git('archive','--format=tar','--output='+join(temp,'base.tar'),baseline);
    execFileSync('tar',['-xf',join(temp,'base.tar'),'-C',root]);
    const load = path => import(pathToFileURL(join(root,path)).href);
    const {collectPackage,encodePackage,releaseName,writePackage,sha256}=await load('lib/package.mjs');
    const {MODULE_CATALOG}=await load('packages/core/catalog.mjs');
    const {createModuleRegistry}=await load('packages/core/module-registry.mjs');
    const {decodeModuleBundle,encodeModuleBundle,moduleReleaseName,moduleSeedName}=await load('packages/core/module-bundle.mjs');
    const source=collectPackage(root);
    execFileSync(process.execPath,['scripts/build-release.mjs',out],{cwd:root,env:{...process.env,HOME:home}});
    const full=readFileSync(join(out,releaseName(source.version)));
    assert.equal(sha256(encodePackage(source)),sha256(full),'tagged seeds differ from rebuilt seeds');
    const subset=(pkg,filter)=>({...pkg,files:pkg.files.filter(f=>filter(f.path))});
    const lean = subset(source,p=>!p.startsWith('vendor/seeds/') && !/^packages\/(?!core\/)/.test(p));
    const slim = subset(lean,p=>!p.startsWith('lib/vendor/agy-fast/'));
    const rawBytes = pkg=>pkg.files.reduce((a,f)=>a+Buffer.byteLength(f.data,'base64'),0);
    const leanBytes = encodePackage(lean), slimBytes = encodePackage(slim);
    const sizes = {
      full:full.length, sha256:sha256(full), zip:statSync(join(out,'agy-max-'+baseline+'.zip')).size,
      fullFiles:source.files.length, fullRaw:rawBytes(source),
      noModules:leanBytes.length, noModulesOrFast:slimBytes.length
    };
    const modules=[], owners=new Map();
    for(const mod of MODULE_CATALOG) {
      const {id,defaultInstalled,settingsKeys,dataFiles=[]}=mod;
      const dir=join(root,'packages',id);
      const code=readFileSync(join(dir,'service.mjs'),'utf8');
      // Count only direct calls with literal filenames. No claim of transitive coverage.
      const imports=Array.from(code.matchAll(/\bimportCoreLib\s*\(\s*['"]([^'"]+)['"]\s*\)/g),m=>m[1]);
      for(const file of imports) {
        assert.ok(statSync(join(root,'lib',file)).isFile());
        if (!owners.has(file)) owners.set(file,[]);
        owners.get(file).push(id);
      }
      const bytes=readFileSync(join(out,moduleReleaseName(id,source.version)));
      assert.ok(bytes.equals(readFileSync(join(root,'vendor/seeds',moduleSeedName(id)))));
      const pkg=decodeModuleBundle(bytes,{expectedId:id,expectedVersion:source.version});
      const row={id,defaultInstalled,imports,bytes:bytes.length,decoded:rawBytes(pkg),settingsKeys,dataFiles};
      if(id==='chat-flow') row.withoutParser=encodeModuleBundle(subset(pkg,p=>!p.startsWith('vendor/anydoc-wasm/'))).length;
      modules.push(row);
    }
    const references=modules.reduce((a,m)=>a+m.imports.length,0);
    const dependencies=Object.fromEntries([...owners.entries()].sort(([a],[b])=>a.localeCompare(b,'en')));
    function fresh(pkg,name) {
      const local=join(home,name),pluginRoot=join(local,'plugin'),dataDir=join(local,'data');
      writePackage(pkg,pluginRoot);
      const registry=createModuleRegistry({home:local,pluginRoot,dataDir,version:pkg.version,fetcher:null});
      const declared=registry.ensureInitialized().installed;
      const active=registry.activeIds();
      return {declared,active,installedBytes:treeBytes(pluginRoot),moduleBytes:active.reduce((a,id)=>a+treeBytes(registry.moduleDir(id)),0)};
    }
    const clean=fresh(source,'stock'), stripped=fresh(slim,'stripped');
    const matrix=[];
    const candidate = candidatePath ? readFileSync(candidatePath) : null;
    const version = candidate && basename(candidatePath).match(/^agy-max-v(\d+\.\d+\.\d+)\.pkg2?\.gz$/)?.[1];
    if (candidate && !version) throw Error('请保留应用内更新包的原始文件名');
    const compatibility=[];
    for(const ref of clients) {
      const path=join(temp,ref+'.mjs');
      writeFileSync(path,git('show',ref+':lib/package.mjs'));
      const old=await import(pathToFileURL(path).href);
      if (candidate) {
        const expected = old.releaseName(version);
        const limit = old.MAX_UPDATE_BYTES ?? 16*1024*1024;
        const nameMatches = expected === basename(candidatePath);
        const withinLimit = candidate.length <= limit;
        const validation = withinLimit ? attempt(()=>old.decodePackage(candidate,version)) : '文件超限';
        compatibility.push({ref,expected,nameMatches,withinLimit,validation,
          readable:nameMatches && withinLimit && validation==='ok'});
      }
      const removed={};
      for(const file of probes) {
        const result=attempt(()=>old.validatePackage(subset(slim,p=>p!==file),source.version));
        if(result!=='ok') removed[file]=result;
      }
      const decode = bytes=>attempt(()=>old.decodePackage(bytes,source.version));
      matrix.push({ref,asset:old.releaseName(source.version),sameAsset:old.releaseName(source.version)===releaseName(source.version),
        full:decode(full),lean:decode(leanBytes),slim:decode(slimBytes),removed});
    }
    return {baseline,commit:git('rev-parse',baseline+'^{commit}').trim(),node:process.version,sizes,
      clean,stripped,modules,references,dependencies,matrix,
      ...(candidate ? {candidate:{name:basename(candidatePath),sha256:sha256(candidate),compatibility}} : {})};
  } finally { rmSync(temp,{recursive:true,force:true}); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if(process.argv.length>3) throw Error('只接收一个本地候选包');
  const result=await audit(process.argv[2]);
  console.log(JSON.stringify(result,null,2));
  // v1.4.4 uses the older asset name and follows the manual ZIP path.
  if (result.candidate?.compatibility.some(row=>row.ref!=='v1.4.4' && !row.readable)) process.exitCode=1;
}
