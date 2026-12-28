"""Materialise the accepted historical observations and validate both reports."""
from pathlib import Path
import gzip
import hashlib
import json
import math
import subprocess
import sys

from motion import build as build_motion, read

base = Path('.reports')
here = Path(__file__).resolve().parent

def save(name, val):
    (base / name).write_text(json.dumps(val, ensure_ascii=False, allow_nan=False, separators=(',',':')),encoding='utf8')

def historical(days):
    blob = (here / 'gecmis.json.gz').read_bytes()
    assert hashlib.sha256(blob).hexdigest() == '1dc3d67398257223ecb4828cfcab90f457f27bf6036cb5971ceeffd5183a5c9b'
    meta, deltas = json.loads(gzip.decompress(blob))
    assert days[:len(deltas)] == meta['dates']
    save('sabit.json',meta)
    rows = {}
    for day, (snap,removed,added,order) in zip(days,deltas):
        assert snap['d'] == day
        for key in removed:
            del rows[key]
        rows.update({row[0]:row for row in added})
        snap['data'] = [rows[key] for key in order or sorted(rows)]
        assert len(snap['data']) == snap['counts']['ok'] == len(rows)
        raw = json.dumps(snap,ensure_ascii=False,separators=(',',':')).encode()
        (base/'gun'/(day+'.json.gz')).write_bytes(gzip.compress(raw,compresslevel=2,mtime=0))

def verify(d, p, s):
    days, last = d['tarihler'], d['son']
    assert p['days'] == days and s['last'] == days[-1] == last
    assert s['run'] == d['kosu'] and len(days) == p['N']+1
    ids = {x['id'] for x in read(Path('data/roasters.json'))}
    assert len(p['ids']) == len(ids) == d['kayitli'] == s['registered']
    assert set(p['ids']) == ids == {int(x) for x in p['f']}
    assert set(p['periods']) == {7,15,30,len(days)-1}
    assert s['tracked'] == len(d['saticilar']) == sum(x['follow'] for x in p['f'].values())
    monthly = s['months'][last[:7]]
    assert monthly['stock']['end'] == last
    close = monthly['stock']['closing']
    for m,x in p['f'].items():
        assert set(x['peers']) <= ids - {int(m)}
        assert all(int(m) in p['f'][str(n)]['peers'] for n in x['peers'])
        for j,z in enumerate(x['s']):
            if z['n'] is not None:
                assert z['n'] == z['a'] + z['o'] + z['u']
                assert 0 <= z['v'] <= z['a']
            assert all(len(row[2])==len(days) for row in z['urows'])
            for t in p['periods']:
                assert str(t) in z['w']
                obs, net = p['M']['stats'][m][j][str(t)][:2]
                assert 0 <= obs <= t and (net is None) == (obs==0)
    assert len(p['P']['stats']) == 4*len(ids)
    for t in p['periods']:
        for j,k in enumerate(('genel','250')):
            data = p['sector'][str(t)][j]
            src = d['seriler'][k]['donemler'][str(t)]
            assert (data['pct'] is None and src['yuzde'] is None) or math.isclose(data['pct'],src['yuzde'],abs_tol=1e-8)
            assert [data[key]for key in ('comp','up','down')] == [src[key]for key in ('satici','artan','dusen')]
            assert data['lo']==days[-t-1]
            if not j:
                assert [data['s'],data['o'],data['u']] == [close['stock'],close['out'],close['unknown']]
    print('Sektör ve işletme raporları',last,d['kosu'],len(ids),'işletme',len(days),'kapanış')

if __name__=='__main__':
    if not __debug__:
        raise RuntimeError('Doğrulama için Python optimizasyonunu kapatın.')
    source=read(base/'durum.json')['D']
    historical(source['tarihler'])
    for module in ('sector','business'):
        subprocess.run([sys.executable,'-B','-X','utf8',str(here/module/'build.py'),str(base)],check=True)
    panel=read(base/'business.json')
    panel['M']=build_motion(base)
    panel['run']=source['kosu']
    verify(source,panel,read(base/'sector.json'))
    save('panel.json',panel)
