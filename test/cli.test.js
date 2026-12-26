import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-test-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  return {dir, repo, out:path.join(dir,'bundle')};
}
function run(args) { return spawnSync(process.execPath, [cli, ...args], {encoding:'utf8', timeout:15000}); }

test('captures selected files, redacts secrets, and never executes command', t => {
  const {dir,repo,out} = fixture(t);
  fs.writeFileSync(path.join(repo,'source.txt'), 'password="verysecret123"\nhello');
  fs.writeFileSync(path.join(repo,'log.txt'), 'failure');
  const marker = path.join(dir,'executed');
  const result = run(['capture','--root',repo,'--out',out,'--command','touch ' + marker,
    '--include','source.txt','--log','log.txt']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(marker), false);
  const content = fs.readFileSync(path.join(out,'files','source.txt'),'utf8');
  assert.match(content, /REDACTED/);
  assert.doesNotMatch(content, /verysecret123/);
  const manifest = JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8'));
  assert.equal(manifest.reproduction.commandExecuted, false);
  assert.equal(manifest.artifacts.length, 2);
  assert.equal(fs.readFileSync(path.join(out,'logs','log.txt'),'utf8'), 'failure');
});

test('rejects traversal, output inside repo, and overwrites', t => {
  const {dir,repo,out} = fixture(t);
  fs.writeFileSync(path.join(repo,'a.txt'),'a');
  fs.writeFileSync(path.join(dir,'outside.txt'),'outside');
  const base = ['capture','--root',repo,'--out',out,'--command','example'];
  assert.notEqual(run([...base,'--include','../outside.txt']).status, 0);
  assert.notEqual(run(['capture','--root',repo,'--out',path.join(repo,'bundle'),'--command','x','--include','a.txt']).status, 0);
  fs.mkdirSync(out);
  assert.notEqual(run([...base,'--include','a.txt']).status, 0);
});
test('rejects an output path disguised by a directory link', t => {
  const {dir,repo} = fixture(t);
  const alias=path.join(dir,'alias');
  try {fs.symlinkSync(repo,alias,process.platform==='win32'?'junction':'dir');}
  catch {t.skip('Directory links unavailable');return;}
  fs.writeFileSync(path.join(repo,'a.txt'),'a');
  const result=run(['capture','--root',repo,'--out',path.join(alias,'bundle'),'--command','x','--include','a.txt']);
  assert.notEqual(result.status,0);
  assert.equal(fs.existsSync(path.join(repo,'bundle')),false);
});
test('previews the manifest without writing a bundle', t=>{
  const {repo,out}=fixture(t);
  fs.writeFileSync(path.join(repo,'log.txt'),'password=example-secret');
  const result=run(['capture','--root',repo,'--preview','--command','npm test','--log','log.txt']);
  assert.equal(result.status,0,result.stderr);
  const manifest=JSON.parse(result.stdout);
  assert.equal(manifest.artifacts[0].source,'log.txt');
  assert.equal(manifest.artifacts[0].redactionCount,1);
  assert.doesNotMatch(result.stdout,/example-secret/);
  assert.equal(fs.existsSync(out),false);
});

test('keeps a command containing Markdown fences inside the reproduction block',t=>{
  const {repo,out}=fixture(t);
  fs.writeFileSync(path.join(repo,'a.txt'),'example');
  const command='echo safe\n```\n# this is still command text';
  const result=run(['capture','--root',repo,'--out',out,'--command',command,'--include','a.txt']);
  assert.equal(result.status,0,result.stderr);
  const readme=fs.readFileSync(path.join(out,'README.md'),'utf8');
  assert.match(readme,/````sh/);
  assert.match(readme,/```\n# this is still command text/);
});

test('--version reports the package.json version', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const result = run(['--version']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), pkg.version);
});

test('redaction keeps literal dollar signs from secret values instead of expanding them', t => {
  const {repo,out} = fixture(t);
  fs.writeFileSync(path.join(repo,'secret.txt'), 'password=abc$&def\n');
  const result = run(['capture','--root',repo,'--out',out,'--command','x','--include','secret.txt']);
  assert.equal(result.status, 0, result.stderr);
  const content = fs.readFileSync(path.join(out,'files','secret.txt'),'utf8');
  assert.equal(content.includes('abc$&def'), false);
  assert.match(content, /REDACTED:credential/);
});

test('explains a missing include file instead of leaking an ENOENT stack', t => {
  const {repo,out} = fixture(t);
  const result = run(['capture','--root',repo,'--out',out,'--command','x','--include','missing.txt']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Input does not exist: missing\.txt/);
});

test('explains a missing --root directory', t => {
  const {dir,out} = fixture(t);
  const result = run(['capture','--root',path.join(dir,'nope'),'--out',out,'--command','x','--include','a.txt']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--root does not exist/);
});

test('accepts an absolute include path whose drive-letter case differs', t => {
  if (process.platform !== 'win32') { t.skip('Windows-only case-insensitivity check'); return; }
  const {repo,out} = fixture(t);
  fs.writeFileSync(path.join(repo,'a.txt'),'a');
  const flipped = repo[0] === repo[0].toUpperCase() ? repo[0].toLowerCase() : repo[0].toUpperCase();
  const mixed = flipped + repo.slice(1);
  const result = run(['capture','--root',repo,'--out',out,'--command','x','--include',path.join(mixed,'a.txt')]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(out,'files','a.txt'),'utf8'),'a');
});

test('preserves nested log paths when basenames match',t=>{
  const {repo,out}=fixture(t);
  for(const folder of ['first','second']){
    const nested=path.join(repo,'logs',folder);fs.mkdirSync(nested,{recursive:true});
    fs.writeFileSync(path.join(nested,'server.log'),folder+' failure');
  }
  const result=run(['capture','--root',repo,'--out',out,'--command','npm test',
    '--log','logs/first/server.log','--log','logs/second/server.log']);
  assert.equal(result.status,0,result.stderr);
  assert.equal(fs.readFileSync(path.join(out,'logs','logs','first','server.log'),'utf8'),'first failure');
  assert.equal(fs.readFileSync(path.join(out,'logs','logs','second','server.log'),'utf8'),'second failure');
});
