"""İşletme panelinin fiyat, çeşit ve stok verisini doğrulanmış kapanışlardan üret."""

import gzip
import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
SECTOR = HERE.parent / 'sector'
sys.path.insert(0, str(SECTOR))
from dil import dedup
from prices import compare, fmt, fold

VENDORS = {'kahhve.com': 'Kahhve.com', 'kahve.com': 'Kahve.com',
           'espressoperfetto.com': 'Espresso Perfetto', 'online.erishelva.com.tr': 'Eriş Helva'}
MONTHS = 'Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık'.split()
KINDS = {'Set veya çoklu paket', 'Hediye veya tadım paketi', 'Aromalı veya katkılı kahve'}


def read(path):
    return json.loads(path.read_bytes())


def display_key(name):
    alphabet = ' abcçdefgğhıijklmnoöprsştuüvyz0123456789'
    key = name.replace('I','ı').replace('İ','i').lower()
    return tuple(alphabet.index(c) if c in alphabet else ord(c)+100 for c in key)


def merchants(repo, d):
    report = read(repo/'data/run_report_latest.json')
    results = {r['business']:r for r in report['results']}
    sites = read(repo/'data/roasters.json')
    if d['kosu'] != report['summary']['runId']:
        raise ValueError('İşletme raporu ve günlük kapanış kimliği farklı.')
    firms = {}
    for site in sites:
        i = site['id']
        source = results.get(site['name'], {})
        url = (source.get('collectionUrl') or (site.get('lastSuccessfulCollection') or {}).get('collectionUrl')
               or site.get('website') or '')
        host = urlsplit(url).netloc.lower().removeprefix('www.')
        tracked = str(i) in d['saticilar']
        pending = i in d['teyitsiz']
        name = d['saticilar'].get(str(i), site['name'])
        firms[i] = dict(n=name, host=host, site=VENDORS.get(host,'Shopier' if host=='shopier.com' else host),
                        follow=tracked, via=host in VENDORS, compare=tracked and not pending and i!=75,
                        partial=bool(source.get('partial') and not source.get('error') and tracked),
                        failed=bool(source.get('error')))
    assert len(firms)==len(sites)==d['kayitli']
    assert set(map(int,d['saticilar'])) <= set(firms)
    return firms


def message(m, firm, d, twins):
    failed = firm.pop('failed')
    if not firm['follow']:
        return 'Günlük izleme kapsamı dışında.'
    if m in d['teyitsiz']:
        return 'İşletme için ürün kaynağı teyit edilemedi.'
    if m==75:
        return 'Just Coffee ile izlenen Morning Club adının ilişkisi teyit edilemedi. Sıralamaya dahil edilmedi.'
    if not firm['s'][0]['n']:
        last = date.fromisoformat(d['son'])
        day = f'{last.day} {MONTHS[last.month-1]}'
        reason = 'satıcıya erişilemedi.' if failed else 'fiyatı ve gramajı doğrulanan ürün yok.'
        suffix = 'ta ta ta da ta da da ta de de da ta'.split()[last.month-1]
        return f'{day}’{suffix} {reason}'
    notes = []
    if firm['via']:
        notes.append(f"{firm['site']} üzerinden izleniyor.")
    if firm['partial']:
        notes.append('Tarama kısmi. Görülen ürünler mağazanın tamamını kapsamayabilir.')
    if twins:
        notes.append(f'İkinci dildeki {twins} kayıt tek sayıldı.')
    return ' '.join(notes)


def ratio(a,b):
    return 100*a/(a+b) if a is not None and a+b else None


def counts(states):
    t = Counter(states)
    n = t['1']+t['0']+t['?']
    return [t['1'],t['0'],t['?'],n] if n else [None]*4


def window(states, n, days):
    left = n-days
    start = left+1 if left else 0
    total = Counter(''.join(z[start:] for z in states))
    before = counts(z[left] for z in states)
    after = counts(z[-1] for z in states)
    observed = sum(any(z[i]!='-' for z in states) for i in range(start,n+1))
    events = [None]*7
    if before[3] and after[3]:
        transitions = Counter((z[left],z[-1]) for z in states)
        added = sum(transitions['-',k] for k in '10?')
        first = sum(z[left]=='-' and z[-1]!='-' and not z[:left].strip('-') for z in states)
        missing = sum(transitions[k,'-'] for k in '10?')
        changed = sum(transitions[k,'?'] + transitions['?',k] for k in '10')
        inside = sum(z[left]==z[-1]=='-' and bool(z[left:].strip('-')) for z in states)
        events = [first,added-first,missing,transitions['1','0'],transitions['0','1'],changed,inside]
    return [before[0],before[3],observed,total['1'],total['0'],total['?'],ratio(total['1'],total['0']),*events]


def history(store, repo, d):
    excluded = {tuple(row[:4]) for row in read(repo/'scripts/index/excluded.json')}
    omitted = {(m,p) for m,p,*_ in read(SECTOR/'ayrim.json')}
    tracked = set(map(int,d['saticilar'])) - set(d['teyitsiz'])
    days = d['tarihler']
    timeseries = defaultdict(dict)
    week = {}
    for n,day in enumerate(days):
        block = json.loads(gzip.decompress((store/'gun'/(day+'.json.gz')).read_bytes()))
        rows = block['data']
        assert block['d']==day and len(rows)==block['counts']['ok']
        eligible = []
        for row in rows:
            v,p,m,g,c,price,_,st,name = row[:9]
            if m not in tracked or (m,p,name,None) in excluded or (m,p,name,v) in excluded:
                continue
            assert st in (0,1,None) and math.isfinite(price) and price>0 and g>0
            eligible.append(row)
        for k,size in [('genel', None), ('250',250)]:
            official = d['seriler'][k]['gunluk'][n]
            assert official['tarih']==day
            assert sum(r[7]==1 and (not size or r[3]==size) for r in eligible)==official['stok'], (day,k)
        twins = dedup(eligible, day)
        stock = []
        for row in eligible:
            v,p,m,g,c,price,_,st,name = row[:9]
            if (m,p) in omitted or (m,p) in twins:
                continue
            if st==1:
                stock.append(row)
            for j in ((0,1) if g==250 else (0,)):
                periods = timeseries[m,j]
                if p not in periods:
                    periods[p] = [name,bytearray(b'-'*len(days))]
                record = periods[p]
                record[0] = name
                states = record[1]
                if st==1:
                    states[n] = ord('1')
                elif st is None and states[n]!=ord('1'):
                    states[n] = ord('?')
                elif states[n]==ord('-'):
                    states[n] = ord('0')
        if (date.fromisoformat(days[-1])-date.fromisoformat(day)).days<7:
            week[day]=stock
    # Tüm paketlerde ve 250 g görünümünde aynı ürün kodunun güncel adını kullan.
    for (m,j), values in timeseries.items():
        if j:
            for p, record in values.items():
                record[0] = timeseries[m,0][p][0]
    week = [week.get((date.fromisoformat(days[-1])-timedelta(days=i)).isoformat(),[]) for i in range(6,-1,-1)]
    return timeseries, week, Counter(m for m,p in twins)


def families(items):
    raw = defaultdict(set)
    names = {}
    for (m,p,g), item in items.items():
        names[m,p] = item['name']
        raw[m,p].add(g)
    keys = defaultdict(list)
    result = {(m,p):p for m,p in raw}
    for (m,p), sizes in raw.items():
        name = names[m,p]
        label = re.sub(r'\b\d+(?:[.,]\d+)?\s*(?:gr?|grm|gram|kg|kilo|kilogram)\b', ' ', fold(name))
        label = re.sub('[^a-z0-9]+',' ',label).strip()
        if not label or re.search(r'\b\d+\s*[x*×]\s*\d+',name,re.I):
            continue
        if re.search(r'\b(?:seti?|ikili|uclu|dortlu|tadim paketi|deneme paketi|tanisma paketi|hediye\w*|koli|setleri|tanitim paketi)\b',label):
            continue
        keys[m,label].append((p,sizes))
    for (m,_), group in keys.items():
        sizes = [g for p,gs in group for g in gs]
        if len(set(sizes))==len(sizes):
            for p,gs in group:
                result[m,p] = min(r for r,_ in group)
    return result


def grams(g):
    if g%1000 == 0:
        return f'{g//1000:g} kg'
    return f'{g:g} g'.replace('.',',')


def tagged(items):
    labels = defaultdict(lambda: [set() for _ in range(4)])
    for (m,p,g), x in items.items():
        for j in ((0,1) if g==250 else (0,)):
            areas, kinds, sizes, groups = labels[m,j,p]
            sizes.add(g)
            if x['area']:
                areas.add(x['area'])
                groups.add(' · '.join([x['area'],grams(g),fmt(x['kind'])]))
            if x['kind'] and x['kind']!='Genel':
                kinds.add(fmt(x['kind']))
            if x['reason'] in KINDS:
                kinds.add(x['reason'])
            if x['raw']=='Harman':
                kinds.add('Harman')
    return labels


def inventory(m, j, series, labels, merged, periods, n):
    category_ids = {str(k):defaultdict(set) for k in range(4)}
    table = []
    seen = set()
    for p,(name,record) in series.items():
        states = record.decode('ascii')
        code = p
        tags = [[],[],[],[]]
        if states[-1]=='1':
            code = merged[m,p]
            seen.add(code)
            area, kind, sizes, groups = labels[m,j,p]
            tags = [sorted(area),sorted(kind),[grams(g) for g in sorted(sizes)],sorted(groups)]
            for k,values in enumerate(tags):
                for tag in values:
                    category_ids[str(k)][tag].add(code)
        table.append([p,name,states,code,tags])
    categories = {k:{tag:len(codes) for tag,codes in group.items()} for k,group in category_ids.items()}
    records = [r[2] for r in table]
    a,o,u,num = counts(t[-1] for t in records)
    changes = {str(t):window(records,n,t) for t in periods}
    return dict(n=num,v=len(seen) if num else None,a=a,o=o,u=u,r=ratio(a,o),
                cats=categories,w=changes,urows=table)


def sector(d, firms, j, t):
    k = ('genel','250')[j]
    period = d['seriler'][k]['donemler'][str(t)]
    summary = dict(lo=d['tarihler'][-t-1],pct=period['yuzde'],other=period['haric'],
                   extreme=period['inceleme'],up=period['artan'],down=period['dusen'],comp=period['satici'],gap=bool(period.get('eksik')))
    observed = [f['s'][j] for f in firms.values() if f['s'][j]['n']]
    panel = [(x,x['w'][str(t)]) for x in observed if x['w'][str(t)][1]]
    summary.update(covered=len(panel),old=sum(u[0] for x,u in panel),now=sum(x['a'] for x,u in panel),
                   more=sum(x['a']>u[0] for x,u in panel),less=sum(x['a']<u[0] for x,u in panel),
                   same=sum(x['a']==u[0] for x,u in panel))
    summary.update({field:sum(u[7+i] for x,u in panel) for i,field in enumerate(['inc','again','miss','out','ret'])})
    summary.update(day=len(observed),selling=sum(x['a']>0 for x in observed),
                   s=sum(x['a'] for x in observed), o=sum(x['o'] for x in observed),
                   u=sum(x['u'] for x in observed),v=sum(x['v'] for x in observed),
                   partial=sum(f['partial'] and bool(f['s'][j]['n']) for f in firms.values()))
    assert summary['covered']==summary['more']+summary['less']+summary['same']
    assert summary['comp']==summary['up']+summary['down']+period['sabit']
    return summary


def build(store, repo):
    if not __debug__:
        raise ValueError('İşletme denetimini Python optimizasyonu kapalıyken çalıştırın.')
    d = read(store/'durum.json')['D']
    days = d['tarihler']
    n = len(days)-1
    assert n>30 and days[-1]==d['son']
    assert days == sorted(set(days))
    periods = [7,15,30,n]
    firms = merchants(repo, d)
    acts = read(HERE/'activities.json')
    acts = {m:set(acts.get(str(m),[])) for m in firms}
    records, week, twins = history(store, repo, d)
    items, prices = compare(firms, week, acts)
    labels = tagged(items)
    merged = families(items)
    ids = sorted(firms,key=lambda m:display_key(firms[m]['n']))
    for m,f in firms.items():
        del f['host']
        f['s'] = [inventory(m,j,records[m,j],labels,merged,periods,n) for j in (0,1)]
        f['note'] = message(m,f,d,twins[m])
        assert all(m in firms[x]['peers'] for x in f['peers'])
        assert (f['s'][0]['a'] or 0)>=(f['s'][1]['a'] or 0)
    result = {str(t): [sector(d,firms,j,t) for j in (0,1)] for t in periods}
    assert len(merged)==result['7'][0]['s']
    assert len(set((m,g) for (m,p),g in merged.items()))==result['7'][0]['v']
    assert len(records)==2*len(firms)
    return dict(f={str(i):firms[i] for i in ids},ids=ids,days=days,sector=result,N=n,periods=periods,P=prices,missing=d.get('eksikGunler',[]))


if __name__=='__main__':
    folder = Path(sys.argv[1])
    data = build(folder, HERE.parents[2])
    (folder/'business.json').write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False),encoding='utf8')
    print('İşletme raporu', data['days'][-1], len(data['f']), 'işletme',len(data['P']['cells']), 'fiyat grubu')
