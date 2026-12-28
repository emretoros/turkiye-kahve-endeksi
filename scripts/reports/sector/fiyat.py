import calendar
import collections
import csv
import datetime as dt
import gzip
import json
import math
import re

from kaynak import ROOT, dump, read


def pct(x):
    return math.expm1(x) * 100 if abs(x) > 1.0e-11 else 0


def close(x, y):
    assert math.isclose(x, y, rel_tol=1.0e-10, abs_tol=1.0e-9), (x, y)


def safe(x):
    if x is None:
        return ""
    if isinstance(x, float):
        return f"{x:.10f}".rstrip("0").rstrip(".").replace(".", ",")
    return "'" + x if isinstance(x, str) and re.match(r"^\s*[=+@-]", x) else x


def write(p, header, rows):
    with p.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(header)
        for row in rows:
            assert len(row) == len(header)
            w.writerow([safe(v) for v in row])


def periods(dates):
    assert dates == sorted(set(dates))
    for month in sorted(set(d[:7] for d in dates)):
        ids = [i for i, d in enumerate(dates) if d[:7] == month]
        first, last = ids[0], ids[-1]
        a, b = dates[first], dates[last]
        length = calendar.monthrange(int(b[:4]), int(b[5:7]))[1]
        base = max(0, first - 1)
        continuous = (dt.date.fromisoformat(dates[last])-dt.date.fromisoformat(dates[base])).days == last-base
        yield month, base, last, continuous and first > 0 and a[-2:] == "01" and int(b[-2:]) == length


def risk_shops(w, src, excluded):
    # Yalnızca olağandışı hareket bulunan günlerde günlük karşılaştırmayı yeniden kur.
    D = src["D"]
    dates = D["tarihler"]
    excluded = {tuple(t[:4]) for t in excluded}
    hist = read(w / "sabit.json")
    equal_sizes = collections.Counter()

    def load(day):
        data = json.loads(gzip.decompress((w / "gun" / (day + ".json.gz")).read_bytes()))["data"]
        return {
            v: row
            for row in data
            for v, p, m, g, c, x, _, st, name in [row[:9]]
            if st == 1
            and str(m) in D["saticilar"]
            and m not in D["teyitsiz"]
            and (m, p, name, None) not in excluded
            and (m, p, name, v) not in excluded
        }

    for i, L in enumerate(src["links"], 1):
        link = L["genel"]
        link["clean"] = link["shops"]
        if not link["counts"]["inceleme"]:
            continue
        prev, day = load(dates[i - 1]), load(dates[i])
        groups = collections.defaultdict(list)
        risk = 0
        for v, r in day.items():
            a = prev.get(v)
            reset = hist["reset"].get(str(v)) if i < len(hist["dates"]) else r[11]
            if not a or r[1:5] != a[1:5] or reset == dates[i]:
                continue
            large = max(a[5], r[5]) > 2 * min(a[5], r[5])
            risk += large
            # Aynı satıcı ve aynı ürün için önceki kapanışta aynı tutarda başka gramaj var mı?
            if large and r[2] == 177 and r[3] == 1000 and r[5] > a[5]:
                if any(q[1:3] == r[1:3] and q[3] == 250 and q[5] == a[5] for q in prev.values()):
                    equal_sizes[dates[i][:7]] += 1
            groups[str(r[2]), r[1], r[3]].append((math.log(r[5] / a[5]), large))
        assert len(groups) == link["counts"]["grup"] and risk == link["counts"]["inceleme"], dates[i]
        for drop in [False, True]:
            allrate = []
            by = collections.defaultdict(list)
            for (s, p, g), rates in groups.items():
                rr = [x for x, bad in rates if not drop or not bad]
                if rr:
                    avg = sum(rr) / len(rr)
                    allrate.append(avg)
                    by[s].append(avg)
            close(sum(allrate) / len(allrate), link["logs"]["risk" if drop else "ana"])
            shop = {s: sum(v) / len(v) for s, v in by.items()}
            if not drop:
                assert set(shop) == set(link["shops"])
                for s, v in shop.items():
                    close(v, link["shops"][s])
            else:
                link["clean"] = shop
    return equal_sizes


def build(w, src, out):
    D = src["D"]
    dates = D["tarihler"]
    links = src["links"]
    idx = D["saticilar"]
    snap = ROOT
    roster = {str(r["id"]): idx.get(str(r["id"]), r["name"]) for r in read(snap / "data/roasters.json")}
    assert len(roster) == D["kayitli"] and set(idx) <= set(roster)
    exc = read(snap / "scripts/index/excluded.json")
    matching = risk_shops(w, src, exc)
    ret = {}
    moves = []
    rates = []
    segments = []
    movement = []
    for k, a, b, complete in periods(dates):
        days = (dt.date.fromisoformat(dates[b])-dt.date.fromisoformat(dates[a])).days
        gap = days != b-a
        span = [] if gap else links[a:b]
        assert gap or len(span) == days
        ev = [] if gap else [r for r in src["events"] if a < r[0] <= b]
        flags = [r for r in ev if r[9]]
        counts = collections.Counter()
        for r in flags:
            counts[str(r[1])] += r[8]
        assert sum(counts.values()) == sum(z["genel"]["counts"]["inceleme"] for z in span)
        for i, m, p, g, c, name, x, y, num, flag in ev:
            movement.append(
                [
                    k,
                    dates[i],
                    m,
                    idx[str(m)],
                    p,
                    name,
                    g,
                    c,
                    x,
                    y,
                    (y / x - 1) * 100,
                    num,
                    "Evet" if flag else "Hayır",
                ]
            )

        def collect(code, field="shops"):
            t = collections.defaultdict(list)
            for z in span:
                for m, v in z[code][field].items():
                    t[m].append(v)
            return {m: (len(v), pct(sum(v))) for m, v in t.items()}

        def aggregate(code):
            daily = D["seriler"][code]["gunluk"]
            v = [l[code] for l in span]
            q = None if gap else pct(sum(t["logs"]["ana"] for t in v))
            if not gap: close(q, 100 * (daily[b]["endeks"] / daily[a]["endeks"] - 1))
            shops = collect(code)
            n = len(shops)
            up = sum(x > 0 for _, x in shops.values())
            down = sum(x < 0 for _, x in shops.values())
            total = sum(d == days for d, x in shops.values())
            res = dict(
                pct=q,
                clean=None if gap else pct(sum(t["logs"]["risk"] for t in v)),
                total=n,
                up=up,
                down=down,
                same=n - up - down,
                full=total,
                groups=sum(t["counts"]["grup"] for t in v),
                pairs=sum(t["counts"]["cift"] for t in v),
                flag=sum(t["counts"]["inceleme"] for t in v),
            )
            segments.append([k, dates[a], dates[b], days, code, *res.values()])
            return res

        series = {code: aggregate(code) for code in D["seriler"]}
        general = series["genel"]
        small = series["250"]
        full, mini, sc = collect("genel"), collect("250"), collect("genel", "clean")
        rows = []
        for m, name in roster.items():
            d, v = full.get(m, (0, None))
            e, u = mini.get(m, (0, None))
            h, s = sc.get(m, (0, None))
            outcome = (
                "İzleme dışında"
                if m not in idx
                else "Satıcı teyidi bekliyor"
                if int(m) in D["teyitsiz"]
                else "Eksik gün - karşılaştırma yok"
                if gap
                else "Eşleşmedi"
                if d == 0
                else "Arttı"
                if v > 0
                else "Düştü"
                if v < 0
                else "Net değişmedi"
            )
            row = dict(
                id=int(m),
                name=name,
                d=d,
                v=v,
                e=e,
                u=u,
                h=h,
                s=s,
                flag=counts[m],
                status=outcome,
                tracked=m in idx,
            )
            rows.append(row)
            rates.append(
                [k, dates[a], dates[b], days, int(m), name, outcome, d, v, e, u, counts[m], h, s]
            )
        assert len([r for r in rows if r["v"] is not None]) == general["total"]
        seriesDays = []
        for i in range(a, b + 1):
            gp, sm = (None, None) if gap else [
                (D["seriler"][z]["gunluk"][i]["endeks"] / D["seriler"][z]["gunluk"][a]["endeks"] - 1)
                * 100
                for z in ("genel", "250")
            ]
            seriesDays.append([dates[i], gp, sm])
            moves.append([k, dates[i], gp, sm])
        if not gap and b == len(dates) - 1 and str(days) in D["seriler"]["genel"]["donemler"]:
            for code in D["seriler"]:
                ref = D["seriler"][code]["donemler"][str(days)]
                close(series[code]["pct"], ref["yuzde"])
                close(series[code]["clean"], ref["haric"])
                mcs = collect(code)
                assert len(mcs) == ref["satici"]
                for m, d, v in ref["saticiVerisi"]:
                    assert mcs[str(m)][0] == d
                    close(mcs[str(m)][1], v)
        ret[k] = dict(
            key=k,
            olwen=matching[k],
            base=dates[a],
            start=max(dates[a], k + "-01"),
            end=dates[b],
            days=days,
            complete=complete,
            gap=gap,
            general=general,
            small=small,
            series=series,
            rows=rows,
            trend=seriesDays,
            flagProducts=len(set((r[1], r[2]) for r in flags)),
            flagSellers=len(counts),
        )
    write(
        out / "saticilar.csv",
        [
            "Ay",
            "Taban",
            "Son gün",
            "Gün",
            "Satıcı no",
            "Satıcı",
            "Durum",
            "Eşleşen gün",
            "Genel %",
            "250 g gün",
            "250 g %",
            "Olağandışı seçenek hareketi",
            "Uçlar hariç gün",
            "Uçlar hariç genel %",
        ],
        rates,
    )
    write(
        out / "aylik-endeks.csv",
        [
            "Ay",
            "Taban",
            "Son gün",
            "Gün",
            "Gramaj",
            "Değişim %",
            "Olağandışı hareketler hariç %",
            "Karşılaştırılan",
            "Arttı",
            "Düştü",
            "Net aynı",
            "Tüm günler",
            "Ürün gramaj çifti",
            "Seçenek çifti",
            "Olağandışı hareketler",
        ],
        segments,
    )
    write(out / "gunluk.csv", ["Ay", "Tarih", "Tabana göre genel %", "Tabana göre 250 g %"], moves)
    write(
        out / "fiyat-hareketleri.csv",
        [
            "Ay",
            "Tarih",
            "Satıcı no",
            "Satıcı",
            "Ürün no",
            "Ürün",
            "Gram",
            "Adet",
            "Önceki TL",
            "Sonraki TL",
            "Yüzde",
            "Seçenek",
            "Olağandışı",
        ],
        movement,
    )
    dump(out / "fiyat.json", ret)
    return ret
