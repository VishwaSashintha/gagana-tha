-- Extensions and trigram indexes (DATABASE §0, §2.3-2.5)
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE INDEX IF NOT EXISTS idx_customers_full_name_trgm
  ON customers USING GIN (full_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_name_trgm
  ON products USING GIN (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_orders_customer_name_trgm
  ON orders USING GIN (customer_name gin_trgm_ops);
