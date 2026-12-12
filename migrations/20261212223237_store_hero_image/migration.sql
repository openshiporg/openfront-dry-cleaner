-- AlterTable
ALTER TABLE "StoreSettings" ADD COLUMN     "heroDefaultFile" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "heroImage_extension" TEXT,
ADD COLUMN     "heroImage_filesize" INTEGER,
ADD COLUMN     "heroImage_height" INTEGER,
ADD COLUMN     "heroImage_id" TEXT,
ADD COLUMN     "heroImage_width" INTEGER;
