import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {snapshot} from '../index/report.mjs';

export function writeInputs({D,links,events},output='.reports') {
 const old=JSON.parse(readFileSync('scripts/index/archive/endeks.json'));
 const days=D.tarihler;
 const changes=execFileSync('git',['log','--first-parent','--reverse','--format=%H',old.surum+'..HEAD','--','data/collection_checkpoint.json'])
   .toString().trim().split(/\r?\n/).filter(Boolean);
 assert.equal(days.length,old.tarihler.length+changes.length);
 assert.deepEqual(days.slice(0,old.tarihler.length),old.tarihler);
 mkdirSync(output+'/gun',{recursive:true});
 for (const [i,rev] of changes.entries()) {
   const {d,total,counts,data,run}=snapshot(rev);
   assert.equal(days[i+old.tarihler.length],d);
   if (d===D.son) assert.equal(run,D.kosu);
   writeFileSync(output+'/gun/'+d+'.json.gz',gzipSync(JSON.stringify({d,total,counts,data}),{level:2}));
 }
 writeFileSync(output+'/durum.json',JSON.stringify({D,events,links}));
}
