-- CreateEnum
CREATE TYPE "Role" AS ENUM ('SELLER', 'ADMIN', 'OWNER');

-- CreateTable
CREATE TABLE "Membership" (
    "role" "Role" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("userId","businessId")
);

-- CreateIndex
CREATE INDEX "Membership_businessId_idx" ON "Membership"("businessId");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hasta ahora todos los usuarios podían hacer todo en todos los negocios. Para no cambiarle nada
-- a nadie, cada usuario activo queda como dueño de cada negocio existente. Después se pueden
-- bajar los roles desde Ajustes.
INSERT INTO "Membership" ("userId", "businessId", "role")
SELECT u."id", b."id", 'OWNER'
FROM "User" u CROSS JOIN "Business" b
WHERE u."isActive";
