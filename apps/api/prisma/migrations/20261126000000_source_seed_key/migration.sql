ALTER TABLE "Source" ADD COLUMN "seedKey" TEXT;
CREATE UNIQUE INDEX "Source_seedKey_key" ON "Source"("seedKey");
