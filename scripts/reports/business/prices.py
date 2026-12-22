"""Satışta görülen aynı menşe, gramaj ve türdeki tek paketleri karşılaştır."""

from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from itertools import combinations
from statistics import median, geometric_mean
import math
import re
import unicodedata
import mense


def fold(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text.lower().replace('ı', 'i'))
                   if unicodedata.category(c) != 'Mn')


def word(text, pattern):
    return bool(re.search(r'\b(?:' + pattern + r')\b', text))


def tr_order(text):
    alphabet = ' 0123456789abcçdefgğhıijklmnoöpqrsştuüvwxyz'
    lower = str(text).replace('I', 'ı').replace('İ', 'i').lower()
    return tuple(alphabet.index(a) for a in re.sub(r'[^0-9a-zçğıöşü ]', '', lower).strip())


def classify(rows):
    group = mense.group(rows)
    m, p, g = rows[0][2], rows[0][1], rows[0][3]
    name = group['name']
    text = re.sub('[^a-z0-9]+', ' ', fold(name)).strip()
    label = group['label']
    area = label if label not in mense.ASIDE else ''
    if label == mense.UNKNOWN:
        for term, country in [('belize','Belize'), ('kosta rica','Kosta Rika'), ('colombiya','Kolombiya'),
                              ('madagaskar|madagascar','Madagaskar'), ('australia|avustralya','Avustralya')]:
            if word(text, term):
                area = country
        if m == 211:
            area = {
                (8454,'AMULIBA SIGRI – PNG Organic'): 'Papua Yeni Gine',
                (8455,'DOMINIC – Barahona'): 'Dominik Cumhuriyeti',
                (8469,'KONA PRIME Hawaii'): 'ABD (Hawaii)'
            }.get((p,name), area)
    reason = kind = support = ''
    if label == mense.SET:
        reason = 'Set veya çoklu paket'
    elif g > 1000:
        reason = '1 kg üzeri paket'
    elif word(text, 'kisisellestirilebilir|hediye|hediyesi|sample box|mixed fruit box|box set|tadim kutusu|deneme seti'):
        reason = 'Hediye veya tadım paketi'
    elif word(text, 'hazir|cozunebilir|granul|instant|kapsul|proteinli|cascara|protein|cold brew|soguk kahve|soguk demleme|yesil kahve|cig kahve|menengic|salep|kervansaray|surup'):
        reason = 'Farklı ürün veya hazırlama biçimi'
    elif label == mense.MANY:
        reason = 'Tek ülke belirlenemedi'
    elif word(text, 'aromali|flavou?red|vanilyali|findikli|sakizli|cikolatali|meyveli|kakuleli|gullu|sutlu|tarcinli|portakalli|karamelli|hindistan cevizli|menengicli'):
        reason = 'Aromalı veya katkılı kahve'
    else:
        esp = word(text,'espresso|expresso|ristretto')
        fil = word(text,'filtre|filter|filtrelik')
        if word(text,'dibek'):
            kind = 'Dibek'
        elif word(text,'turk|turkish coffee'):
            kind = 'Türk kahvesi'
        elif esp and fil:
            kind = 'Filtre ve espresso'
        elif esp:
            kind = 'Espresso'
        elif fil:
            kind = 'Filtre'
        else:
            kind = 'Genel'
        if word(text,'decaf|decaff|dekaf|decaffeinated|kafeinsiz|deca|decaffeinato'):
            kind = 'Kafeinsiz '+kind.lower()
        if not area:
            if label == mense.BLEND:
                support = kind+' harman' if kind!='Genel' else 'Harman'
            elif kind != 'Genel':
                support = kind
            else:
                reason = 'Ülke veya tür belirsiz'
    if reason:
        area = kind = support = ''
    return dict(name=name, raw=label, area=area, kind=kind, support=support, reason=reason,
                ids={r[0] for r in rows if r[0] not in group['excluded']})


def fmt(t):
    return {'Genel':'Tür belirtilmemiş', 'Kafeinsiz genel':'Kafeinsiz'}.get(t,t)


def kurus(x):
    return int((Decimal(str(x))*100).quantize(Decimal('1'), rounding=ROUND_HALF_UP))


def precision(x):
    return float(f'{x:.9f}') if x is not None else None


def key_sort(x):
    return tr_order(x[0]), x[1], tr_order(x[2])


def offers(week, firms):
    rows = defaultdict(list)
    for row in week[-1]:
        rows[row[2],row[1],row[3]].append(row)
    items = {key:classify(group) for key,group in rows.items()}
    masks = defaultdict(int)
    for bit, day in enumerate(week):
        for r in day:
            key = r[2], r[1], r[3]
            item = items.get(key)
            if item and r[4]==1 and r[8]==item['name'] and r[0] in item['ids'] and not mense.PACK.search(r[9]):
                masks[key] |= 1<<bit

    groups = {m:defaultdict(int) for m in firms}
    others = defaultdict(set)
    per_group = defaultdict(list)
    for (m,p,g), item in items.items():
        if item['reason'] or not firms[m]['compare']:
            continue
        assert masks[m,p,g] & 64
        if not item['area']:
            others[m].add((item['support'],g))
            continue
        key = item['area'],g,item['kind']
        groups[m][key] |= masks[m,p,g]
        prices = [Decimal(str(z[5])) for z in rows[m,p,g] if z[0] in item['ids']]
        assert prices and min(prices)>0
        per_group[m,key].append((p,item['name'],median(prices),kurus(max(prices))>2*kurus(min(prices))))

    cells, seen, flagged, cents = [], [], [], {}
    for m,key in sorted(per_group, key=lambda mk:(mk[0],key_sort(mk[1]))):
        products = sorted(per_group[m,key])
        amount = kurus(median(entry[2] for entry in products))
        assert amount>0
        cents[m,key] = amount
        if any(entry[3] for entry in products):
            flagged.append(len(cells))
        cells.append([m,key[0],key[1],fmt(key[2]),amount/100,[v[1] for v in products]])
        seen.append(groups[m][key])
    return items, groups, others, cells, seen, flagged, cents


def nearby(firms, groups, others, acts):
    # Satıcılar en az üç menşede ve iki ayrı günde eşleşmeli.
    matches = defaultdict(list)
    countries = {m:{k[0] for k in groups[m]} for m in firms}
    for i,j in combinations(sorted(firms),2):
        if firms[i]['via'] or firms[j]['via'] or firms[i]['host']==firms[j]['host']:
            continue
        common = groups[i].keys() & groups[j].keys()
        multi = {k[0] for k in common if (groups[i][k] & groups[j][k]).bit_count()>=2}
        total = len(countries[i] | countries[j])
        if len(multi)<3 or len(multi)*2<total:
            continue
        both = {k[0] for k in common}
        sort_key = (-len(multi)/total, -len(multi), -len(both), -len(common),
                    -len(acts[i] & acts[j]), -len(others[i] & others[j]), i,j)
        matches[i].append((sort_key,j))
        matches[j].append((sort_key,i))
    for i in firms:
        firms[i]['peers'] = [j for _,j in sorted(matches[i])]


def compare(firms, week, acts):
    items, groups, others, cells, seen, flagged, cents = offers(week, firms)
    nearby(firms, groups, others, acts)
    direct = sorted(i for i in firms if groups[i] and not firms[i]['via'])
    assert len(direct)==len({firms[i]['host'] for i in direct})
    rows = [[],[]]
    stats = []
    for m in sorted(firms):
        keys_by_scope = defaultdict(set)
        comparisons = defaultdict(list)
        for j in direct:
            if m==j or firms[m]['host']==firms[j]['host']:
                continue
            keys = sorted(groups[m].keys() & groups[j].keys(),key=key_sort)
            if not keys:
                continue
            for near in (0,1):
                if near and j not in firms[m]['peers']:
                    continue
                for small in (0,1):
                    selected = [k for k in keys if (not small or k[1]==250)
                                and (not near or (groups[m][k]&groups[j][k]).bit_count()>=2)]
                    if not selected:
                        continue
                    by_country = defaultdict(list)
                    for k in selected:
                        by_country[k[0]].append(cents[m,k]/cents[j,k])
                    assert not near or small or len(by_country)>=3
                    ratio = geometric_mean(geometric_mean(v) for v in by_country.values())
                    pct = 0 if abs(ratio-1)<1e-11 else (ratio-1)*100
                    assert math.isfinite(pct)
                    rows[near].append([m,j,small,precision(pct),len(selected),len(by_country)])
                    keys_by_scope[near,small].update(selected)
                    comparisons[near,small].append(pct)
        for small in (0,1):
            for near in (0,1):
                keys = keys_by_scope[near,small]
                values = comparisons[near,small]
                mid = precision(median(values)) if values else None
                stats.append([m,small,near,mid,len(keys),len({k[0] for k in keys}),len(values)])
                if near and not small:
                    assert len(values)==len(firms[m]['peers'])
    assert len(stats)==4*len(firms)
    return items, dict(cells=cells,days=seen,warning=flagged,pairs=rows[0],nearpairs=rows[1],stats=stats)
