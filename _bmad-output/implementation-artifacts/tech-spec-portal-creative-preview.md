# Tech-spec: portal-creative-preview (müşteri kreatif önizleme)

Branch: `story/portal-creative-preview` (main üstünde). Migration yok.

## API
- `GET /portal/campaigns/:id/creatives/:creativeId/file`; roller yalnız AGENCY/ADVERTISER (ADMIN 403).
- Yetki: `portalCampaignWhere` kapsamı (kurum reklamveren/ajans ya da CampaignPermission) + `CampaignCreative` bağı + kreatif `APPROVED`.
  Yabancı kampanya, bağsız kreatif, onaysız (VALIDATING/REJECTED/REVOKED...) kreatif, olmayan id -> aynı 404 NOT_FOUND;
  yabancı kampanya ayrıca `UNAUTHORIZED_PORTAL_ACCESS` güvenlik kaydı bırakır (mevcut portal kuralı).
- Depolama soyutlaması presign desteklemiyor (`@aws-sdk/s3-request-presigner` yok) -> API akıtır. `ObjectStorage.get(key, range?)`
  tek `bytes=a-b | a- | -n` aralığını destekler (S3: `Range` başlığı, local: `createReadStream` start/end); 206 + `Content-Range`.
  Çoklu/bozuk aralık (`\d{1,15}` dışı dahil) yok sayılır, tam gövde (200) döner. Karşılanamaz aralık (başlangıç dosya sonundan sonra, S3 `InvalidRange`)
  → 416 + `Content-Range: bytes */size`. `Accept-Ranges: bytes`. Yanıt `@Res()` (passthrough yok) + `stream.pipeline` ile yazılır:
  Nest'in durumu 200'e ezmesi engellenir (206 garanti), istemci bağlantıyı kesince kaynak stream yok edilir.
  Kullanıcı başına en fazla 4 eşzamanlı dosya akışı (süreç içi sayaç); aşımda 429 `RATE_LIMITED`.
  `previewUrl` yalnız APPROVED + `storageKey`'i olan kreatiflerde dolu, aksi halde null (anahtar yanıta girmez).
- Başlıklar: `Content-Type` (DB mime), `Content-Disposition: inline`, CSP `default-src 'none'; sandbox`, `nosniff`, `Cache-Control: private, no-store`.
- Depolama yoksa 503 STORAGE_UNAVAILABLE.
- Portal detayında `previewUrl = /api/v1/portal/campaigns/:id/creatives/:creativeId/file`; storage anahtarı, bucket, sha256 yanıtta yok.

## Web
Kreatif satırında `video/*` için `<video controls preload="none" playsInline>`, `image/*` için `<img loading="lazy">` (çerezle yetkili, aynı origin `/api/v1`).

## Test
`apps/api/test/portal-campaigns.unit-spec.ts`: onaylı+bağlı akış (range iletilir), yabancı kurum 404 + güvenlik kaydı + depolamaya dokunmaz,
bağsız kreatif 404, onaysız 404, yanıtta storage anahtarı/bucket/sha256 yok + yasak anahtar taraması, `parseRangeHeader` (15 hane sınırı), ADMIN 403 (guard), storage null → 503, local `get(range)` dalları (kapalı/açık/sonek/416), S3 InvalidRange → 416, HTTP 206/416 başlıkları (supertest), istemci kesince stream destroy, eşzamanlılık sınırı 429, previewUrl null.

## Varsayımlar / açık
- Presign yerine akıtma (S3 çıkış trafiği API üzerinden). İleride presigner eklenirse 302 + ≤5 dk URL'ye geçilebilir.
- Önizleme ek özellik ("reporting") durumundan bağımsız.

### Code Review Findings — Tur 1 (2026-11-26) → ✅ Onaylandı (düzeltmeler CR-2) (DS, doğrulama CR-2 bekliyor)
- [patch/med] 206 durumu passthrough ile ezilebilir → doğrula; gerekirse @Res() + stream.pipeline.
- [patch/med] İstemci iptalinde stream destroy (res.on('close')); kullanıcı başına eşzamanlılık/oran sınırı.
- [patch/med] previewUrl yalnız APPROVED + storageKey olan kreatiflerde.
- [patch/low] Karşılanamayan aralık → 416 + Content-Range bytes */size; parseRangeHeader \d{1,15}.
- [patch/low] Testler: ADMIN 403, storage null → 503, local get(range) dalları.
- DS notu: 5 bulgunun tümü giderildi (206 @Res()+pipeline, close→destroy + kullanıcı başına 4 akış sınırı, previewUrl storageKey şartı, 416, ek testler).
