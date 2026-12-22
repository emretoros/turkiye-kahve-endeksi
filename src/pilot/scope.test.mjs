import test from 'node:test';
import assert from 'node:assert/strict';
import {interest,pilotData} from './scope.mjs';

test('Only qualifying matches appear in offer examples',()=>{
  const ids=[1,2,3,4];
  const keyed=fn=>Object.fromEntries(ids.map(id=>[id,fn(id)]));
  const data=pilotData({
    ids,days:['2026-12-22'],run:'sample',sector:{7:[]},
    f:keyed(id=>({n:String(id),follow:id!==4,s:[{a:0}]})),
    M:{stats:keyed(()=>[{30:[7]}])},
    P:{
      cells:[[1,'A',50,'Filtre'],[1,'B',100,'Filtre'],[1,'C',250,'Filtre'],
             [2,'B',100,'Filtre'],[2,'C',250,'Filtre']],
      days:[127,64,67,67,66],
      pairs:[[1,2,0],[2,1,0]],nearpairs:[[1,2,0]],
      stats:ids.flatMap(i=>[[i,0,0,...(i<=2?[10,2,2,1]:[null,0,0,0])],[i,0,1,...(i===1?[10,1,1,1]:[null,0,0,0])]])
    }
  });
  assert.deepEqual(data.firms.map(f=>f.scope),['peers','market','limited','outside']);
  assert.deepEqual(data.firms[0].examples,['C · 250 g · Filtre']);
  assert.equal(data.firms[1].examples.length,2);
  assert.deepEqual(data.firms[2].examples,[]);
});

test('The request distinguishes optional renewal from an order',()=>{
  for(const scope of ['market','peers','limited','outside']){
    for(const cadence of ['once','monthly']){
      const {subject,body}=interest({scope,name:'Kahve'},cadence,'rakip fiyatları','2026-12-22');
      const eligible=['market','peers'].includes(scope);
      assert.equal(subject.includes('teklif'),eligible);
      assert.equal(body.includes('aylık'),eligible && cadence==='monthly');
      assert.equal(body.includes('rakip fiyatları'),eligible);
      assert(body.includes('ödeme onayı değildir'));
    }
  }
});
