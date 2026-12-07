-- Lista de colores de cada negocio, para elegirlos de un desplegable en vez de escribirlos.
CREATE TABLE "Color" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "businessId" TEXT NOT NULL,

    CONSTRAINT "Color_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Color_businessId_name_key" ON "Color"("businessId", "name");

ALTER TABLE "Color" ADD CONSTRAINT "Color_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- "Único" era lo que se completaba cuando la prenda no tenía color: pasa a ser "sin color" (vacío).
UPDATE "Variant" SET "color" = '' WHERE lower(trim("color")) IN ('único', 'unico');
UPDATE "ProductImage" SET "color" = NULL WHERE lower(trim("color")) IN ('único', 'unico');

-- La lista arranca con los colores que ya se usan. Si un color está escrito de varias formas ("NEGRO" y
-- "Negro"), queda la más usada.
INSERT INTO "Color" ("id", "name", "businessId")
SELECT gen_random_uuid()::text, name, "businessId"
FROM (
    SELECT DISTINCT ON (p."businessId", lower(trim(v."color")))
        p."businessId", trim(v."color") AS name
    FROM "Variant" v
    JOIN "Product" p ON p."id" = v."productId"
    WHERE trim(v."color") <> ''
    GROUP BY p."businessId", lower(trim(v."color")), trim(v."color")
    ORDER BY p."businessId", lower(trim(v."color")), count(*) DESC, trim(v."color")
) colors;
