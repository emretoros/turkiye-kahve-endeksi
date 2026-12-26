"""İşletme, iki ürün kimliği ve günün paketleriyle sınırlandırılmış dil eşleştirmesi."""

from collections import Counter, defaultdict
from decimal import Decimal

# Fuga Coffee ürünlerinin 250 g ve varsa 1 kg dil karşılıkları.
# Monteblanco'nun 19 Aralık'tan itibaren ikinci İngilizce kimliği de vardır.
MAP = {
    9722: (9624, "monteblanco gesha", "monteblanco gesha"),
    10200: (9624, "monteblanco gesha", "monteblanco gesha"),
    9723: (9625, "el rancho", "el rancho"),
    9725: (5448, "mogiana", "mogiana"),
    9728: (5451, "cundinamarca", "cundinamarca"),
    9729: (5452, "uraga", "uraga"),
    9730: (5454, "karumandi", "karumandi"),
    9731: (5453, "turkish coffee", "türk kahvesi"),
    # Aynı İngilizce ürünün başlığında 26 Aralık 2026'da Chania, Hanya oldu.
    9732: (
        9494,
        ("Buy Indonesia Chania — Freshly Roasted Specialty Coffee",
         "Buy Indonesia Hanya — Freshly Roasted Specialty Coffee"),
        ("Endonezya Hanya Satın Al — Taze Kavrulmuş Çekirdek Kahve",),
    ),
    9733: (9594, "el jardin", "el jardin"),
    9734: (9626, "la valentina", "la valentina"),
    9738: (5465, "busasa", "busasa"),
    9739: (5468, "muhondo", "muhondo"),
}


def matches_title(title, expected):
    """Birden çok yazımı olan üründe yalnız doğrulanmış tam başlıkları kabul et."""
    if isinstance(expected, tuple):
        return title in expected
    return expected in title.casefold()


def dedup(rows, day):
    """Özgün kayıtları değiştirmeden aynı gün görülen Türkçe karşılığı koru."""
    by_id = defaultdict(list)
    for row in rows:
        if row[2] == 74:
            by_id[row[1]].append(row)

    def signature(group):
        return Counter((r[3], r[4], Decimal(str(r[5])), r[7]) for r in group)

    omitted = {}
    for code, group in by_id.items():
        if code not in MAP:
            if any(r[8].casefold().startswith("buy ") for r in group):
                raise ValueError(f"Yeni İngilizce Fuga kaydının eşini denetleyin. {day}, {code}")
            continue
        other, key1, key2 = MAP[code]
        if other not in by_id:
            continue
        source = by_id[other]
        if not all(matches_title(r[8], key1) for r in group) or not all(
            matches_title(r[8], key2) for r in source
        ):
            raise ValueError(f"Dil eşinin adı değişti. {day}, {code}, {other}")
        if signature(group) != signature(source):
            raise ValueError(f"Dil eşinin paket, fiyat veya stok bilgisi farklı. {day}, {code}, {other}")
        omitted[(74, code)] = other
    return omitted
