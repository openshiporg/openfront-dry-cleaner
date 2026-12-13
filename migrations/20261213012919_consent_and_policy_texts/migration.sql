-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "autoChargeConsentAt" TIMESTAMP(3),
ADD COLUMN     "autoChargeConsentBy" TEXT,
ADD COLUMN     "autoChargeConsentNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "autoChargeConsentSource" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN     "autoChargeConsentText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "autoChargeScope" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN     "smsConsentAt" TIMESTAMP(3),
ADD COLUMN     "smsConsentSource" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN     "smsConsentText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "smsOptOutAt" TIMESTAMP(3),
ALTER COLUMN "smsOptIn" SET DEFAULT false;

-- AlterTable
ALTER TABLE "StoreSettings" ADD COLUMN     "autoChargeConsentText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "disposalConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "disposalConfirmedBy" TEXT,
ADD COLUMN     "disposalNoticeMethod" TEXT NOT NULL DEFAULT 'text_and_email',
ADD COLUMN     "disposalRegionNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "disposalWaitingDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "policyTextState" JSONB DEFAULT '{}',
ADD COLUMN     "policyTextsUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "policyTextsUpdatedBy" TEXT,
ADD COLUMN     "privacyPolicyText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "privacyPolicyUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "smsConsentText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "termsUrl" TEXT NOT NULL DEFAULT '',
ALTER COLUMN "autoChargeOnReady" SET DEFAULT 'never',
ALTER COLUMN "unclaimedNoticeText" SET DEFAULT '';

-- CreateIndex
CREATE INDEX "Customer_autoChargeConsentBy_idx" ON "Customer"("autoChargeConsentBy");

-- CreateIndex
CREATE INDEX "StoreSettings_disposalConfirmedBy_idx" ON "StoreSettings"("disposalConfirmedBy");

-- CreateIndex
CREATE INDEX "StoreSettings_policyTextsUpdatedBy_idx" ON "StoreSettings"("policyTextsUpdatedBy");

-- AddForeignKey
ALTER TABLE "StoreSettings" ADD CONSTRAINT "StoreSettings_disposalConfirmedBy_fkey" FOREIGN KEY ("disposalConfirmedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreSettings" ADD CONSTRAINT "StoreSettings_policyTextsUpdatedBy_fkey" FOREIGN KEY ("policyTextsUpdatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_autoChargeConsentBy_fkey" FOREIGN KEY ("autoChargeConsentBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Consent is recorded, not assumed. No existing customer has a record of agreeing to texts (nothing stored when or where),
-- so every existing row starts as "no" and the customer or staff records a yes. Rows keep their email and marketing choices.
UPDATE "Customer" SET "smsOptIn" = false WHERE "smsConsentAt" IS NULL;
-- Automatic charges need a customer's own agreement, and the store default is off.
UPDATE "StoreSettings" SET "autoChargeOnReady" = 'never';
-- The old built-in sentence is not a policy a person wrote: clear it so the next seed can replace it. Rules for uncollected garments start unconfirmed.
UPDATE "StoreSettings" SET "unclaimedNoticeText" = '' WHERE "unclaimedNoticeText" = 'Items not collected within 90 days of the ready date may be disposed of as the law allows.';
