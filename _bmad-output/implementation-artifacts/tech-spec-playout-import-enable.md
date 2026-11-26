
### Code Review Findings — Tur 1 (2026-11-26) → Düzeltilmesi Bekleniyor
- [patch/high] mapExport: varsayılan sütunlar açık (explicit) sayılıyor → Duration/Plays yoksa hata. Ham dto.mapping geçir; servis seviyesi test.
- [patch/high] campaignCode yalnız Campaign sütunu yoksa; ikisi birden → MAPPING_* hata. Test.
- [patch/high] UTC offset: UI'da varsayılan yok, zorunlu; önizlemede ilk çözümlenen UTC zamanı göster. Mümkünse IANA timezone desteği.
- [patch/med] fileSha256 eşlemeyi kapsamıyor → mapped CSV (veya normalized+kanonik mapping) hash'i.
- [patch/med] ISO_LIKE gevşek: saniyeden sonra yalnız (\.\d+)?; tarih round-trip kontrolü (31 Şubat reddi).
- [patch/med] Silinmiş ekranlar eşleşiyor: deletedAt:null her iki aramada.
- [patch/med] PlanDeliveryPanel: plan null iken playout kaynağında yüzde "—"; find(...)! ve playoutProgress koruması (try/catch, ?.); kalan 0 → nötr "Tamamlandı".
- [patch/low] columns:{x:null} varsayılanı kapatabilsin.
