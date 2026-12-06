# Plan — Developer Handoff v1.0 + 26 Kasım toplantısı

Kaynak: `Protarget_pDOOH_Developer_Handoff_Reordered.docx` (25 Kas 2026), `docs/toplanti/2026-11-26-transkript.txt`.
Hedef: tek gemi ekranında uçtan uca akış; müşteri salt-okunur izler; multiplier müşteriye asla görünmez.

## Faz A — dış bağımlılığı yok (hemen)
> **Tarihsel tablo.** Aşağıdaki "playout × çarpan", "max 5" ve portalda CPM satırları 2026-12-06 müşteri kararıyla değişti; güncel kural için bkz. "Karar — çarpan düzeltmesi" bölümü. Tabloda yalnız bu üç nokta notlandı.

| Story | Kapsam | Kabul |
|---|---|---|
| `impression-plan` | Kampanyada hedef imp ÷ multiplier = gerekli playout; planlanan imp = playout × multiplier; kalan/fazla; delivery %. Multiplier 0/boş olamaz, ~~max 5~~ (üst sınır kaldırıldı). Kampanya özetinde (admin) göster. | Birim testleri; multiplier ≤0 reddedilir; özet doğru sayıları gösterir |
| `portal-campaigns` | `/portal` altında müşterinin kendi kampanyaları + kampanya detayı + rapor (tarih, ekranlar, ~~CPM~~, planlanan/gerçekleşen imp, delivery %, kreatif). Bütçe/multiplier/kapasite/diğer müşteri **yok**. | API yanıtında yasak alan yok (test); başka org kampanyası 404 |
| `impression-real-vs-adjusted` | Admin kampanya detayında "Gerçek" ve "Çarpanlı" impression ayrı sekmeler. Müşteri yalnız çarpanlıyı görür. | Admin iki değeri görür; portal tek değer |

## Faz B — orta öncelik
| `screen-hover-preview` | Ekran listesinde hover → o an oynayan kreatif önizlemesi (kampanya takviminden). |
| `playout-import-enable` | Mevcut proofOfPlay/delivery-import ek modülünü kampanya hesabına bağla (iiSignage² export). |

## Faz C — bloklu / faz 2
- `ticket-seat-impression`: bilet/koltuk verisi kaynağı belli değil.
- iiSignage² API bağlantısı: yetkili hesap gerekiyor.
- Müşteriye canlı ekran görüntüsü: kamera altyapısı gerekiyor.
- SSP / açık pazar / self-servis ödeme: faz 2.

## Açık sorular
iiSignage² erişimi · bilet/koltuk verisi kaynağı · TheADX ücreti · Berk'in panel videosu.

## Bakım
Review'da bekleyen `phase-0-foundation`, `inventory-manual-multipliers`, `fleet-3d`; yaml dışı branch'ler (`campaign-hardening`, `fleet-adalar`, `inventory-screens-cards`); README güncelliği.

## Karar — çarpan düzeltmesi (26 Kas 2026 akşam, kullanıcı; ikinci mesajla güncellendi)
Faz A'daki "playout × çarpan" hesabı ve "çarpan ≤ 5" kuralı **geçersiz**. Yeni model:
- Hedef gösterim = kampanya oluştururken elle girilir (müşteriye taahhüt).
- Çarpan = kampanya bazında elle girilir (80, 89, 102…), üst sınır yok, kampanya boyunca değiştirilebilir. Ekran (envanter) çarpanı yalnız önerilen değer.
- Gerçekleşen ham hacim = CMS/ölçüm kaynağından gelen veri. **Hangi baz hacim olduğu henüz net değil** (karar bekliyor); çarpan tek başına gösterim üretmez.
- Gerçekleşen gösterim = ham hacim × kampanya çarpanı.
- Gerçekleşme oranı = gerçekleşen gösterim / hedef gösterim.
- Oynatma sayısı ayrı metrik olarak izlenir.
- Müşteri çarpanı ve ham hacmi görmez; yalnız hedef (planlanan) gösterim, gerçekleşen gösterim, gerçekleşme oranı.
- **Güncel kural (2026-12-06 müşteri kararıyla değişti):** baz hacim = oynatma (CMS_VERIFIED / OPERATOR_DECLARED); gerçekleşen gösterim = oynatma × kampanya çarpanı; `DECLARED_IMPRESSION` çarpılmaz. Çarpan kampanya bazında elle girilir, `> 0`, en çok 4 ondalık, üst sınır yok; ekran çarpanı yalnız öneri (ortalama ipucu). Hedef = bütçe / CPM × 1000, yukarı yuvarlanır (200000 / 1200 × 1000 = 166667); CPM modelinde boşsa otomatik doldurulur, elle girilen değer önceliklidir. Portal yalnız hedef gösterim, gerçekleşen gösterim ve teslimat % gösterir; çarpan, oynatma, ham hacim, CPM, fiyat ve para birimi gösterilmez.
Açık: çarpan kampanya ortasında değişirse geçmiş gün gösterimleri yeni çarpanla mı yeniden hesaplanır, yoksa değişiklik tarihinden itibaren mi?
Etkilenen: impression-plan, impression-real-vs-adjusted, portal-campaigns (canlıda), inventory-manual-multipliers, story/ticket-seat-impression. Yeni story: `multiplier-commitment-rework`.
