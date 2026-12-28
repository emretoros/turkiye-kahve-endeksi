"""Rebuild seller price paths from the same stock and price pairs as the index."""
import gzip
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

def read(p):
    return json.loads(p.read_bytes())

def pct(logs):
    if not logs:
        return None
    x = 100 * math.expm1(sum(logs))
    return x if abs(x) > 1e-9 else 0

def build(base):
    state = read(base / 'durum.json')
    D, links = state['D'], state['links']
    days = D['tarihler']
    N = len(days) - 1
    hist = read(base / 'sabit.json')
    ids = [r['id'] for r in read(Path('data/roasters.json'))]
    assert len(set(ids)) == len(ids) == D['kayitli']
    active = set(map(int, D['saticilar'])) - set(D['teyitsiz'])
    omitted = {tuple(x[:4]) for x in read(Path('scripts/index/excluded.json'))}
    raw, clean, flags, events = {}, {}, {}, {}
    for m in ids:
        raw[m], clean[m], flags[m], events[m] = [{}, {}], [{}, {}], [Counter(), Counter()], []
    old, previous = {}, {}
    for i, d in enumerate(days):
        day = read_gzip(base / 'gun' / (d + '.json.gz'))
        assert day['d'] == d and len(day['data']) == day['counts']['ok']
        segment_start = d in D.get('yeniSeriler',[])
        if segment_start: old, previous = {}, {}
        current, last = {}, {}
        groups, moved = defaultdict(list), Counter()
        for row in day['data']:
            v, p, m, g, pack, x, _, st, name = row[:9]
            if st != 1 or m not in active or (m,p,name,None) in omitted or (m,p,name,v) in omitted:
                continue
            current[v] = row
            before = old.get(v)
            reset = hist['reset'].get(str(v)) if i < len(hist['dates']) else row[11]
            if not before or row[1:5] != before[1:5] or reset == d:
                continue
            b = before[5]
            risk = max(b,x) > 2*min(b,x)
            groups[m,p,g].append((math.log(x/b),risk))
            renamed = before[8:10] != row[8:10]
            if not risk and not renamed:
                if b != x:
                    last[v] = (i,b)
                elif v in previous:
                    last[v] = previous[v]
            if b != x:
                undo = previous[v][0] if not risk and not renamed and v in previous and previous[v][1] == x else 0
                moved[m,p,name,before[8],g,pack,b,x,int(risk),renamed,int(undo)] += 1
        assert len(current) == D['seriler']['genel']['gunluk'][i]['stok']
        previous, old = last, current
        if not i or segment_start:
            continue
        for (m,p,name,oldname,g,pack,b,x,risk,renamed,undo), count in moved.items():
            events[m].append([d,name,g,pack,b,x,count,risk,int(bool(undo))])
        for j, key in enumerate(('genel','250')):
            ref = links[i-1][key]
            plain, adjusted = defaultdict(list), defaultdict(list)
            total = 0
            for (m,p,g), vals in groups.items():
                if j and g != 250:
                    continue
                total += len(vals)
                plain[m].append(sum(x for x,_ in vals)/len(vals))
                kept = [x for x,r in vals if not r]
                if kept:
                    adjusted[m].append(sum(kept)/len(kept))
                flags[m][j][i] = flags[m][j][i] + len(vals)-len(kept)
            assert total == ref['counts']['cift']
            assert set(plain) == set(map(int,ref['shops']))
            for m, vals in plain.items():
                rate = sum(vals)/len(vals)
                assert abs(rate - ref['shops'][str(m)]) < 1e-9
                raw[m][j][i] = rate
            for m, vals in adjusted.items():
                clean[m][j][i] = sum(vals)/len(vals)
    stats, daily = {}, {}
    for m in ids:
        stats[m], daily[m] = [{},{}], [{},{}]
        events[m].sort(key=lambda x:(-days.index(x[0]),x[7],x[1].casefold(),x[2],x[4],x[5]))
        for j in (0,1):
            daily[m][j] = {i:pct([x]) for i,x in clean[m][j].items()}
            for t in (7,15,30,N):
                missing = D['seriler']['genel']['donemler'][str(t)].get('eksik',False)
                if missing:
                    stats[m][j][str(t)] = [0,None,0,0,None,0,None]
                    continue
                seq = [i for i in clean[m][j] if i>N-t]
                ds = [daily[m][j][i] for i in seq]
                net = pct([clean[m][j][i] for i in seq])
                main = pct([x for i,x in raw[m][j].items() if i>N-t])
                last = max((days[i] for i in seq if daily[m][j][i]),default=None)
                count = sum(x for i,x in flags[m][j].items() if i>N-t)
                assert count == sum(z[6] for z in events[m] if z[7] and z[0]>days[N-t] and (not j or z[2]==250))
                stats[m][j][str(t)] = [len(seq),net,sum(x>0 for x in ds),sum(x<0 for x in ds),last,count,main]
    return {key: {str(m): v for m,v in values.items()} for key, values in [('stats',stats),('daily',daily),('events',events)]}

def read_gzip(p):
    return json.loads(gzip.decompress(p.read_bytes()))

if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Doğrulama için optimizasyonu kapatın.')
    path = Path(sys.argv[1])
    result = build(path)
    (path/'motion.json').write_text(json.dumps(result,ensure_ascii=False,allow_nan=False,separators=(',',':')),encoding='utf8')
    print('Fiyat geçmişi doğrulandı',len(result['stats']))
