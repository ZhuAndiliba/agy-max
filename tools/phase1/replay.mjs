// Exercise the actual historical update workers against isolated installs.
// Only the network response and host-ready callback are simulated.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const repo=resolve(import.meta.dirname,'../..');
const tmp=mkdtempSync(join(tmpdir(),'agy-update-replay-'));
const get=(root,path)=>import(pathToFileURL(join(root,path)).href);
const read=path=>JSON.parse(readFileSync(path,'utf8'));
function extract(ref) {
  const tree=join(tmp,ref), archive=tree+'.tar';
  mkdirSync(tree);
  execFileSync('git',['archive','--format=tar','--output='+archive,ref],{cwd:repo});
  execFileSync('tar',['-xf',archive,'-C',tree]);
  return tree;
}
try {
  const current=extract('v1.5.1');
  const {collectPackage,encodePackage,releaseName,sha256}=await get(current,'lib/package.mjs');
  const original=collectPackage(current);
  const slim={...original,files:original.files.filter(f=>!f.path.startsWith('vendor/seeds/') &&
    !/^packages\/(?!core\/)/.test(f.path) && !f.path.startsWith('lib/vendor/agy-fast/'))};
  const bytes=encodePackage(slim),version=slim.version,name=releaseName(version);
  const asset={name,sha256:sha256(bytes),url:'https://github.com/local/fixture/releases/download/v'+version+'/'+name};
  const results=[];
  for (const ref of ['v1.4.5','v1.4.10','v1.5.0']) {
    const root=extract(ref);
    const {installPlugin,installationPaths}=await get(root,'lib/lifecycle.mjs');
    const {runUpdateJob}=await get(root,'lib/update-manager.mjs');
    const {createModuleRegistry}=await get(root,'packages/core/module-registry.mjs');
    for(const scenario of ['files-only','startup-failure']){
      const home=join(tmp,ref+'-'+scenario);
      const paths=installationPaths(home);
      mkdirSync(paths.data,{recursive:true});
      const options=join(paths.data,'settings.json');
      const saved=JSON.stringify({agyFast:false,language:'en',themePalette:'aurora'});
      writeFileSync(options,saved);
      await installPlugin({source:root,home,skipAgyFast:true});
      const registry=createModuleRegistry({home,pluginRoot:paths.installed,dataDir:paths.data,version:ref.slice(1)});
      await registry.installModule('optics',{preferSeed:true});
      await registry.uninstallModule('i18n');
      const manifest=join(paths.data,'modules-manifest.json');
      const before=read(manifest);
      assert.ok(before.installed.includes('optics') && before.explicitlyUninstalled.includes('i18n'));
      const job=join(paths.data,'jobs','test');
      mkdirSync(job,{recursive:true});
      let verified=false, rolledBack=false, warnings=[];
      try {
        const answer=await runUpdateJob({format:1,home,job,version,asset},{
          fetcher:async url=>{assert.equal(url,asset.url);return new Response(bytes);},
          verify:async()=>{
            assert.equal(read(join(paths.installed,'plugin.json')).version,version);
            assert.ok(!existsSync(join(paths.installed,'packages','optics')));
            verified=true;
            if (scenario==='startup-failure') throw Error('injected startup failure');
          }
        });
        warnings=answer.warnings||[];
      } catch(e) {
        if(!e.rolledBack || e.message!=='injected startup failure')throw e;
        rolledBack=true;
      }
      const finalVersion=read(join(paths.installed,'plugin.json')).version;
      assert.ok(verified);
      assert.equal(rolledBack,scenario==='startup-failure');
      assert.equal(finalVersion,rolledBack ? ref.slice(1) : version);
      const after=read(manifest);
      const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
      const missing=after.installed.filter(id=>!existsSync(join(paths.data,'modules',id,'module.json')));
      results.push({ref,scenario,finalVersion,rolledBack,settingsPreserved:readFileSync(options,'utf8')===saved,
        selectionPreserved:same(after.installed,before.installed)&&same(after.explicitlyUninstalled,before.explicitlyUninstalled),
        added:after.installed.filter(id=>!before.installed.includes(id)),missing,
        oldModuleVersions:[...new Set(after.installed.filter(id=>!missing.includes(id)).map(id=>read(join(paths.data,'modules',id,'module.json')).version))],
        warnings:warnings.length});
    }
  }
  console.log(JSON.stringify(results,null,2));
  if (results.some(r=>!r.settingsPreserved || !r.selectionPreserved || r.missing.length || r.warnings)) process.exitCode=1;
} finally { rmSync(tmp,{recursive:true,force:true}); }
