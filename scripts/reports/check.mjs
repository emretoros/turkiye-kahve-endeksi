import {readFileSync, readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {pilotData} from '../../src/pilot/scope.mjs';

const read = path=>readFileSync(path,'utf8');
const doc = file=>JSON.parse(read(file));

export function checkReports() {
  const {date,runId} = doc('data/collection_checkpoint.json');
  const panel=doc('.reports/panel.json'), sector=doc('.reports/sector.json');
  const pilot=pilotData(panel);
  assert.equal(panel.days.at(-1),date);
  assert.equal(sector.last,date);
  assert.equal(panel.run,runId);
  assert.equal(sector.run,runId);
  const count=doc('data/roasters.json').length;
  assert.equal(panel.ids.length,count);
  assert.equal(pilot.firms.length,count);
  assert.equal(new Set(pilot.firms.map(f=>f.id)).size,count);
  const root=read('dist/index.html');
  for(const [path,key,raw] of [['isletme','data',panel],['sektor','sector-data',sector],['pilot','pilot-data',pilot]]) {
    const html=read('dist/'+path+'/index.html');
    assert(root.includes('/'+path+'/'),path+' bağlantısı eksik');
    for(const token of ['name="index-date" content="'+date+'"','name="index-run" content="'+runId+'"','id="access-gate"','id="coffee-index-app"','is-locked','/access.js?']) {
      assert(html.includes(token),path+' eksik bileşen '+token);
    }
    const marker='<script id="'+key+'" type="application/json">';
    const start=html.indexOf(marker);
    assert(start>=0,path+' veri alanı eksik');
    const end=html.indexOf('</script>',start);
    assert(end>start);
    assert.deepEqual(JSON.parse(html.slice(start+marker.length,end)),raw,path+' sayfası üretim verisiyle uyuşmuyor.');
  }
  assert(readdirSync('dist/_astro').some(file=>file.startsWith('rapor-pdf.') && file.endsWith('.js')),'PDF modülü eksik.');
  assert(read('dist/isletme/index.html').includes('id="pdf-button"'));
  assert.equal(read('public/access.js'),read('dist/access.js'));
  console.log('Sektör, işletme ve pilot kapsamı aynı kapanışta doğrulandı.',date,count);
}
checkReports();
