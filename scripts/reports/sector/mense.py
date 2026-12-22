"""Kapanış günündeki 250 g seçeneklerinin tamamını ürün düzeyinde raporlar.

Python standart kitaplığı. Günlük veriler önce ana dalın endeks kapsamından geçmelidir.
Menşe, katalog adındaki veya seçenekteki ülke beyanıdır. Bölge ve çeşitlerden türetilmez.
"""

from __future__ import annotations

import csv
import datetime
import gzip
import json
import re
import statistics
import unicodedata
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache
from pathlib import Path

from dil import dedup

ULKELER = {
    "Brezilya": "brazil|brezilya|brasil|brazilian",
    "Kolombiya": "colombia|kolombiya|colombian",
    "Etiyopya": "ethiopia|etiyopya|ethiopian|ethiophia",
    "Endonezya": "indonesia|endonezya|indonesian",
    "Guatemala": "guatemala|guetemala|guatemalan|guetamala",
    "Kosta Rika": "costa rica|kosta rika|costa rican|costarica|kostarika",
    "Kenya": "kenya|kenia|kenyan",
    "Honduras": "honduras|honduran",
    "Peru": "peru|peruvian",
    "Bolivya": "bolivya|bolivia",
    "Yemen": "yemen|yemeni",
    "El Salvador": "el salvador",
    "Meksika": "mexico|meksika|mexican",
    "Burundi": "burundi|burindi|brundi",
    "Ruanda": "rwanda|ruanda",
    "Nikaragua": "nicaragua|nikaragua",
    "Panama": "panama",
    "Uganda": "uganda",
    "Venezuela": "venezuela",
    "Ekvador": "ecuador|ekvador",
    "Tanzanya": "tanzanya|tanzania",
    "Küba": "kuba|cuba|cuban",
    "Jamaika": "jamaica|jamaika",
    "Papua Yeni Gine": "papua yeni gine|papua new guinea",
    "Kongo": "congo|kongo",
    "Hindistan": "india|hindistan|indian",
    "Vietnam": "vietnam|vietnamese",
    "Kamerun": "cameroon|kamerun",
    "Dominik Cumhuriyeti": "dominican republic|dominik cumhuriyeti",
    "Kamboçya": "cambodia|kambocya",
    "Çin": "cin|china",
    "Malavi": "malawi|malavi",
    "Myanmar": "myanmar",
    "Filipinler": "philippines|filipinler",
    "Haiti": "haiti",
    "Tayland": "thailand|tayland",
    "Zambiya": "zambia|zambiya",
    "Zimbabve": "zimbabwe|zimbabve",
    "Laos": "laos",
    "Doğu Timor": "dogu timor|east timor|timor leste",
}


@lru_cache(maxsize=75000)
def norm(text):
    text = unicodedata.normalize("NFKD", text.lower().replace("ı", "i"))
    return re.sub("[^a-z]+", " ", "".join(ch for ch in text if unicodedata.category(ch) != "Mn")).strip()


terimler = {w: country for country, terms in ULKELER.items() for w in terms.split("|")}
regex = re.compile(r"\b(?:" + "|".join(sorted(terimler, key=len, reverse=True)) + r")\b")
blend = re.compile(
    r"\b(?:harman(?:i|lar|lari|imiz|lanmis)?|blend(?:s|i|ed|ini)?|karisim(?:i)?|melange|miscela|mischung)\b"
)


@lru_cache(maxsize=75000)
def ulke(text):
    clean = norm(text)
    return frozenset(terimler[z] for z in regex.findall(clean))


SET = "Set veya çoklu paket"
MANY = "Birden çok ülke adı"
UNKNOWN = "Ülke belirtilmemiş"
BLEND = "Harman"
ASIDE = (UNKNOWN, BLEND, MANY, SET)
PACK = re.compile(
    r"\b(?:[2-9]|\d{2,})\s*[x*×]\s*\d+|\d+\s*(?:g|gr|gram)?\s*[x*×]\s*(?:[2-9]|\d\d+)\b|\b(?:[2-9]|\d{2,})\s*['’]?\s*(?:lu|lü|li|lı|adet|paket)\b|\bkoli\b|\bseti?\b|\b(?:ikili|üçlü|dörtlü|deneme paketi|tanışma paketi)\b",
    re.I,
)
BEAN = re.compile(
    r"\b(?:cekirdek|cekirdegi|butun cekirdek|ogutulmemis|whole beans?|wholebean|unground)\b"
)
GROUND = re.compile(r"\b(?:ogutulmus|ground|cekilmis|toz|ogutumu|granul|kapsul)\b")


def beans(name, label):
    t = norm(label)
    if GROUND.search(t):
        return False
    if BEAN.search(t):
        return True
    if not t or re.fullmatch(r"(?:gramaj |agirlik |weight |miktar )?(?:g|gr|gram|kg)?", t):
        return bool(BEAN.search(norm(name)) and not GROUND.search(norm(name)))
    return False


def price(values):
    if not values:
        return None
    return statistics.median(Decimal(str(x)) for x in values)


def two(x):
    return float(x.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)) if x is not None else None


def tr(x):
    return "" if x is None else str(x).replace(".", ",")


def report(items):
    b = [x["bean"] for x in items if x["bean"] is not None]
    a = [x["price"] for x in items if x["price"] is not None]
    return dict(
        adet=len(items),
        satici=len({x["m"] for x in items}),
        fiyat=two(price(a)),
        cekirdekAdet=len(b),
        cekirdekFiyat=two(price(b)),
    )


def aggregate(items, variant_count):
    groups = defaultdict(list)
    for x in items:
        groups[x["label"]].append(x)
    entries = [dict(ad=t, **report(g)) for t, g in groups.items()]
    countries = sorted([x for x in entries if x["ad"] not in ASIDE], key=lambda x: (-x["adet"], x["ad"]))
    rest = sorted([x for x in entries if x["ad"] in ASIDE], key=lambda x: ASIDE.index(x["ad"]))
    summary = report(items)
    summary["toplam"] = summary.pop("adet")
    summary.update(
        secenek=variant_count,
        tek=sum(x["price"] is not None for x in items),
        belirli=sum(u["adet"] for u in countries),
        ulkeler=countries,
        diger=rest,
        tekSatici=len({x["m"] for x in items if x["price"] is not None}),
        setSecenek=sum(x["pack_count"] for x in items),
        ulkeSayisi=len(countries),
    )
    assert summary["toplam"] == summary["belirli"] + sum(y["adet"] for y in rest)
    assert summary["tek"] + len(groups[SET]) == summary["toplam"]
    assert sum(x["count"] for x in items) == variant_count
    return summary


def group(s):
    name = s[0][8]
    assert {row[8] for row in s} == {name}
    good = []
    omitted = []
    for r in s:
        if r[4] != 1 or PACK.search(name) or PACK.search(r[9]):
            omitted.append(r)
        else:
            good.append(r)
    seen = ulke(name).union(*(ulke(r[9]) for r in good))
    # 5.4.c ile aynı doğrulanmış ürün sınıfı. Columbia kelimesini ilgisiz adlarda ülke sayma.
    if (s[0][2], s[0][1], name) == (10, 10191, "Columbia (Filtre Kahve) 250 Gr"):
        seen = seen | {"Kolombiya"}
    if not good:
        label = SET
    elif len(seen) > 1 or "coklu mense" in norm(name):
        label = MANY
    elif blend.search(norm(name)):
        label = BLEND
    elif len(seen) == 1:
        label = next(iter(seen))
    else:
        label = UNKNOWN
    bean = [r[5] for r in good if beans(name, r[9])]
    return dict(
        m=s[0][2],
        p=s[0][1],
        name=name,
        label=label,
        count=len(s),
        excluded={r[0] for r in omitted},
        pack_count=len(omitted),
        price=price([r[5] for r in good]),
        bean=price(bean),
        countries=" / ".join(sorted(seen)),
        distinct=len({r[5] for r in good}),
    )


def write_csv(path, headings, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, delimiter=";")
        writer.writerow(headings)
        for row in rows:
            assert len(row) == len(headings)
            writer.writerow(
                [
                    "'" + x
                    if isinstance(x, str) and x.startswith(("=", "+", "-", "@", "\t", "\r", "\n"))
                    else x
                    for x in row
                ]
            )


def run(gun, tarihler, cikti, saticilar, haric):
    """gun ve cikti Path, tarihler ISO günler, saticilar ve haric onaylı JSON nesneleri."""
    gun = Path(gun)
    dest = Path(cikti)
    dest.mkdir(parents=True, exist_ok=True)
    sellers = {int(k): v for k, v in saticilar.items()}
    deny = {(m, p, name, v) for m, p, name, v, *_ in haric}
    results = {}
    summary_rows = []
    item_rows = []
    variant_rows = []
    for date in sorted(set(tarihler)):
        assert datetime.date.fromisoformat(date).isoformat() == date
        with gzip.open(gun / (date + ".json.gz"), "rt", encoding="utf8") as f:
            snapshot = json.load(f)
        assert date == snapshot["d"]
        by_item = defaultdict(list)
        ids = set()
        for r in snapshot["data"]:
            v, p, m, g, c, x, _, st, name, label, *_ = r
            if g != 250 or st != 1 or m not in sellers or m in (2, 121):
                continue
            if (m, p, name, None) in deny or (m, p, name, v) in deny:
                continue
            assert v not in ids and x > 0 and c > 0
            ids.add(v)
            by_item[m, p].append(r)
        twins = dedup([r for group_rows in by_item.values() for r in group_rows], date)
        removed = sum(len(by_item.pop(k)) for k in twins)
        items = []
        for (m, p), rows in sorted(by_item.items()):
            k = group(rows)
            items.append(k)
            head = [date, m, sellers[m], p, k["name"], k["label"], k["countries"]]
            item_rows.append(
                [*head, k["count"], k["pack_count"], k["distinct"], tr(k["price"]), tr(k["bean"])]
            )
            for r in rows:
                keep = r[0] not in k["excluded"]
                variant_rows.append(
                    [
                        *head,
                        r[0],
                        r[9],
                        tr(r[5]),
                        "Evet" if keep else "Hayır",
                        "Evet" if keep and beans(k["name"], r[9]) else "",
                    ]
                )
        d = aggregate(items, len(ids) - removed)
        d.update(endeksSecenek=len(ids), dilSecenek=removed, dilUrun=len(twins))
        results[date] = d
        for kind, group_list in [("Ülke", d["ulkeler"]), ("Diğer", d["diger"])]:
            for r in group_list:
                summary_rows.append(
                    [
                        date,
                        kind,
                        r["ad"],
                        r["adet"],
                        r["satici"],
                        tr(r["fiyat"]),
                        r["cekirdekAdet"],
                        tr(r["cekirdekFiyat"]),
                    ]
                )
    common = ["Tarih", "Satıcı kodu", "Satıcı", "Ürün kodu", "Ürün", "Grup", "Ülke ifadeleri"]
    write_csv(
        dest / "mense-urunler.csv",
        common
        + [
            "Seçenek",
            "Ayrılan çoklu seçenek",
            "Tek paket fiyat adedi",
            "Tek paket ortanca TL",
            "Çekirdek ortanca TL",
        ],
        item_rows,
    )
    write_csv(
        dest / "mense-secenekler.csv",
        common + ["Seçenek kodu", "Etiket", "Fiyat TL", "Tek paket hesabında", "Çekirdek ibaresi"],
        variant_rows,
    )
    write_csv(
        dest / "mense-ozet.csv",
        [
            "Tarih",
            "Sınıf",
            "Grup",
            "Ürün",
            "Satıcı",
            "Ortanca TL",
            "Çekirdek ürün",
            "Çekirdek ortanca TL",
        ],
        summary_rows,
    )
    (dest / "mense.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf8"
    )
    return results
