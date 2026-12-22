"""Aylık sektör raporunu kabul edilen günlük kapanışlardan üretir. Ağ erişimi yoktur."""

import re
import sys
from pathlib import Path

import fiyat
import mense
import tam_kontrol
import urun
from kaynak import HERE, ROOT, dump, read


def assemble(w):
    out = w / "sector-veri"
    out.mkdir(exist_ok=True)
    state = read(w / "durum.json")
    D = state["D"]
    days = D["tarihler"]
    assert D["son"] == days[-1] and len(state["links"]) == len(days) - 1
    assert re.fullmatch("[a-f0-9]{40}", D["surum"])
    assert set(D["teyitsiz"]) == urun.PENDING
    dates = [days[0]] + [days[b] for _, a, b, _ in fiyat.periods(days)]
    sellers = D["saticilar"]
    excluded = read(ROOT / "scripts/index/excluded.json")
    extras = read(HERE / "ayrim.json")
    # Fiyat değişimi yayımlanmış seriyi izler. Stok ve menşe için
    # ikinci dil kayıtları ve kahve dışı ürünler ayrı tutulur.
    omitted = excluded + [[m, p, name, None] for m, p, name in extras]
    expected = {day["tarih"]: day["stok"] for day in D["seriler"]["genel"]["gunluk"]}
    assert list(expected) == days
    prices = fiyat.build(w, state, out)
    products = urun.run(w / "gun", out, sellers, omitted, expected)
    origins = mense.run(w / "gun", dates, out, sellers, omitted)

    aliases = tam_kontrol.rows(out / "dil-esleri.csv")
    for d in dates:
        daily = D["seriler"]["250"]["gunluk"][days.index(d)]
        c = origins[d]
        assert (daily["stok"], daily["magaza"]) == (c["secenek"] + c["dilSecenek"], c["satici"])
        assert sum(r["adet"] for r in c["ulkeler"] + c["diger"]) == c["toplam"]
        c["tumDilUrun"] = sum(r[0] == d for r in aliases)
        c["tumDilStok"] = sum(r[0] == d and r[7] == "Stokta" for r in aliases)
    dump(out / "mense.json", origins)

    assert set(products) == set(prices)
    for k, p in prices.items():
        u = products[k]
        assert (u["base"], u["end"]) == (p["base"], p["end"])
        p.update(stock=u, origin=origins[p["end"]], originFirst=origins[p["base"]], items=[])
        assert sum(t["d"] > 0 for t in p["rows"]) == p["general"]["total"]
        assert p["general"]["total"] == sum(p["general"][q] for q in ["up", "down", "same"])
        u["newNameSeller"] = 0

    off = {tuple(item) for item in extras}
    for r in tam_kontrol.rows(out / "urun-hareketleri.csv"):
        p = prices[r[0]]
        assert (int(r[3]), int(r[5]), r[6]) not in off
        p["stock"]["newNameSeller"] += int(r[15]) * int(r[24])
        p["items"].append(
            [r[4], r[6], r[7], r[8], r[11], r[12], int(r[24]), int(r[25]), int(r[17]), r[20]]
        )

    for p in prices.values():
        assert len(p["items"]) == p["stock"]["distinct"]
        assert sum(r[6] for r in p["items"]) == p["stock"]["newName"]
        assert sum(r[7] for r in p["items"]) == p["stock"]["missingName"]
    obj = dict(
        months=prices,
        source="https://github.com/emretoros/turkiye-kahve-endeksi/tree/" + D["surum"],
        offCount=len(extras),
        tracked=len(sellers),
        registered=D["kayitli"],
        last=D["son"],
        run=D["kosu"],
    )
    dump(
        out / "dogrulama.json",
        dict(kapanislar=dates, dilUrunGun=len(aliases), last=D["son"], run=D["kosu"]),
    )
    tam_kontrol.run(out, w, obj, state)
    dump(w / "sector.json", obj)
    return obj


if __name__ == "__main__":
    if not __debug__:
        raise ValueError("Doğrulamalar etkin olmalı.")
    assemble(Path(sys.argv[1]).resolve(strict=True))
