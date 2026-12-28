"""Tüm işletmeler için stok, menşe, endeks ve aylık veri karşılaştırması."""

import collections
import csv
import gzip
import json
import math
import statistics
from decimal import ROUND_HALF_UP, Decimal

from dil import MAP
from fiyat import write
from kaynak import HERE, ROOT, dump, read


def rows(p):
    with p.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.reader(f, delimiter=";"))[1:]


def val(s):
    return Decimal(s.replace(",", ".")) if s else None


def med(a):
    return statistics.median(a) if a else None


def kr(v):
    return v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if v is not None else None


def close(a, b):
    return (a == b) or (
        a is not None and b is not None and math.isclose(float(a), float(b), rel_tol=1e-9, abs_tol=1e-8)
    )


def run(d, w, db, state):
    if not __debug__:
        raise ValueError("Doğrulamalar kapalı.")
    proof = read(d / "dogrulama.json")
    D = state["D"]
    dates = D["tarihler"]
    sellers = set(map(int, D["saticilar"]))
    full = {r["id"]: r["name"] for r in read(ROOT / "data/roasters.json")}
    assert len(full) == D["kayitli"] and set(full) >= sellers
    months = db["months"]
    total = rows(d / "urun-gunluk.csv")
    deny = {tuple(r[:4]) for r in read(ROOT / "scripts/index/excluded.json")}
    off = {tuple(r) for r in read(HERE / "ayrim.json")}
    omitted = rows(d / "dil-esleri.csv")
    assert len(omitted) == proof["dilUrunGun"]
    o = {(r[0], int(r[1]), int(r[5])): int(r[3]) for r in omitted}
    assert len(o) == len(omitted)
    b = collections.defaultdict(dict)
    org = collections.defaultdict(dict)
    m_250 = collections.defaultdict(list)
    for r in rows(d / "mense-secenekler.csv"):
        bid = (int(r[1]), int(r[3]), int(r[7]))
        assert bid not in org[r[0]]
        org[r[0]][bid] = val(r[9])
        m_250[r[0], bid[0], bid[1]].append(r)
    closings = set(proof["kapanislar"])
    assert len(total) == len(dates) and set(org) == closings
    matched = set()
    for i, r in enumerate(total):
        day = r[0]
        assert day == dates[i]
        raw = json.loads(gzip.decompress((w / "gun" / (day + ".json.gz")).read_bytes()))["data"]
        allitems = collections.defaultdict(list)
        for v, p, m, g, c, price, _, st, name, *_ in raw:
            if (
                m not in sellers
                or m in D["teyitsiz"]
                or (m, p, name, v) in deny
                or (m, p, name, None) in deny
                or (m, p, name) in off
            ):
                continue
            allitems[m, p].append((g, c, price, st, v))
        daily = collections.Counter()
        aliases = 0
        removed = 0
        vsum = 0
        supply = set()
        z = collections.defaultdict(collections.Counter)
        orig = {}
        for (m, p), lst in allitems.items():
            if m == 74 and p in MAP and (m, MAP[p][0]) in allitems:
                alt = MAP[p][0]
                assert o[day, m, p] == alt
                assert collections.Counter(x[:4] for x in lst) == collections.Counter(
                    x[:4] for x in allitems[m, alt]
                )
                matched.add((day, m, p))
                aliases += 1
                removed += sum(x[3] == 1 for x in lst)
                continue
            st = {x[3] for x in lst}
            q = 1 if 1 in st else None if None in st else 0
            daily[q] += 1
            z[m][q] += 1
            if q == 1:
                supply.add(m)
            for g, c, price, st, v in lst:
                vsum += 1
                if st == 1:
                    daily["variants"] += 1
                    if g == 250 and day in closings:
                        orig[m, p, v] = Decimal(str(price))
        assert list(map(int, r[1:])) == [
            len(z),
            sum(daily[k] for k in (0, 1, None)),
            daily[1],
            daily[0],
            daily[None],
            daily["variants"],
            len(supply),
            vsum,
            aliases,
            removed,
            D["seriler"]["genel"]["gunluk"][i]["stok"],
        ], day
        assert daily["variants"] + removed == int(r[-1])
        if day in closings:
            assert orig == org[day], day
        for m in full:
            b[day][m] = (sum(z[m].values()), z[m][1], z[m][0], z[m][None])
    assert matched == set(o)
    m250 = rows(d / "mense-urunler.csv")
    assert len(m250) == len(m_250)
    values = collections.defaultdict(list)
    for r in m250:
        key = (r[0], int(r[1]), int(r[3]))
        opts = m_250[key]
        assert len(opts) == int(r[7]) and all(r[5] == v[5] for v in opts)
        assert med([val(v[9]) for v in opts if v[10] == "Evet"]) == val(r[10])
        assert med([val(v[9]) for v in opts if v[11] == "Evet"]) == val(r[11])
        if key[1:] == (10, 10191) and r[4] == "Columbia (Filtre Kahve) 250 Gr":
            assert r[5] == "Kolombiya"
        for label in ("TOPLAM", r[5]):
            values[r[0], label].append((key[1], val(r[10]), val(r[11])))

    def verify(a, item):
        assert (
            len(a) == item.get("adet", item.get("toplam")) and len({t[0] for t in a}) == item["satici"]
        )
        fl = [t[1] for t in a if t[1] is not None]
        bl = [t[2] for t in a if t[2] is not None]
        assert len(bl) == item["cekirdekAdet"] and len(fl) == item.get("tek", len(fl))
        assert close(kr(med(fl)), item["fiyat"]) and close(kr(med(bl)), item["cekirdekFiyat"])

    for day, items in read(d / "mense.json").items():
        verify(values[day, "TOPLAM"], items)
        for item in items["ulkeler"] + items["diger"]:
            verify(values[day, item["ad"]], item)
    prices = rows(d / "saticilar.csv")
    price = {(r[0], int(r[4])): r for r in prices}
    inventory = rows(d / "urun-saticilar.csv")
    stock = {(r[0], int(r[3])): r for r in inventory}
    assert len(price) == len(prices) == len(full) * len(months)
    assert len(stock) == len(inventory) == len(sellers) * len(months)
    result = []
    for k, mo in months.items():
        start, end = mo["base"], mo["end"]
        a, z = dates.index(start), dates.index(end)
        span = [] if mo.get('gap') else state["links"][a:z]
        assert len(mo["rows"]) == len(full) and {x["id"] for x in mo["rows"]} == set(full)
        for code, ss in mo["series"].items():
            levels = D["seriler"][code]["gunluk"]
            assert close(ss["pct"], None if mo.get('gap') else 100 * (levels[z]["endeks"] / levels[a]["endeks"] - 1))
        for row in mo["rows"]:
            m = row["id"]
            rc = price[k, m]
            for code, obs, amt, idx in [("genel", "d", "v", 7), ("250", "e", "u", 9)]:
                series = [r[code]["shops"][str(m)] for r in span if str(m) in r[code]["shops"]]
                assert len(series) == row[obs] == int(rc[idx])
                rate = 100 * math.expm1(math.fsum(series)) if series else None
                assert close(rate, row[amt]) and close(rate, val(rc[idx + 1]))
            if m in sellers:
                s = stock[k, m]
                assert tuple(map(int, s[7:15:2])) == b[start][m]
                assert tuple(map(int, s[8:15:2])) == b[end][m]
            else:
                assert (k, m) not in stock and b[end][m] == (0, 0, 0, 0)
            result.append(
                [
                    k,
                    end,
                    m,
                    row["name"],
                    rc[6],
                    row["d"],
                    row["v"],
                    row["e"],
                    row["u"],
                    *(b[end][m] if m in sellers and b[end][m][0] else [None] * 4),
                    "Uyumlu",
                ]
            )
    write(
        d / "tam-sayim.csv",
        [
            "Ay",
            "Kapanış",
            "No",
            "İşletme",
            "Fiyat durumu",
            "Gözlem",
            "Fiyat %",
            "250 g gözlem",
            "250 g fiyat %",
            "Katalog",
            "Stokta",
            "Tükendi",
            "Belirsiz",
            "Sonuç",
        ],
        result,
    )
    fields = dict(
        kayitli=len(full),
        izlenen=len(sellers),
        gun=len(dates),
        isletmeGun=len(full) * len(dates),
        isletmeAy=len(result),
        izlenenStokAy=len(stock),
        aylikSeri=sum(len(v["series"]) for v in months.values()),
        menseSecenek=sum(len(q) for q in org.values()),
        menseUrun=len(m250),
        urunAy=len(rows(d / "urun-hareketleri.csv")),
        dilUrunGun=len(o),
        durum="Tüm kontroller geçti",
    )
    print(fields)
    dump(d / "tam-sayim.json", fields)
