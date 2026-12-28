"""Aylık paket kahve kataloğu. Yalnızca verilen günlük kaynakları okur, ağa erişmez."""

import csv
import gzip
import json
import math
import unicodedata
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

from dil import dedup

PENDING = frozenset((2, 121))  # scripts/index/daily.mjs, satıcı teyidi tamamlanmayanlar
WINDOW = 7
STOCK = {1: "Stokta", 0: "Tükendi", None: "Stok belirsiz"}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def normalize(raw):
    # Yalnızca ek ad kontrolü. Fiyat ve ürün kimlikleri değiştirilmez.
    folded = unicodedata.normalize("NFKD", raw.casefold().replace("ı", "i"))
    return "".join(c for c in folded if c.isalnum())


def read_day(path, sellers, omitted):
    """Endeksin satıcı, fiyat, gramaj ve ürün koşullarını stoktan bağımsız uygular."""
    with gzip.open(path, "rt", encoding="utf-8-sig") as src:
        obj = json.load(src)
    day = obj["d"]
    check(path.name == day + ".json.gz", f"Gün uyuşmadı {path.name}")
    if "counts" in obj:
        check(len(obj["data"]) == obj["counts"]["ok"], f"Seçenek sayısı farklı {day}")
    # Anahtar (satıcı, ürün). Değer [ad, stok, uygun seçenek sayısı, stoklu seçenek sayısı].
    items = {}
    seen = set()
    eligible = []
    for row in obj["data"]:
        v, p, m, g, c, price, _, st, name = row[:9]
        if m not in sellers or m in PENDING:
            continue
        if (m, p, name, None) in omitted or (m, p, name, v) in omitted:
            continue
        check(v not in seen, f"Tekrarlı seçenek {v} — {day}")
        seen.add(v)
        check(
            st in STOCK and all(math.isfinite(x) and x > 0 for x in (v, p, m, g, c, price)),
            f"Geçersiz stok, kimlik, fiyat veya gramaj {v} — {day}",
        )
        eligible.append(row)
        record = items.setdefault((m, p), [name, 0, 0, 0])
        check(record[0] == name, f"Aynı ürünün farklı adları var {m}/{p} — {day}")
        record[2] += 1
        if st == 1:
            record[1] = 1
            record[3] += 1
        elif st is None and not record[3]:
            record[1] = None
    omitted_pairs = dedup(eligible, day)
    trace = []
    for (m, p), kept in sorted(omitted_pairs.items()):
        record = items.pop((m, p))
        source = items[m, kept]
        assert record[1:] == source[1:]
        trace.append(
            [day, m, sellers[m], kept, source[0], p, record[0], STOCK[record[1]], record[2], record[3]]
        )
    return day, items, trace


def summarize(items, keep=None):
    stores = set()
    state = Counter()
    variants = 0
    for (m, _), (_, st, _, count) in items.items():
        if keep is not None and m not in keep:
            continue
        stores.add(m)
        state[st] += 1
        variants += count
    return dict(
        products=sum(state.values()),
        stock=state[1],
        out=state[0],
        unknown=state[None],
        sellers=len(stores),
        variants=variants,
    )


def transition(old, now):
    m = {
        k: sum(old[i][1] == k[0] and now[i][1] == k[1] for i in old.keys() & now.keys())
        for k in [(1, 0), (0, 1), (1, 1)]
    }
    return dict(soldOut=m[1, 0], restocked=m[0, 1], kept=m[1, 1])


def by_seller(items):
    groups = defaultdict(dict)
    for key, record in items.items():
        groups[key[0]][key] = record
    return groups


def cell(items, key):
    return STOCK[items[key][1]] if key in items else "Görülmedi"


def product_name(raw):
    # Hücreye ürün adından bir hesap veya formül aktarılmasını önle.
    return "'" + raw if raw.lstrip().startswith(("=", "+", "-", "@")) else raw


def month(key, days, first, last, labels, initial_label, name_history, sellers, product_csv, seller_csv):
    base, start = days[0]
    end, stop = days[-1]
    initial = set(start)
    closing = set(stop)
    period = {i for _, items in days for i in items}
    stores_start, stores_end = by_seller(start), by_seller(stop)
    all_stores = {m for m, p in period}
    previous_stores = {m for (m, p), day in first.items() if day <= base}
    shared = stores_start.keys() & stores_end.keys()
    new = {i for i in period if first[i] > base}
    new_seller = {i for i in new if i[0] not in previous_stores}
    new_closing = new & closing
    returned = closing - initial - new
    gone = initial - closing
    lost_seller = {i for i in gone if i[0] not in stores_end}
    missing = set()
    if len(days) > WINDOW:
        # Kapanıştan geriye son 7 takvim gününün her birinde satıcıdan başka kahve görülmeli.
        window = days[-WINDOW:]
        visible = set.intersection(*({i[0] for i in obs} for _, obs in window)) if (date.fromisoformat(window[-1][0])-date.fromisoformat(window[0][0])).days == WINDOW-1 else set()
        missing = {i for i in gone if i[0] in visible and last[i] < window[0][0]}
    unconfirmed = gone - missing - lost_seller
    check(not (missing & lost_seller), "Bir kayıt iki kayıp grubuna girdi")
    check(
        len(stop)
        == len(start)
        + len(new_closing)
        + len(returned)
        - len(missing)
        - len(lost_seller)
        - len(unconfirmed),
        f"Aylık hareket dengesi bozuldu {key}",
    )
    common_start = summarize(start, shared)
    common_end = summarize(stop, shared)
    check(len(shared) == common_start["sellers"] == common_end["sellers"], "Ortak satıcı sayısı farklı")
    present = Counter(i for _, obs in days for i in obs)
    stocked = Counter(i for _, obs in days for i, row in obs.items() if row[1] == 1)

    # İlk kayıttaki adı, kapanışa kadar olan geçmişle karşılaştır. Sonraki aylara bakma.
    def name_key(i, names):
        return (i[0], normalize(names[i]))

    prior, simultaneous = {}, {}
    for i in new:
        occurrences = name_history[name_key(i, initial_label)]
        prior[i] = sorted(p for p, d in occurrences.items() if p != i[1] and d < first[i])
        simultaneous[i] = sorted(p for p, d in occurrences.items() if p != i[1] and d == first[i])
    live_names = defaultdict(set)
    for _, obs in days[-WINDOW:]:
        for i, record in obs.items():
            live_names[i[0], normalize(record[0])].add(i[1])
    replacements = {i: sorted(live_names[name_key(i, labels)] - {i[1]}) for i in missing}

    def distinct_names(indices, field, names):
        # İlk gün birden çok kimlik altında görülen aynı ad için tek örnek.
        unique = {}
        for i in sorted(indices, key=lambda i: (field[i], -i[0], -i[1]), reverse=True):
            if name_key(i, names)[1]:
                unique.setdefault(name_key(i, names), i)
        return unique

    new_names = distinct_names([i for i in new if not prior[i]], first, initial_label)
    missing_names = distinct_names([i for i in missing if not replacements[i]], last, labels)

    def sample(unique, field, names):
        return [
            dict(seller=sellers[m], name=names[m, p], id=p, date=field[m, p])
            for m, p in list(unique.values())[:5]
        ]

    def joined(mapping, i):
        return ", ".join(str(p) for p in mapping.get(i, ()))

    groups = [
        (new_closing, "İlk kez görüldü ve kapanışta var"),
        (new - closing, "İlk kez görüldü ve kapanışta yok"),
        (returned, "Daha önce görüldü ve geri döndü"),
        (missing, "Aynı satıcının son yedi gününde görünmedi"),
        (lost_seller, "Kapanışta satıcıdan uygun ürün yok"),
        (unconfirmed, "Görünmeyen ürün için yeterli teyit yok"),
        (initial & closing, "İki tarihte de var"),
        (period - initial - closing - new, "Eskiden biliniyordu ve yalnızca dönem içinde görüldü"),
    ]
    status = {i: label for ids, label in groups for i in ids}
    check(len(period) == sum(len(s) for s, _ in groups) == len(status), f"Kimlikler örtüşüyor {key}")
    for i in sorted(period):
        m, p = i
        product_csv.writerow(
            [
                key,
                base,
                end,
                m,
                product_name(sellers[m]),
                p,
                product_name(labels[i]),
                first[i],
                last[i],
                present[i],
                stocked[i],
                cell(start, i),
                cell(stop, i),
                status[i],
                int(i in new),
                int(i in new_seller),
                int(i in missing),
                int(i in lost_seller),
                int(i in unconfirmed),
                int(m in shared),
                product_name(initial_label[i]),
                joined(prior, i),
                joined(simultaneous, i),
                joined(replacements, i),
                int(new_names.get(name_key(i, initial_label)) == i),
                int(missing_names.get(name_key(i, labels)) == i),
            ]
        )
    counts = [
        Counter(i[0] for i in g)
        for g in (new, new_seller, new_closing, returned, missing, unconfirmed, lost_seller)
    ]
    counts.extend(
        [
            Counter(m for m, _ in new_names),
            Counter(m for m, _ in missing_names),
            Counter(i[0] for i in new if prior[i]),
            Counter(i[0] for i in missing if replacements[i]),
        ]
    )
    for m in sorted(sellers):
        a, b = summarize(stores_start[m]), summarize(stores_end[m])
        seller_csv.writerow(
            [
                key,
                base,
                end,
                m,
                product_name(sellers[m]),
                int(m in all_stores),
                int(m in shared),
                a["products"],
                b["products"],
                a["stock"],
                b["stock"],
                a["out"],
                b["out"],
                a["unknown"],
                b["unknown"],
                *(c[m] for c in counts),
            ]
        )
    return dict(
        base=base,
        end=end,
        opening=summarize(start),
        closing=summarize(stop),
        new=len(new),
        newSeller=len(new_seller),
        newAtClose=len(new_closing),
        returned=len(returned),
        missing=len(missing),
        unconfirmed=len(unconfirmed),
        lostSeller=len(lost_seller),
        distinct=len(period),
        stores=len(all_stores),
        common=dict(sellers=len(shared), opening=common_start, closing=common_end),
        **transition(start, stop),
        newName=len(new_names),
        missingName=len(missing_names),
        renamedNew=sum(bool(v) for v in prior.values()),
        renamedMissing=sum(bool(v) for v in replacements.values()),
        sameDayNew=sum(bool(v) for v in simultaneous.values()),
        topNew=sample(new_names, first, initial_label),
        topMissing=sample(missing_names, last, labels),
    )


def run(gun, out, sellers, excluded, expected=None):
    """Tüm ardışık günleri ve ayları tarar. Sonraki ayın tabanı bir önceki ayın sonudur."""
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    sellers = {int(k): v for k, v in sellers.items()}
    omitted = {tuple(x[:4]) for x in excluded}
    paths = sorted(Path(gun).glob("????-??-??.json.gz"))
    check(paths, "Günlük kayıt bulunamadı")
    if expected is not None:
        check({p.name[:10] for p in paths} == set(expected), "Yayımlanan günler ile girdiler uyuşmuyor")
    trace = []
    first, last, labels, rollup = {}, {}, {}, {}
    initial_label, name_history = {}, defaultdict(dict)
    previous = None
    days = []
    with (
        (out / "urun-hareketleri.csv").open("w", encoding="utf-8-sig", newline="") as fc,
        (out / "urun-gunluk.csv").open("w", encoding="utf-8-sig", newline="") as gd,
        (out / "urun-saticilar.csv").open("w", encoding="utf-8-sig", newline="") as sf,
    ):
        product_csv = csv.writer(fc, delimiter=";")
        daily_csv = csv.writer(gd, delimiter=";")
        seller_csv = csv.writer(sf, delimiter=";")
        product_csv.writerow(
            [
                "Ay",
                "Taban",
                "Kapanış",
                "Satıcı kimliği",
                "Satıcı",
                "Ürün kimliği",
                "Son görülen ad",
                "İlk görüldüğü gün",
                "Kapanışa kadar son görüldüğü gün",
                "Taban dahil gözlem günü",
                "Taban dahil stokta gün",
                "Taban durumu",
                "Kapanış durumu",
                "Hareket",
                "Yeni kimlik",
                "Yeni satıcıda yeni kimlik",
                "Son yedi günde görünmeyen",
                "Satıcı verisi yok",
                "Teyit yetersiz",
                "Ortak satıcı",
                "İlk gözlemdeki ad",
                "Aynı adla önceden görülen diğer kimlikler",
                "İlk gözlem gününde aynı adla beliren diğer kimlikler",
                "Son yedi günde aynı adla görülen diğer kimlikler",
                "Yeni adın tekil sayımına girdi",
                "Görünmeyen adın tekil sayımına girdi",
            ]
        )
        daily_csv.writerow(
            [
                "Tarih",
                "Fiyatı uygun satıcı",
                "Ürün kimliği",
                "Stokta",
                "Tükendi",
                "Stok belirsiz",
                "Stoklu seçenek",
                "Stoklu satıcı",
                "Uygun seçenek",
                "İkinci dilde ayrılan ürün",
                "İkinci dilde ayrılan stoklu seçenek",
                "Endeks stoklu seçenek",
            ]
        )
        seller_csv.writerow(
            [
                "Ay",
                "Taban",
                "Kapanış",
                "Satıcı kimliği",
                "Satıcı",
                "Dönemde veri var",
                "Ortak satıcı",
                "Taban ürün",
                "Kapanış ürün",
                "Taban stokta",
                "Kapanış stokta",
                "Taban tükendi",
                "Kapanış tükendi",
                "Taban stok belirsiz",
                "Kapanış stok belirsiz",
                "Yeni kimlik",
                "Yeni satıcıdaki yeni kimlik",
                "Kapanışta görülen yeni kimlik",
                "Geri dönen",
                "Son yedi günde görünmeyen",
                "Teyit yetersiz",
                "Kapanışta satıcıdan uygun ürün yok",
                "İlk görülen ayrı ad",
                "Son yedi günde görünmeyen ayrı ad",
                "Bilinen adla yeni kimlik",
                "Adı başka kimlikle süren görünmeyen kimlik",
            ]
        )
        for path in paths:
            day, items, aliases = read_day(path, sellers, omitted)
            trace.extend(aliases)
            dup_in_stock = sum(row[-1] for row in aliases)
            current = date.fromisoformat(day)
            if previous is not None:
                check(current > previous, f"Yinelenen gün {previous} → {current}")
                # Approved calendar gaps have already been verified by the index.
            if previous and current.month != previous.month:
                key = previous.isoformat()[:7]
                rollup[key] = month(
                    key,
                    days,
                    first,
                    last,
                    labels,
                    initial_label,
                    name_history,
                    sellers,
                    product_csv,
                    seller_csv,
                )
                days = days[-1:]
            for i, r in items.items():
                first.setdefault(i, day)
                last[i] = day
                labels[i] = r[0]
                initial_label.setdefault(i, r[0])
                name_history[i[0], normalize(r[0])].setdefault(i[1], day)
            days.append((day, items))
            s = summarize(items)
            if expected is not None:
                check(
                    s["variants"] + dup_in_stock == expected[day],
                    f"Yayımlanan stoklu seçenek sayısı farklı {day}",
                )
            daily_csv.writerow(
                [
                    day,
                    s["sellers"],
                    s["products"],
                    s["stock"],
                    s["out"],
                    s["unknown"],
                    s["variants"],
                    len({i[0] for i, r in items.items() if r[1] == 1}),
                    sum(r[2] for r in items.values()),
                    len(aliases),
                    dup_in_stock,
                    s["variants"] + dup_in_stock,
                ]
            )
            previous = current
        key = previous.isoformat()[:7]
        rollup[key] = month(
            key, days, first, last, labels, initial_label, name_history, sellers, product_csv, seller_csv
        )
    with (out / "dil-esleri.csv").open("w", encoding="utf-8-sig", newline="") as f:
        wr = csv.writer(f, delimiter=";")
        wr.writerow(
            [
                "Gün",
                "İşletme no",
                "İşletme",
                "Kalan kimlik",
                "Kalan ad",
                "Ayrılan kimlik",
                "Ayrılan ad",
                "Stok",
                "Seçenek sayısı",
                "Stoklu seçenek",
            ]
        )
        wr.writerows(trace)
    (out / "urun-aylik.json").write_text(
        json.dumps(rollup, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    (out / "urun-yontem.md").write_text(METHOD, encoding="utf-8")
    return rollup


METHOD = """# Ürün çeşitliliği ve stok

Satıcı ve ürün kimliği birlikte sayılır. Fuga Coffee’de önceden doğrulanan dil eşlerinin paket gramajı, adedi, fiyatı ve stoku o gün aynıysa Türkçe sayfa korunur. Yalnızca bir dilde görünen ürün silinmez. Günlük karşılıklar dil-esleri.csv dosyasındadır. Ürün ve menşe sayımları bu ayrımı kullanır. Yayımlanmış endeks ve arşivdeki fiyatlar korunur. Gramaj, öğütüm ve paket seçenekleri aynı ürün altında toplanır. Fiyatı ve gramajı doğrulanmış kahvelerde endeksin satıcı ve ürün kapsamı geçerlidir. Her ürün için en az bir stoklu seçenek varsa ürün stokta sayılır. Hiçbir seçeneğin stokta olmadığı açıkça belirtilmişse tükendi sayılır. Kalan ürünlerde stok belirsizdir. Veri olmayan bir gün, stok tükenmesi olarak yorumlanmaz.

Aylık karşılaştırmada önceki ayın son günü ile raporun son günü esas alınır. İlk ayda ölçümün başladığı gün tabandır. Buradaki ürün adedi, o gün fiyatı doğrulanmış ayrı ürün kimliklerini gösterir. İşletme panelindeki çeşit sıralaması ayrıca paket boylarını ve aynı ürünün adlarını birleştirir. Ortak satıcılar, iki tarihte de en az bir uygun ürünü görülen işletme veya markalardır. Aynı satıcının tüm ürünlerine her gün erişilemeyebilir.

- **Yeni kimlik** önceki günlerin hiçbirinde görülmemiş, taban gününden sonra ilk kez kaydedilmiş üründür. Yeni satıcıların kapsama girmesi veya kimlik değişmesi de bu sayıyı artırır. Bu nedenle yeni kimlik, yeni bir kahvenin piyasaya çıktığını tek başına göstermez.
- **Geri dönen** daha önce gözlenmiş, taban gününde görünmemiş ve kapanışta yeniden görülmüş üründür.
- **Son yedi günde görünmeyen** tabanda bulunup kapanış dahil son yedi takvim günü boyunca aynı satıcının başka kahveleri her gün görülürken hiç görünmeyen üründür. Bu durum satıştan kaldırıldığına dair kesin kanıt sağlamaz. Fiyatı görülen ancak stokta olmayan ürünler bu gruba girmez.
- Satıcının kapanışta hiçbir uygun ürünü yoksa eksikler ayrıca ayrılır. Kalan eksik kimliklerde yedi günlük teyit koşulu sağlanmamıştır.
- Stok geçişlerinde yalnızca aynı kimliği taşıyan ürünlerde açıkça stokta durumundan tükenmişe veya tersine değişim sayılır. Kapanıştaki stoklu ürün sayısı yeni veya geri dönen kimlikleri de içerir.

## Aynı kahve farklı bir kimlikle kaydedildi mi?

İlk görülen kimliklerin ilk adları aynı satıcının önceki günlerde kullandığı adlarla karşılaştırılır. Son yedi gündür görünmeyen kimliklerin son adları da o satıcının son yedi günlük ürün listelerinde aranır. Büyük ve küçük harfler, Türkçe karakter farklılıkları, boşluklar ve noktalama işaretleri karşılaştırmada göz ardı edilir. Harfler ve sayılar korunur. Benzer fakat farklı yazılan adlar birleşmeyebilir.

Ad karşılaştırmasında aynı satıcı ve aynı ad yalnızca bir kez sayılır. Aynı adın geçmişteki diğer kimlikleri ve aynı gün ilk kez görülen ek kimlikler ayrıca belirtilir. Aynı ad farklı ürünler için de kullanılabileceğinden bu kontrol kimlikleri değiştirmez. Örnekler ad kontrolünden geçenler arasından seçilir.

Aylık toplamın kontrolü için tabandaki sayıya kapanışta da görülen yeni kimlikler ve geri dönenler eklenir. Son yedi gündür görünmeyenler, satıcı verisi eksik olanlar ve teyidi yetersiz kalanlar düşülür. Sonuç kapanıştaki ürün sayısına eşittir.

Gözlem günleri taban gününü içerir. Aylık hareketler taban gününden sonraki gün başlar. Örnek ürünler en yakın gözlem tarihine göre seçilir. Toplamlar tüm kayıtları içerir. Ekteki 1 değeri ilgili koşulun sağlandığını, 0 değeri sağlanmadığını gösterir.
"""
