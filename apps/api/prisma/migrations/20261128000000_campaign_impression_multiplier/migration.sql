-- Kampanya bazında gösterim çarpanı (elle girilir, değiştirilebilir). Backfill YOK: mevcut kampanyalarda NULL kalır.
-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "impression_multiplier" DECIMAL(12,4);

-- Çarpan girildiyse pozitif olmalı (üst sınır bilinçli olarak yok).
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_impression_multiplier_positive"
  CHECK ("impression_multiplier" IS NULL OR "impression_multiplier" > 0);
