ALTER TABLE "products"
ADD COLUMN "show_in_pos" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "product_variants"
ADD COLUMN "show_in_pos" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "orders"
ADD COLUMN "sticker_number" VARCHAR(40);

CREATE UNIQUE INDEX "orders_sticker_number_key"
ON "orders"("sticker_number");

ALTER TABLE "shipments"
ADD COLUMN "sticker_number" VARCHAR(40),
ADD COLUMN "label_printed_at" TIMESTAMPTZ,
ADD COLUMN "label_printed_by" UUID;

CREATE UNIQUE INDEX "shipments_sticker_number_key"
ON "shipments"("sticker_number");

ALTER TABLE "shipments"
ADD CONSTRAINT "shipments_label_printed_by_fkey"
FOREIGN KEY ("label_printed_by") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "sticker_batches" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "courier_id" UUID NOT NULL,
  "start_number" BIGINT NOT NULL,
  "end_number" BIGINT NOT NULL,
  "next_number" BIGINT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sticker_batches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sticker_batches_number_range_check"
    CHECK ("start_number" > 0 AND "end_number" >= "start_number"
      AND "end_number" < 9223372036854775807
      AND "next_number" >= "start_number"
      AND "next_number" - 1 <= "end_number")
);

ALTER TABLE "sticker_batches"
ADD CONSTRAINT "sticker_batches_courier_id_fkey"
FOREIGN KEY ("courier_id") REFERENCES "couriers"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sticker_batches"
ADD CONSTRAINT "sticker_batches_created_by_fkey"
FOREIGN KEY ("created_by") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "sticker_batches_courier_id_is_active_idx"
ON "sticker_batches"("courier_id", "is_active");

CREATE UNIQUE INDEX "sticker_batches_one_active_per_courier_key"
ON "sticker_batches"("courier_id")
WHERE "is_active" = true;
