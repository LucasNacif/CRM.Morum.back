-- Subcategorías: cada categoría puede tener una categoría padre (dos niveles como máximo, lo controla la api).
-- Los productos no cambian: siguen apuntando a su categoría actual.

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "parentId" TEXT;

-- El nombre deja de ser único en todo el negocio: "Básicas" puede estar en Remeras y en Musculosas.
DROP INDEX "Category_businessId_name_key";

-- NULLS NOT DISTINCT (a mano: Prisma no lo genera) para que tampoco se repitan dos categorías principales, cuyo
-- parentId es nulo, con el mismo nombre.
CREATE UNIQUE INDEX "Category_businessId_parentId_name_key" ON "Category"("businessId", "parentId", "name") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "Category_parentId_idx" ON "Category"("parentId");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;
