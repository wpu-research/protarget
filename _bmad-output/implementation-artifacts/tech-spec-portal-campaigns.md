# Tech-spec: portal-campaigns (müşteri salt okunur kampanya portalı)

Branch: `story/portal-campaigns` (üstünde `story/impression-plan`). Migration yok.

## API
- `GET /portal/campaigns` (sayfalı) ve `GET /portal/campaigns/:id`; roller yalnız AGENCY/ADVERTISER (ADMIN 403).
- Atama modeli: mevcut `portalCampaignWhere` yeniden kullanıldı. Kampanya, kullanıcının kurumu reklamveren ya da ajans ise
  VEYA `CampaignPermission` (orgId/userId) satırı varsa görünür; DRAFT/READY_FOR_REVIEW ve silinmişler hiç görünmez.
  Predicate her sorgunun parçasıdır (sonradan filtre yok). Başka kurum/olmayan id -> 404 NOT_FOUND; yabancı kampanya
  denemesi `UNAUTHORIZED_PORTAL_ACCESS` güvenlik kaydı bırakır.
- Alanlar: ad/kod, reklamveren, ajans, tarihler, durum (operatör durumları LIVE/PAUSED'a indirgenir; `*_WITH_EXTERNAL_ERROR`,
  PAUSING, RESUMING görünmez), ekranlar (kod, ad, venue/şehir/konum etiketi, aktif/pasif), kreatifler (yalnız APPROVED: ad, süre, biçim, çözünürlük),
  CPM, hedef gösterim, gerçekleşen (çarpanlı), teslimat %, kalan/fazla (= gerçekleşen − hedef), `report`.
- Kreatif önizleme: müşteriye açık güvenli bir akış yok (`/creatives/:id/file` yalnız ADMIN); `previewUrl` her zaman `null`. Faz 2: imzalı, süreli URL.
- Gerçekleşen/teslimat/`report` "reporting" ek özelliği AÇIKSA dolar; kapalıysa `report: null`, gerçekleşen null (hata değil).
  Başlık değeri: veri olan ilk kaynak (CMS_VERIFIED > OPERATOR_DECLARED > DECLARED_IMPRESSION); kaynaklar toplanmaz.
- CPM: CPM modelinde birim fiyat; aksi halde sözleşme/bütçe ÷ hedef × 1000 (`cpmOf`, shared). Tutarın kendisi dönmez.
  Bütçe/sözleşme/birim fiyat yalnız hesap için okunur, sunum fonksiyonu döndürmez.

## Sızıntı kapatma (reporting)
Eski portal raporu `playouts` + `estimatedImpressions` birlikte döndürüyordu: oran = çarpan. Artık
`GET /portal/reports/campaigns/:id/delivery` `toPortalReport` (beyaz liste) döndürür: kaynak başına yalnız
`impressions` (beyan ya da çarpanlı), `partial` bayrağı (ham `uncoveredPlayouts` yok), hedef oynatma yok.
`deliveryPct`/`pacing` portalda çarpanlı gösterim ÷ hedef gösterimden yeniden hesaplanır. Liste durumu da sadeleştirilir.
Admin yanıtı (`/reports/campaigns/:id/delivery`) değişmedi.

## Web
`/portal/campaigns` (liste), `/portal/campaigns/:id` (detay + rapor bölümü, 404 yabancıda), `/portal/reports` PortalReportView kullanır
(CSV yok). Nav'da campaigns/reports `future` kalktı. i18n `portalc.*` TR/EN. Düzenle/duraklat/devam yok.

## Test
`apps/api/test/portal-campaigns.unit-spec.ts`: yasak anahtar derin taraması (detay, liste, rapor), Prisma select taraması,
değer sızıntısı (tutar/oynatma), çapraz kurum 404 + güvenlik kaydı, ek özellik kapalıyken `report: null`.
(@nestjs/common ESM olduğu için Node 20'de suite içinde stub'lanır.)

## Açık sorular
- CPM, `Organization.spendVisible` bayrağına bağlanmalı mı? (Şimdi her zaman gösterilir; CPM × hedef = tutar türetilebilir.)
- Liste ekranında gerçekleşen/teslimat % yok (N+1 maliyeti); ileride özet tablo.
