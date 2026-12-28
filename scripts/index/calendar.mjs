import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
export const dayMs=86400000;
const approved=new Set(JSON.parse(readFileSync(new URL('missing-days.json',import.meta.url))));
export function missingBetween(a,b) {
  const x=Date.parse(a), y=Date.parse(b);
  assert(Number.isFinite(x)&&Number.isFinite(y)&&y>x&&((y-x)%dayMs===0),'Yinelenen veya geçersiz gün: '+b);
  const missing=[];
  for(let t=x+dayMs;t<y;t+=dayMs){
    const d=new Date(t).toISOString().slice(0,10);
    assert(approved.has(d),'Onaysız eksik gün: '+d);
    missing.push(d);
  }
  return missing;
}
export const discontinuity=(dates,n)=>Date.parse(dates.at(-1))-Date.parse(dates.at(-n-1))!==n*dayMs;
