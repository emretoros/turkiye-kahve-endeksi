# Çekirdek Bul

Türkiye'de tüketiciye doğrudan kahve satan işletmelerin ürün, menşe, gramaj ve fiyat kayıtlarını keşfetmek için hazırlanmış statik web sitesi.

## Yerel kullanım

```sh
corepack enable
pnpm install
pnpm dev
```

Üretim derlemesi:

```sh
pnpm build
```

`pnpm build`, `data/` altındaki ürün, varyant ve gözlem kayıtlarından siteyi yeniden üretir. Fiyat ve stok kendi son doğrulama tarihlerini taşır. Günlük fiyat değişimi için aynı paketin iki ardışık İstanbul gününde doğrulanmış fiyatı gerekir.

## GitHub Pages

**Settings → Pages → Source** alanında **GitHub Actions** seçilir. Günlük toplama, işletme ve platform kapsamını geçmiş koşularla karşılaştırır. Siteye çıkacak güncel fiyatların sayısını da kontrol ettikten sonra onay kaydını ve veriyi birlikte `main` dalına yazar. Pages, derlenen veriyi bu kayıtla doğrular. Kontrol başarısız olursa son yayın korunur. Ayrıntılar ilgili Actions koşusunun `collection-audit` dosyalarındadır.

## Katalog ve fiyat karşılaştırması

Varsayılan görünüm, fiyatı ve stokta olduğu aynı İstanbul gününde doğrulanmış ürünleri gösterir. Günün taraması henüz yayımlanmadıysa **Göster → Tüm kayıtlar** seçeneğiyle önceki tarihlere bakılabilir. Paket fiyatı ve 100 g fiyatı için ayrı üst sınırlar vardır. 100 g tutarı satış bedelinden ve toplam net gramajdan doğrudan hesaplanır. Sıralamada eksik tutarlar her iki yönde de sonda kalır.

Fiyat geçmişindeki 30 ve 90 günlük dönemler son tarama gününden önceki takvim günleridir. Eski değişim kayıtları için yalnız kayıt bulunan günler ve bu günlerin en düşük tutarı gösterilir. Günlük arşiv oluştukça o arşivdeki aynı paket için doğrulanmış gün sayısı, en düşük fiyat ve medyan kullanılır. Stokta olmayan ürünlerin ilan fiyatları istatistikte yer alabilir. İndirim etiketi için bugünün ve önceki 30 günün her birinde fiyat ve stokta olma teyidi gerekir. Bugünkü fiyat, önceki 30 günün en düşük fiyatından az olmalıdır.

Öneri asistanı demleme yöntemini, menşeyi, paket bütçesini ve gramajı dikkate alır. Çelişkili etiketleri ve doğrulanmamış fiyat veya stok bilgisini eler. Aynı kahvenin tekrarlanan seçeneklerini ayırdıktan sonra en fazla beş öneri sunar.

## Günlük veri denetimi

`npm run audit:collection` önce kabul edilmiş yerel dosyaların özetlerini doğrular. Ardından İstanbul saatine göre iş akışındaki ana ve yedek saatleri, bugünkü kabul durumunu ve son 15 günün kayıtlarını gösterir. Bu komut web sitelerine bağlanmaz ve toplama başlatmaz. Günler son kabul tarihine göre sayılır. 24 saati geçen aralıklar, eksik günler ve aynı günün tekrarlı koşuları ayrı gösterilir. Başlangıç saatinden hangi olayın toplama başlattığı çıkarılamaz.

Son 14 gündeki işletme sonuçları da incelenir. Üç gün üst üste kaynağın rapordan çıkması, boş katalog, doğrulanmış fiyat alınamaması veya doğrulanmış fiyat sayısının en az yarı yarıya düşmesi işletme bazında uyarı üretir. Düşüş için önceki yedi günde en az üç pozitif gözlemin ortancası kullanılır. Eksik koşu tek tek işletmelere hata olarak yazılmaz. Bu uyarılar günlük kapsam raporundadır. Yayın için mevcut toplu kapsam eşikleri ayrıca uygulanır.

`price_observations.ndjson` fiyat ve stok değişim günlüğüdür. Kabul edilmiş kısmına dokunulursa yeni veri reddedilir. Varyantlardaki `dailyObservations` dizisi doğrulanan günlük değerleri tutar. Aynı değerler yalnızca kesintisiz günlerde tek aralığa alınır. Fiyat veya stok doğrulanmadığında ilgili alan boştur. Geçmişe dönük varsayım yapılmaz. İki sınır dahil günlük değerler `scripts/lib/daily-observations.mjs` içindeki `dailyObservations(variant, { from, through })` ile okunabilir. Önceki kabul tarihine kadar olan günlük kayıtlar her kabulde tekrar doğrulanır.
