import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {zipStore} from '../src/zip.js';

const cli=fileURLToPath(new URL('../src/cli.js',import.meta.url));
function run(args){return spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});}

function readStoredEntries(zip){
  const entries=new Map();let offset=0;
  while(zip.readUInt32LE(offset)===0x04034b50){
    const size=zip.readUInt32LE(offset+18),nameLength=zip.readUInt16LE(offset+26),extraLength=zip.readUInt16LE(offset+28);
    const name=zip.subarray(offset+30,offset+30+nameLength).toString('utf8');
    const start=offset+30+nameLength+extraLength;
    entries.set(name,zip.subarray(start,start+size).toString('utf8'));
    offset=start+size;
  }
  return entries;
}

test('creates a shareable ZIP containing a redacted reproduction bundle',t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'repro-zip-'));
  const root=path.join(base,'repo'),archive=path.join(base,'report.zip');fs.mkdirSync(root);
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'log.txt'),'password=private-example-value');
  const result=run(['capture','--root',root,'--out',archive,'--command','npm test','--log','log.txt']);
  assert.equal(result.status,0,result.stderr);
  const bytes=fs.readFileSync(archive);
  assert.equal(bytes.readUInt32LE(0),0x04034b50);
  assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50);
  const entries=readStoredEntries(bytes);
  assert.ok(entries.has('README.md'));
  assert.ok(entries.has('manifest.json'));
  assert.match(entries.get('logs/log.txt'),/REDACTED/);
  assert.doesNotMatch([...entries.values()].join('\n'),/private-example-value/);
});

test('rejects duplicate and traversal ZIP paths',()=>{
  assert.throws(()=>zipStore([{name:'../escape',data:'x'}]));
  assert.throws(()=>zipStore([{name:'same',data:'a'},{name:'same',data:'b'}]));
});

test('keeps multiple same-named nested logs in a ZIP archive',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'repro-zip-logs-'));
  const root=path.join(dir,'repo'),archive=path.join(dir,'logs.zip');fs.mkdirSync(root);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const folder of ['first','second']){
    const nested=path.join(root,'logs',folder);fs.mkdirSync(nested,{recursive:true});
    fs.writeFileSync(path.join(nested,'server.log'),folder+' failure');
  }
  const result=run(['capture','--root',root,'--out',archive,'--command','npm test',
    '--log','logs/first/server.log','--log','logs/second/server.log']);
  assert.equal(result.status,0,result.stderr);
  const entries=readStoredEntries(fs.readFileSync(archive));
  assert.equal(entries.get('logs/logs/first/server.log'),'first failure');
  assert.equal(entries.get('logs/logs/second/server.log'),'second failure');
});
