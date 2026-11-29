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
