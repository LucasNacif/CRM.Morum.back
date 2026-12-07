-- Reestructura de los productos de Morum según el Excel que completó la dueña (07/12/2026):
--   * crea las categorías y subcategorías;
--   * mueve y renombra cada producto (por id);
--   * desactiva los que ya no se traen;
--   * unifica colores y talles escritos de distintas formas;
--   * borra las categorías viejas que quedan vacías.
--
-- No borra ventas, compras, stock, variantes, productos ni fotos. Los códigos de barras no se tocan: cada etiqueta
-- pegada sigue apuntando a la misma prenda. Al final compara totales y una huella de todos los códigos con los de
-- antes. Si algo difiere, falla y no se aplica nada.
--
-- Es un solo bloque, así que se aplica entero o no se aplica. Si la base no tiene el negocio Morum con estos
-- productos (base nueva, tests, desarrollo local), no hace nada. Volver a correrla no cambia nada.
DO $$
DECLARE
  biz text;
  cat text;
  missing int;
  before_totals text;
  after_totals text;
BEGIN
  SELECT id INTO biz FROM "Business" WHERE name = 'Morum';
  IF biz IS NULL THEN
    RAISE NOTICE 'Sin negocio Morum: no hay nada que reestructurar';
    RETURN;
  END IF;

  SELECT count(*) INTO missing FROM unnest(ARRAY['e76902e6-d799-4910-946d-c71a5b859297', 'e647e307-c258-4d55-b758-de8dd4db09d0', '1fce21c1-24a4-4bc2-8b45-54e5ef6d3a55', 'a04d989d-f5fc-45b6-84b3-cd93358475eb', 'bf4c6601-9af6-46d4-a76a-0377c9c12bfc', '56dd5c89-c048-4ce5-ab60-12ad605155f8', 'f1b7708c-6310-412c-98a4-0a1dc3254e75', '803c5e55-3335-4d13-b1b7-045dac393df8', '0e8361f6-fca0-42a8-a77e-c7f01bc73061', '13356cd0-7558-467c-8af1-c9f8f77d283c', '6f7fe2c4-92a4-4434-b39c-6a100a480d67', 'debfdcc3-5b5f-480c-9d2b-9fb91a23e83d', 'dd6801df-ae2e-4edd-b018-d6ed39bc166d', '720e9af9-e9b0-4ac3-8fd0-b5292f3f3525', '65967cf8-a22d-443a-aacd-5ec70d0f327e', '61989fce-89e2-4af3-b33c-252b4d4d0dc6', 'efcb852f-56bf-4f7f-9f78-880af8b2473a', '84b6fb13-74cc-4fd3-b2ea-3a9900a30ee8', '13c62cfc-acfc-4bdd-b3d0-9bab4e0f7465', '0e9fc8ed-8d2d-4063-a8af-7305e9f28b5f', '98613ad1-51ff-4746-8ee2-24e8c199b883', 'a000de94-b4b1-4f23-bad2-ae933caf3ccd', '57649b9c-31d8-451d-ab13-67cffe8cfbb6', '1ca7a77d-e13a-4da0-9ebb-b36518487763', '6f4e35b1-dcd2-423a-9b73-2d594ea44637', '9742c94c-bfeb-48fc-a362-0df30a0779f8', '8cd28888-1dff-463d-ba01-93b435c4aae7', '6497b340-1cd2-40f5-81ac-2f826ddecd52', '46508763-9078-4e64-be9a-ae20dc3bfe39', 'ebccd118-ea45-464e-9f46-9caa64c7027f', '6b8da410-bb92-4f93-a032-9929786a23ed', 'cdc6ef8b-0531-49e5-a561-2df956e5ed73', '0d3939f1-3e07-46d9-a9d6-4e7f691af5c1', '1cd42494-1bd9-4687-afc0-4260e961bb96', 'f76a092a-a942-4937-a81d-0b6df0491a19', 'b869fa8c-54f0-4580-90ca-3deebeba0acd', '185b15e5-6ce9-4399-80b4-4a3b5d73eb93', '266b7174-d07c-4815-89f3-8ab5dca9fc33', '7a1b37c5-7461-424c-82e0-4f9324922861', '157f69f3-3be6-47de-9d19-1c01468fffd3', '2dd9e342-c936-410a-9afb-94e9050e6a24', '2f80ae82-3258-46f9-9057-9256a8d2259d', 'f922565e-00eb-42f2-8b01-fae5925fee25', '64836dd0-c30b-44c4-83ed-70a2c4f3b90e', '66834582-6a1b-4f24-9632-bfd0a15cf3f8', '97d2cad6-ec0a-4f1b-b465-090757459e7a', 'ff7b1a37-2864-42da-ba30-59ea7f37a1e0', '9534e9e7-4605-4ae3-8ab3-5c903fb637e2', 'c71ba072-9feb-455a-9872-7f6f31705c2f', '5f87dfde-d488-4168-b147-8b63a9a907fd', 'adb5eb1d-1470-4d48-8729-836cc4b23706', '60466b7f-83f6-4656-b224-b1b0787196de', '08bcf0de-917f-4333-9426-cffbfa66fbc0', 'b82ac76b-4a58-4d0e-b5cc-f216f4f4d3bd', '022bb03a-dbe5-4aba-9520-b67205a0433f', '10487a14-dbbf-479c-8811-84aa23396d52', 'c72602cc-ca82-461f-8cb7-49008fc8b190', '91d05cdf-baae-4dea-805c-24d70d31181c']::text[]) AS plan(id)
    WHERE NOT EXISTS (SELECT 1 FROM "Product" p WHERE p.id = plan.id AND p."businessId" = biz);
  IF missing > 0 THEN
    RAISE NOTICE 'Esta base no tiene los productos del plan (faltan %): no se reestructura', missing;
    RETURN;
  END IF;

  -- Productos, variantes, stock, movimientos, ventas, prendas vendidas, compras, fotos y huella de los códigos.
  before_totals := concat_ws('|',
    (SELECT count(*) FROM "Product" WHERE "businessId" = biz),
    (SELECT count(*) FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz),
    (SELECT coalesce(sum(v.stock), 0) FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz),
    (SELECT count(*) FROM "StockMovement" m JOIN "Variant" v ON v.id = m."variantId" JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz),
    (SELECT count(*) FROM "Sale" WHERE "businessId" = biz),
    (SELECT count(*) FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId" WHERE s."businessId" = biz),
    (SELECT count(*) FROM "Purchase" WHERE "businessId" = biz),
    (SELECT count(*) FROM "ProductImage" i JOIN "Product" p ON p.id = i."productId" WHERE p."businessId" = biz),
    (SELECT md5(coalesce(string_agg(v.id || ':' || v.barcode || ':' || v."productId", ',' ORDER BY v.id), ''))
       FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz));

  CREATE TEMP TABLE plan_category (key text PRIMARY KEY, id text NOT NULL) ON COMMIT DROP;


  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Tops / Remeras');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Tops / Remeras', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Tops / Remeras', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Manga larga', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga larga'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Manga larga', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga larga');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Manga corta', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga corta'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Manga corta', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga corta');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Tiras', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Tiras'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Tiras', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Tiras');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Strapless', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Strapless'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Strapless', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Strapless');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Escote Halter', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Escote Halter'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Escote Halter', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Escote Halter');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Musculosa', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Musculosa'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Musculosa', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Musculosa');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Remeras / Remerones', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Remeras / Remerones'));
  INSERT INTO plan_category SELECT 'Tops / Remeras|Remeras / Remerones', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Remeras / Remerones');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Bodys');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Bodys', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Bodys', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Musculosa', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Musculosa'));
  INSERT INTO plan_category SELECT 'Bodys|Musculosa', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Musculosa');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Manga larga', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga larga'));
  INSERT INTO plan_category SELECT 'Bodys|Manga larga', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga larga');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Manga corta', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga corta'));
  INSERT INTO plan_category SELECT 'Bodys|Manga corta', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga corta');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Escote Halter', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Escote Halter'));
  INSERT INTO plan_category SELECT 'Bodys|Escote Halter', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Escote Halter');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Vestidos');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Vestidos', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Vestidos', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Vestido corto', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Vestido corto'));
  INSERT INTO plan_category SELECT 'Vestidos|Vestido corto', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Vestido corto');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Vestido largo', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Vestido largo'));
  INSERT INTO plan_category SELECT 'Vestidos|Vestido largo', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Vestido largo');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Manga larga', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga larga'));
  INSERT INTO plan_category SELECT 'Vestidos|Manga larga', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Manga larga');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Ropa Deportiva');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Ropa Deportiva', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Ropa Deportiva', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Conjuntos deportivos', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Conjuntos deportivos'));
  INSERT INTO plan_category SELECT 'Ropa Deportiva|Conjuntos deportivos', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Conjuntos deportivos');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Tops deportivos', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Tops deportivos'));
  INSERT INTO plan_category SELECT 'Ropa Deportiva|Tops deportivos', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Tops deportivos');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Short deportivos', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Short deportivos'));
  INSERT INTO plan_category SELECT 'Ropa Deportiva|Short deportivos', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Short deportivos');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Remeras', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Remeras'));
  INSERT INTO plan_category SELECT 'Ropa Deportiva|Remeras', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Remeras');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Abrigo');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Abrigo', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Abrigo', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Camperas', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Camperas'));
  INSERT INTO plan_category SELECT 'Abrigo|Camperas', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Camperas');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Sweaters', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Sweaters'));
  INSERT INTO plan_category SELECT 'Abrigo|Sweaters', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Sweaters');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Parte Inferior');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Parte Inferior', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Parte Inferior', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Short', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Short'));
  INSERT INTO plan_category SELECT 'Parte Inferior|Short', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Short');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Mini', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Mini'));
  INSERT INTO plan_category SELECT 'Parte Inferior|Mini', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Mini');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Pollera', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Pollera'));
  INSERT INTO plan_category SELECT 'Parte Inferior|Pollera', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Pollera');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Pantalones', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Pantalones'));
  INSERT INTO plan_category SELECT 'Parte Inferior|Pantalones', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Pantalones');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Ropa intima');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Ropa intima', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Ropa intima', cat);
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Conjuntos', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Conjuntos'));
  INSERT INTO plan_category SELECT 'Ropa intima|Conjuntos', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Conjuntos');
  INSERT INTO "Category" (id, name, "businessId", "parentId")
    SELECT gen_random_uuid()::text, 'Bombachas', biz, cat
    WHERE NOT EXISTS (SELECT 1 FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Bombachas'));
  INSERT INTO plan_category SELECT 'Ropa intima|Bombachas', id FROM "Category" WHERE "parentId" = cat AND lower(name) = lower('Bombachas');

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Blusas / Capas');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Blusas / Capas', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Blusas / Capas', cat);

  SELECT id INTO cat FROM "Category" WHERE "businessId" = biz AND "parentId" IS NULL AND lower(name) = lower('Accesorios');
  IF cat IS NULL THEN
    INSERT INTO "Category" (id, name, "businessId") VALUES (gen_random_uuid()::text, 'Accesorios', biz) RETURNING id INTO cat;
  END IF;
  INSERT INTO plan_category VALUES ('Accesorios', cat);

  -- Cada producto: nombre nuevo, su categoría o subcategoría, y desactivado si se marcó. Sin categoría en el plan se
  -- deja la que tenía.
  UPDATE "Product" SET name = 'Remera 360', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Remeras'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'e76902e6-d799-4910-946d-c71a5b859297' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera 360', (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Remeras'), "isActive");
  UPDATE "Product" SET name = 'Top All My Love', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'e647e307-c258-4d55-b758-de8dd4db09d0' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Top All My Love', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Almendra Tiras Morley', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = false, "updatedAt" = now()
    WHERE id = '1fce21c1-24a4-4bc2-8b45-54e5ef6d3a55' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Almendra Tiras Morley', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), false);
  UPDATE "Product" SET name = 'Body Amira', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Bodys|Escote Halter'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'a04d989d-f5fc-45b6-84b3-cd93358475eb' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Body Amira', (SELECT id FROM plan_category WHERE key = 'Bodys|Escote Halter'), "isActive");
  UPDATE "Product" SET name = 'Ari ML Tul', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'bf4c6601-9af6-46d4-a76a-0377c9c12bfc' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Ari ML Tul', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive");
  UPDATE "Product" SET name = 'Musculosa Atenea Tiras Finas', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '56dd5c89-c048-4ce5-ab60-12ad605155f8' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Musculosa Atenea Tiras Finas', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive");
  UPDATE "Product" SET name = 'Body Bali', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Bodys|Escote Halter'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'f1b7708c-6310-412c-98a4-0a1dc3254e75' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Body Bali', (SELECT id FROM plan_category WHERE key = 'Bodys|Escote Halter'), "isActive");
  UPDATE "Product" SET name = 'Remera Basic montier', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '803c5e55-3335-4d13-b1b7-045dac393df8' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Basic montier', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive");
  UPDATE "Product" SET name = 'Blusa Tul', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Blusas / Capas'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '0e8361f6-fca0-42a8-a77e-c7f01bc73061' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Blusa Tul', (SELECT id FROM plan_category WHERE key = 'Blusas / Capas'), "isActive");
  UPDATE "Product" SET name = 'Remera Boxy', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '13356cd0-7558-467c-8af1-c9f8f77d283c' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Boxy', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive");
  UPDATE "Product" SET name = 'Remera Boxy NY', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '6f7fe2c4-92a4-4434-b39c-6a100a480d67' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Boxy NY', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive");
  UPDATE "Product" SET name = 'ML Bruna', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive" = false, "updatedAt" = now()
    WHERE id = 'debfdcc3-5b5f-480c-9d2b-9fb91a23e83d' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('ML Bruna', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), false);
  UPDATE "Product" SET name = 'Vestido Camila', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Vestidos|Vestido largo'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'dd6801df-ae2e-4edd-b018-d6ed39bc166d' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Vestido Camila', (SELECT id FROM plan_category WHERE key = 'Vestidos|Vestido largo'), "isActive");
  UPDATE "Product" SET name = 'Capa Encaje flecos', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Blusas / Capas'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '720e9af9-e9b0-4ac3-8fd0-b5292f3f3525' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Capa Encaje flecos', (SELECT id FROM plan_category WHERE key = 'Blusas / Capas'), "isActive");
  UPDATE "Product" SET name = 'PonchoTul', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Blusas / Capas'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '65967cf8-a22d-443a-aacd-5ec70d0f327e' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('PonchoTul', (SELECT id FROM plan_category WHERE key = 'Blusas / Capas'), "isActive");
  UPDATE "Product" SET name = 'Cartera Mini Tote Bag', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Accesorios'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '61989fce-89e2-4af3-b33c-252b4d4d0dc6' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Cartera Mini Tote Bag', (SELECT id FROM plan_category WHERE key = 'Accesorios'), "isActive");
  UPDATE "Product" SET name = 'Colaless', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa intima|Bombachas'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'efcb852f-56bf-4f7f-9f78-880af8b2473a' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Colaless', (SELECT id FROM plan_category WHERE key = 'Ropa intima|Bombachas'), "isActive");
  UPDATE "Product" SET name = 'Compra caro', "categoryId" = "categoryId", "isActive" = false, "updatedAt" = now()
    WHERE id = '84b6fb13-74cc-4fd3-b2ea-3a9900a30ee8' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Compra caro', "categoryId", false);
  UPDATE "Product" SET name = 'Compra pauli', "categoryId" = "categoryId", "isActive" = false, "updatedAt" = now()
    WHERE id = '13c62cfc-acfc-4bdd-b3d0-9bab4e0f7465' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Compra pauli', "categoryId", false);
  UPDATE "Product" SET name = 'Crema', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive" = false, "updatedAt" = now()
    WHERE id = '0e9fc8ed-8d2d-4063-a8af-7305e9f28b5f' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Crema', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), false);
  UPDATE "Product" SET name = 'Crop tejido', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '98613ad1-51ff-4746-8ee2-24e8c199b883' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Crop tejido', (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive");
  UPDATE "Product" SET name = 'Deportivo Cerrado', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Tops deportivos'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'a000de94-b4b1-4f23-bad2-ae933caf3ccd' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Deportivo Cerrado', (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Tops deportivos'), "isActive");
  UPDATE "Product" SET name = 'Deportivo Tiras', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Tops deportivos'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '57649b9c-31d8-451d-ab13-67cffe8cfbb6' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Deportivo Tiras', (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Tops deportivos'), "isActive");
  UPDATE "Product" SET name = 'Conjunto Ducre', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Conjuntos deportivos'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '1ca7a77d-e13a-4da0-9ebb-b36518487763' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Conjunto Ducre', (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Conjuntos deportivos'), "isActive");
  UPDATE "Product" SET name = 'ML Encaje', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '6f4e35b1-dcd2-423a-9b73-2d594ea44637' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('ML Encaje', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive");
  UPDATE "Product" SET name = 'Musculosa Escote V', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '9742c94c-bfeb-48fc-a362-0df30a0779f8' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Musculosa Escote V', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'ML Espalda Descubierta', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '8cd28888-1dff-463d-ba01-93b435c4aae7' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('ML Espalda Descubierta', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive");
  UPDATE "Product" SET name = 'Remera Estampa', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '6497b340-1cd2-40f5-81ac-2f826ddecd52' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Estampa', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive");
  UPDATE "Product" SET name = 'Musculosa Fer', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '46508763-9078-4e64-be9a-ae20dc3bfe39' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Musculosa Fer', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Musculosa Frunce', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'ebccd118-ea45-464e-9f46-9caa64c7027f' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Musculosa Frunce', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive");
  UPDATE "Product" SET name = 'Body Helena (microfibra)', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Bodys|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '6b8da410-bb92-4f93-a032-9929786a23ed' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Body Helena (microfibra)', (SELECT id FROM plan_category WHERE key = 'Bodys|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Iris Argolla Dorada', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'cdc6ef8b-0531-49e5-a561-2df956e5ed73' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Iris Argolla Dorada', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Sweater Juli', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '0d3939f1-3e07-46d9-a9d6-4e7f691af5c1' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Sweater Juli', (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive");
  UPDATE "Product" SET name = 'Remerones Kendall', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '1cd42494-1bd9-4687-afc0-4260e961bb96' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remerones Kendall', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Remeras / Remerones'), "isActive");
  UPDATE "Product" SET name = 'Musculosa Lu', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'f76a092a-a942-4937-a81d-0b6df0491a19' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Musculosa Lu', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Luli Manga Oxford', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'b869fa8c-54f0-4580-90ca-3deebeba0acd' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Luli Manga Oxford', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga larga'), "isActive");
  UPDATE "Product" SET name = 'Short Luna', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Short deportivos'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '185b15e5-6ce9-4399-80b4-4a3b5d73eb93' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Short Luna', (SELECT id FROM plan_category WHERE key = 'Ropa Deportiva|Short deportivos'), "isActive");
  UPDATE "Product" SET name = 'Sweater Maga', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '266b7174-d07c-4815-89f3-8ab5dca9fc33' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Sweater Maga', (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive");
  UPDATE "Product" SET name = 'Body Malka', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Bodys|Manga larga'), "isActive" = false, "updatedAt" = now()
    WHERE id = '7a1b37c5-7461-424c-82e0-4f9324922861' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Body Malka', (SELECT id FROM plan_category WHERE key = 'Bodys|Manga larga'), false);
  UPDATE "Product" SET name = 'Remera coti', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '157f69f3-3be6-47de-9d19-1c01468fffd3' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera coti', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive");
  UPDATE "Product" SET name = 'Sweater Margot', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '2dd9e342-c936-410a-9afb-94e9050e6a24' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Sweater Margot', (SELECT id FROM plan_category WHERE key = 'Abrigo|Sweaters'), "isActive");
  UPDATE "Product" SET name = 'Remera Matilde', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive" = false, "updatedAt" = now()
    WHERE id = '2f80ae82-3258-46f9-9057-9256a8d2259d' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Matilde', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), false);
  UPDATE "Product" SET name = 'Mini Short Encaje', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Parte Inferior|Mini'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'f922565e-00eb-42f2-8b01-fae5925fee25' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Mini Short Encaje', (SELECT id FROM plan_category WHERE key = 'Parte Inferior|Mini'), "isActive");
  UPDATE "Product" SET name = 'Body Miss', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Bodys|Musculosa'), "isActive" = false, "updatedAt" = now()
    WHERE id = '64836dd0-c30b-44c4-83ed-70a2c4f3b90e' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Body Miss', (SELECT id FROM plan_category WHERE key = 'Bodys|Musculosa'), false);
  UPDATE "Product" SET name = 'Body Nuri Cuello Redondo', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Bodys|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '66834582-6a1b-4f24-9632-bfd0a15cf3f8' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Body Nuri Cuello Redondo', (SELECT id FROM plan_category WHERE key = 'Bodys|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Top Silvi', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '97d2cad6-ec0a-4f1b-b465-090757459e7a' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Top Silvi', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive");
  UPDATE "Product" SET name = 'Remera Pia', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'ff7b1a37-2864-42da-ba30-59ea7f37a1e0' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Pia', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive");
  UPDATE "Product" SET name = 'Conjunto Print', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa intima|Conjuntos'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '9534e9e7-4605-4ae3-8ab3-5c903fb637e2' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Conjunto Print', (SELECT id FROM plan_category WHERE key = 'Ropa intima|Conjuntos'), "isActive");
  UPDATE "Product" SET name = 'Conjunto Puntilla', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa intima|Conjuntos'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'c71ba072-9feb-455a-9872-7f6f31705c2f' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Conjunto Puntilla', (SELECT id FROM plan_category WHERE key = 'Ropa intima|Conjuntos'), "isActive");
  UPDATE "Product" SET name = 'Vestido Ribb', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Vestidos|Vestido largo'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '5f87dfde-d488-4168-b147-8b63a9a907fd' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Vestido Ribb', (SELECT id FROM plan_category WHERE key = 'Vestidos|Vestido largo'), "isActive");
  UPDATE "Product" SET name = 'Remera Rosa Angel', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'adb5eb1d-1470-4d48-8729-836cc4b23706' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Rosa Angel', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Strapless Sally', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Strapless'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '60466b7f-83f6-4656-b224-b1b0787196de' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Strapless Sally', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Strapless'), "isActive");
  UPDATE "Product" SET name = 'Top Tiras Encaje', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '08bcf0de-917f-4333-9426-cffbfa66fbc0' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Top Tiras Encaje', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive");
  UPDATE "Product" SET name = 'Top Tulum', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'b82ac76b-4a58-4d0e-b5cc-f216f4f4d3bd' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Top Tulum', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Musculosa'), "isActive");
  UPDATE "Product" SET name = 'Vedetina', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Ropa intima|Bombachas'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '022bb03a-dbe5-4aba-9520-b67205a0433f' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Vedetina', (SELECT id FROM plan_category WHERE key = 'Ropa intima|Bombachas'), "isActive");
  UPDATE "Product" SET name = 'Remera Vero Frunce', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '10487a14-dbbf-479c-8811-84aa23396d52' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Remera Vero Frunce', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Manga corta'), "isActive");
  UPDATE "Product" SET name = 'Pollera Volado', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Parte Inferior|Pollera'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = 'c72602cc-ca82-461f-8cb7-49008fc8b190' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Pollera Volado', (SELECT id FROM plan_category WHERE key = 'Parte Inferior|Pollera'), "isActive");
  UPDATE "Product" SET name = 'Top Volado', "categoryId" = (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive" = "isActive", "updatedAt" = now()
    WHERE id = '91d05cdf-baae-4dea-805c-24d70d31181c' AND (name, "categoryId", "isActive") IS DISTINCT FROM ('Top Volado', (SELECT id FROM plan_category WHERE key = 'Tops / Remeras|Tiras'), "isActive");

  -- Colores y talles unificados. Antes se revisa que ningún producto quede con dos variantes iguales.
  IF EXISTS (
    SELECT 1 FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz
    GROUP BY v."productId", CASE v.size WHEN 'Unico' THEN 'Único' WHEN 'UNICO' THEN 'Único' WHEN 'unico' THEN 'Único' ELSE v.size END, CASE v.color WHEN 'BEIGE' THEN 'Beige' WHEN 'BLANCO' THEN 'Blanco' WHEN 'BORDO' THEN 'Bordó' WHEN 'CHAMPAGNE' THEN 'Champagne' WHEN 'CHOCO' THEN 'Chocolate' WHEN 'CHOCOLATE' THEN 'Chocolate' WHEN 'CREMA' THEN 'Crema' WHEN 'Hueso' THEN 'Crema' WHEN 'NEGRO' THEN 'Negro' WHEN 'VERDE' THEN 'Verde' ELSE v.color END
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Unificar colores o talles juntaría dos variantes del mismo producto';
  END IF;
  UPDATE "Variant" v SET color = CASE v.color WHEN 'BEIGE' THEN 'Beige' WHEN 'BLANCO' THEN 'Blanco' WHEN 'BORDO' THEN 'Bordó' WHEN 'CHAMPAGNE' THEN 'Champagne' WHEN 'CHOCO' THEN 'Chocolate' WHEN 'CHOCOLATE' THEN 'Chocolate' WHEN 'CREMA' THEN 'Crema' WHEN 'Hueso' THEN 'Crema' WHEN 'NEGRO' THEN 'Negro' WHEN 'VERDE' THEN 'Verde' END, "updatedAt" = now()
    FROM "Product" p WHERE p.id = v."productId" AND p."businessId" = biz AND v.color IN ('BEIGE', 'BLANCO', 'BORDO', 'CHAMPAGNE', 'CHOCO', 'CHOCOLATE', 'CREMA', 'Hueso', 'NEGRO', 'VERDE');
  UPDATE "ProductImage" i SET color = CASE i.color WHEN 'BEIGE' THEN 'Beige' WHEN 'BLANCO' THEN 'Blanco' WHEN 'BORDO' THEN 'Bordó' WHEN 'CHAMPAGNE' THEN 'Champagne' WHEN 'CHOCO' THEN 'Chocolate' WHEN 'CHOCOLATE' THEN 'Chocolate' WHEN 'CREMA' THEN 'Crema' WHEN 'Hueso' THEN 'Crema' WHEN 'NEGRO' THEN 'Negro' WHEN 'VERDE' THEN 'Verde' END
    FROM "Product" p WHERE p.id = i."productId" AND p."businessId" = biz AND i.color IN ('BEIGE', 'BLANCO', 'BORDO', 'CHAMPAGNE', 'CHOCO', 'CHOCOLATE', 'CREMA', 'Hueso', 'NEGRO', 'VERDE');
  UPDATE "Variant" v SET size = CASE v.size WHEN 'Unico' THEN 'Único' WHEN 'UNICO' THEN 'Único' WHEN 'unico' THEN 'Único' END, "updatedAt" = now()
    FROM "Product" p WHERE p.id = v."productId" AND p."businessId" = biz AND v.size IN ('Unico', 'UNICO', 'unico');

  -- La lista de colores: salen los reemplazados y están todos los que quedan.
  DELETE FROM "Color" WHERE "businessId" = biz AND name IN ('BEIGE', 'BLANCO', 'BORDO', 'CHAMPAGNE', 'CHOCO', 'CHOCOLATE', 'CREMA', 'Hueso', 'NEGRO', 'VERDE') AND name NOT IN ('Beige', 'Blanco', 'Bordó', 'Champagne', 'Chocolate', 'Crema', 'Negro', 'Verde');
  INSERT INTO "Color" (id, name, "businessId")
    SELECT gen_random_uuid()::text, c.name, biz FROM unnest(ARRAY['Beige', 'Blanco', 'Bordó', 'Champagne', 'Chocolate', 'Crema', 'Negro', 'Verde']::text[]) AS c(name)
    WHERE NOT EXISTS (SELECT 1 FROM "Color" x WHERE x."businessId" = biz AND lower(x.name) = lower(c.name));

  -- Categorías viejas que quedaron sin productos ni subcategorías.
  DELETE FROM "Category" c WHERE c."businessId" = biz AND c.id NOT IN (SELECT id FROM plan_category)
    AND NOT EXISTS (SELECT 1 FROM "Product" p WHERE p."categoryId" = c.id)
    AND NOT EXISTS (SELECT 1 FROM "Category" s WHERE s."parentId" = c.id);

  after_totals := concat_ws('|',
    (SELECT count(*) FROM "Product" WHERE "businessId" = biz),
    (SELECT count(*) FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz),
    (SELECT coalesce(sum(v.stock), 0) FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz),
    (SELECT count(*) FROM "StockMovement" m JOIN "Variant" v ON v.id = m."variantId" JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz),
    (SELECT count(*) FROM "Sale" WHERE "businessId" = biz),
    (SELECT count(*) FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId" WHERE s."businessId" = biz),
    (SELECT count(*) FROM "Purchase" WHERE "businessId" = biz),
    (SELECT count(*) FROM "ProductImage" i JOIN "Product" p ON p.id = i."productId" WHERE p."businessId" = biz),
    (SELECT md5(coalesce(string_agg(v.id || ':' || v.barcode || ':' || v."productId", ',' ORDER BY v.id), ''))
       FROM "Variant" v JOIN "Product" p ON p.id = v."productId" WHERE p."businessId" = biz));
  IF after_totals IS DISTINCT FROM before_totals THEN
    RAISE EXCEPTION 'La reestructura cambiaría datos que no tiene que tocar (antes %, después %)', before_totals, after_totals;
  END IF;
  RAISE NOTICE 'Reestructura aplicada sin cambios en ventas, stock ni códigos: %', after_totals;
END $$;
