# Plan — Developer Handoff v1.0 + 26 Kasım toplantısı

Kaynak: `Protarget_pDOOH_Developer_Handoff_Reordered.docx` (25 Kas 2026), `docs/toplanti/2026-11-26-transkript.txt`.
Hedef: tek gemi ekranında uçtan uca akış; müşteri salt-okunur izler; multiplier müşteriye asla görünmez.

## Faz A — dış bağımlılığı yok (hemen)
| Story | Kapsam | Kabul |
|---|---|---|
| `impression-plan` | Kampanyada hedef imp ÷ multiplier = gerekli playout; planlanan imp = playout × multiplier; kalan/fazla; delivery %. Multiplier 0/boş olamaz, **max 5**. Kampanya özetinde (admin) göster. | Birim testleri; multiplier >5 veya ≤0 reddedilir; özet doğru sayıları gösterir |
| `portal-campaigns` | `/portal` altında müşterinin kendi kampanyaları + kampanya detayı + rapor (tarih, ekranlar, CPM, planlanan/gerçekleşen imp, delivery %, kreatif). Bütçe/multiplier/kapasite/diğer müşteri **yok**. | API yanıtında yasak alan yok (test); başka org kampanyası 404 |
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

## Karar — çarpan düzeltmesi (26 Kas 2026 akşam, kullanıcı)
Faz A'daki "playout × çarpan = gösterim" ve "çarpan ≤ 5" kuralı **geçersiz**. Yeni kurallar:
- Çarpan oynatma sayısıyla çarpılmaz; izleyici katsayısıdır. Üst sınır 5 değil (80, 89, 102 gibi değerler girilebilir).
- Kampanya oluştururken çarpan elle girilir; ekrandaki (envanter) çarpan yalnız önerilen değer olarak gelir, hesapta kampanyadaki kullanılır.
- Gösterim taahhüdü kampanyada elle girilir; çarpan bu taahhüdü planlamada referanstır. Gerçekleşen gösterim sistemde hesaplanmaz, dışarıdan girilir.
- Oynatma sayısı ayrı metrik olarak izlenmeye devam eder.
- Müşteri çarpanı hiç görmez; yalnız planlanan gösterim, gerçekleşen gösterim, gerçekleşme oranı.
Etkilenen: impression-plan, impression-real-vs-adjusted, portal-campaigns (canlıda), inventory-manual-multipliers, story/ticket-seat-impression. Yeni story gerekli (öneri: `multiplier-commitment-rework`).
