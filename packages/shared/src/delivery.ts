/**
 * Ek özellik "oynatma kaydı" (PoP içe aktarma). Kaynaklar ayrı etiketli kalır ve
 * raporda toplanmaz: doğrulanmış CMS kaydı ≠ operatör beyanı ≠ doğrudan beyan edilen gösterim.
 */
export const DELIVERY_SOURCES = ['CMS_VERIFIED', 'OPERATOR_DECLARED', 'DECLARED_IMPRESSION'] as const;
export type DeliverySource = typeof DELIVERY_SOURCES[number];
export const DELIVERY_CSV_COLUMNS = [
  'campaign_code', 'screen_code', 'played_at', 'count', 'impressions', 'creative_code', 'duration_seconds', 'external_id',
] as const;
/** CSV üst sınırı (UTF-8 bayt). API ve web vekili gövde limitleri JSON kaçışları için bunun üstünde kalır (bkz. DELIVERY_BODY_LIMIT_BYTES). */
export const DELIVERY_MAX_CSV_BYTES = 5_000_000;
export const DELIVERY_MAX_ROWS = 50_000;
/** İçe aktarma isteğinin JSON gövde limiti: CSV + kaçış payı (satır sonu, tırnak) + diğer alanlar. */
export const DELIVERY_BODY_LIMIT_BYTES = 6_500_000;

export interface DeliveryRowErrorView { line: number; code: string; column?: string }
export interface DeliveryPreview {
  source: DeliverySource; rowCount: number; accepted: number;
  /** Aynı dosyada tekrarlanan ya da daha önce içe aktarılmış (iptal edilmemiş) satırlar; yazılmaz. */
  duplicates: number;
  /** En fazla 100 hata listelenir; toplam sayı ayrıca. */
  errors: DeliveryRowErrorView[]; errorCount: number;
  /** Kabul edilecek satırların toplamı. Playout DECLARED_IMPRESSION'da null; impression yalnız orada dolu. */
  playouts: number | null; impressions: string | null;
  /** Yalnız eşleme profiliyle: dosyada geçen, hiçbir ekrana eşlenemeyen başvurular (en çok 50, tekil). */
  unmatchedScreens?: string[];
  /** Yalnız eşleme profiliyle: ilk çözümlenen satırın UTC zamanı (ISO); saat dilimi ayarının doğrulanması için. */
  firstPlayedAtUtc?: string;
}
export interface DeliveryBatchView {
  id: string; source: DeliverySource; filename: string; note: string | null;
  rowCount: number; acceptedCount: number; duplicateCount: number;
  createdBy: { id: string; name: string }; createdAt: string;
}
export interface DeliveryRecordView {
  id: string; batchId: string; source: DeliverySource;
  campaign: { id: string; code: string }; screen: { id: string; code: string }; creative: { id: string; code: string } | null;
  playedAt: string; count: number | null; impressions: string | null; durationSeconds: string | null; externalId: string | null;
  voidedAt: string | null; voidReason: string | null;
}

/**
 * CMS dışa aktarımı (ör. iiSignage²) için ayarlanabilir sütun eşleme profili. Gerçek biçim doğrulanmadı;
 * profil varsayımdır ve dosyaya göre `columns` ile geçersiz kılınır. Başlık eşleşmesi büyük/küçük harf duyarsız.
 */
export const PLAYOUT_TIMESTAMP_FORMATS = ['ISO', 'EPOCH_SECONDS'] as const;
export type PlayoutTimestampFormat = typeof PLAYOUT_TIMESTAMP_FORMATS[number];
export const PLAYOUT_DURATION_UNITS = ['SECONDS', 'MILLISECONDS'] as const;
export type PlayoutDurationUnit = typeof PLAYOUT_DURATION_UNITS[number];
export const PLAYOUT_SCREEN_MATCH = ['EITHER', 'CODE', 'CMS_REFERENCE'] as const;
export type PlayoutScreenMatch = typeof PLAYOUT_SCREEN_MATCH[number];
export interface PlayoutMappingColumns {
  /** Ekran başvurusu: Protarget ekran kodu ya da CMS'in ekran/envanter kimliği. Zorunlu. */
  screen: string;
  /** Başlangıç zamanı. Zorunlu. */
  startTime: string;
  /** Kampanya kodu sütunu; yoksa `campaignCode` verilmelidir. */
  campaign?: string;
  /** Kreatif kodu sütunu (kampanyadaki kreatif kodlarıyla eşleşmelidir); verilmezse kreatif yok sayılır. */
  creative?: string;
  /** Süre sütunu. */
  duration?: string;
  /** Oynatma sayısı sütunu; yoksa her satır 1 oynatma. */
  count?: string;
  /** Aynı saniyedeki ayrı oynatmaları ayırmak için dışa aktarımın satır kimliği. */
  externalId?: string;
}
export interface PlayoutMappingProfile {
  columns: PlayoutMappingColumns;
  /** Tüm satırlara uygulanacak kampanya kodu (dışa aktarımda kampanya sütunu yoksa). */
  campaignCode?: string;
  screenMatch: PlayoutScreenMatch;
  /** ScreenExternalMapping.connector değeri. */
  connector: string;
  timestampFormat: PlayoutTimestampFormat;
  /** Saat dilimi bilgisi olmayan zamanlar için sabit UTC farkı: "Z", "+03:00". `timeZone` verilirse o geçerlidir. */
  utcOffset: string;
  /** Saat dilimi bilgisi olmayan zamanlar için IANA dilimi (ör. "Europe/Istanbul"); yaz saatini de uygular. `utcOffset`'e üstündür. */
  timeZone?: string;
  durationUnit: PlayoutDurationUnit;
}
/** Varsayılan iiSignage²-tarzı profil. SÜTUN ADLARI VARSAYIMDIR; gerçek dışa aktarım doğrulanana kadar `columns` ile uyarlayın. */
export const IISIGNAGE_PLAYOUT_PROFILE: PlayoutMappingProfile = {
  columns: { screen: 'Screen ID', startTime: 'Start Time', campaign: 'Campaign', duration: 'Duration', count: 'Plays' },
  screenMatch: 'EITHER', connector: 'iisignage', timestampFormat: 'ISO', utcOffset: 'Z', durationUnit: 'SECONDS',
};
