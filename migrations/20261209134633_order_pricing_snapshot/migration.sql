-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "pricingSnapshot" JSONB DEFAULT '{}';

-- AlterTable
ALTER TABLE "OrderAdjustment" ADD COLUMN     "baseAmount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "OrderLine" ADD COLUMN     "expressSurchargeBps" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "minimumWeightGrams" INTEGER NOT NULL DEFAULT 0;
