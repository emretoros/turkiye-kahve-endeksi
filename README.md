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

## Günlük fiyat endeksi

Her Pages derlemesi, katalogla aynı kabul kaydından `/endeks/` ve `/endeks/yontem/` sayfalarını, dokuz CSV tablosunu ve doğrulama kaydını üretir. Ek bir fiyat toplama, zamanlama veya veri commit’i gerekmez. Aynı kapanışın yeniden yayımlanması endekse gün eklemez.

- Node 22 ve tam Git geçmişi gerekir. Sığ klon kullanılıyorsa önce `git fetch --unshallow` çalıştırın. `npm test`, `npm run build` ve ardından `node scripts/collection-publication.mjs verify dist/data` ile kontrol edin.
- 19 Ağustos–17 Aralık 2026 arşivi `scripts/index/archive` içinde korunur. İlk 121 günün günlük oranlarını, satıcı eşleşmelerini ve duyarlılık hesaplarını taşıyan `links.ndjson` dosyası, 4.5 arşivindeki açılmış günlük girdiler ve adresler.json ile `node scripts/index/import-history.mjs <dizin>` komutundan üretilmiştir. Bu aktarım günlük yayının parçası değildir.
- Sonraki günler ana dalın kabul kaydını değiştiren sürümlerinden sırayla okunur. Kesintisiz serinin dönemi her gün uzar. Tarihsel baz 30 Kasım 2026 = 100 olarak korunur. 27 Aralık 2026 için gerçek ve kabul edilebilir günlük veri bulunmadığından bu tarih boş bırakıldı; 28 Aralık 2026 yeni, bağımsız 100 tabanlı serinin başlangıcıdır. İki seri arasındaki günlük ve dönemsel değişimler hesaplanmaz. Stok, ürün ve menşe bilgileri kabul edilen günün gerçek gözlemlerine dayanır. Kapsam, gramaj, paket adedi, fiyat ve stok doğrulaması ayrı kontrol edilir. Satıcı listesi değişirse yeni kapsamı yürürlük tarihiyle tanımlayın ve eski sayımları aynı yöntemle yeniden doğrulayın.
- Pages geçmiş günlerin doğrulanmış ara sonuçlarını önbelleğe alır. Anahtar iki veri sürümünü, hesap kodunu ve günün sırasını içerir. Son iki gün her zaman doğrudan kaynaktan kontrol edilir. Önbelleksiz tam hesap için `INDEX_CACHE` tanımlamadan derleyin.
- Önceden belgelenip onaylanan eksik takvim günleri scripts/index/missing-days.json içinde kayıtlıdır; sonraki kabul günü ayrı seri başlangıcıdır. Diğer eksik veya yinelenen günler, uyumsuz kimlik veya tutarsız toplam yayını durdurur. Son başarılı yayın korunur. Önce ilgili tarihin toplama ve onay kayıtlarını karşılaştırın. Git geçmişi eksikse tam geçmişle yeniden derleyin. Gerçek gün kaybında son fiyatı taşımayın. Doğrulanmış özgün gün varsa onu ayrı bir düzeltmeyle kaynağa bağlayın. Gözlem hiç yoksa serinin kesintisini ve yeni başlangıcı açıkça belirleyen bir yöntem kararı gerekir.
- `npm run index:check` derlenmiş iki sayfayı, kimlikleri, özetleri ve tabloları kontrol eder. Pages yayından sonra 13 dosyanın canlı içeriğini aynı derlemeyle karşılaştırır. Bu son kontrol başarısız olursa yayın yapılmış olabilir. Güncel ana dalı ve canlı yanıtları kontrol edin, gerekirse yalnızca kabul edilen sürümün Pages yayınını tekrarlayın.

## Sektör, işletme ve özel raporlar

- Raporların derlenmesi için tam Git geçmişi, Node 22 ve Python 3.11 veya üzeri gerekir. Python tarafı standart kütüphaneyi kullanır. Windows’ta `python`, diğer ortamlarda `python3` çalışır.
- Mevcut `npm run build` ve `npm run dev` komutları katalog ve endeks sonrasında raporları aynı kabul kaydından üretir. Yeni veri toplama isteği göndermez. Sektör raporu `/sektor/`, işletme paneli `/isletme/?no=18`, teklif kapsamı `/pilot/?no=18` adresindedir. İşletme numarasını kaldırarak tam listeyi açabilirsiniz.
- `scripts/reports/gecmis.json.gz` 19 Ağustos–17 Aralık 2026 dönemindeki 121 doğrulanmış günlük girdinin farklar halinde sıkıştırılmış kaydıdır. Kaynağı 4.5 arşivindeki `veri/girdiler.zip` dosyasıdır. Derleme arşivin SHA-256 değerini ve günleri denetler. Sonraki günler ana dalın kabul kaydını güncelleyen sürümlerinden gelir. Kaynak arşiv, günlük fiyat geçmişi ve kabul kayıtları değiştirilmez.
- `npm run reports:generate` endeksin hazırladığı girdileri okuyup `.reports/` içinde sektör, stok, fiyat hareketleri ve işletme karşılaştırmalarını hesaplar. `.reports/sector-veri/` günlük ve aylık sayımları içerir. `npm run reports:check` derlemeden sonra üç sayfanın tarihini, koşusunu, kapsamını, verisini ve mevcut giriş ekranını doğrular. Bu adımlar mevcut endeks ve yayın kontrollerine eklenir.
- Standart karşılaştırmalar ve tarayıcıda oluşturulan PDF mevcut site erişimine dahildir. Özel çalışma, müşterinin seçtiği rakipler ve ürünler için ayrıca teklif gerektirir. Uygun fiyat eşleşmesi yoksa yalnız kapsam hakkında bilgi istenebilir. Taslaklar kendiliğinden gönderilmez. İsteğe bağlı GitHub bildirimi herkese açıktır ve işletme adı içermez. Sitede ödeme, otomatik abonelik veya ücretli müşteri verisi bulunmaz.
