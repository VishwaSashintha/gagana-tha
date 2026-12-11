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

-- Immutability triggers for append-only audit/ledger tables (DATABASE §3.1)
CREATE OR REPLACE FUNCTION prevent_immutable_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table "%" is immutable: % operations are not permitted', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_audit_logs ON audit_logs;
CREATE TRIGGER trg_immutable_audit_logs
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_call_attempts ON call_attempts;
CREATE TRIGGER trg_immutable_call_attempts
  BEFORE UPDATE OR DELETE ON call_attempts
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_order_status_history ON order_status_history;
CREATE TRIGGER trg_immutable_order_status_history
  BEFORE UPDATE OR DELETE ON order_status_history
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_stock_movements ON stock_movements;
CREATE TRIGGER trg_immutable_stock_movements
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_tracking_entries ON tracking_entries;
CREATE TRIGGER trg_immutable_tracking_entries
  BEFORE UPDATE OR DELETE ON tracking_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_supplier_ledger ON supplier_ledger;
CREATE TRIGGER trg_immutable_supplier_ledger
  BEFORE UPDATE OR DELETE ON supplier_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_credit_ledger ON credit_ledger;
CREATE TRIGGER trg_immutable_credit_ledger
  BEFORE UPDATE OR DELETE ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_cost_history ON cost_history;
CREATE TRIGGER trg_immutable_cost_history
  BEFORE UPDATE OR DELETE ON cost_history
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_immutable_shipment_booking_requests ON shipment_booking_requests;
CREATE TRIGGER trg_immutable_shipment_booking_requests
  BEFORE UPDATE OR DELETE ON shipment_booking_requests
  FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

-- Partial unique indexes & CHECK constraints (DATABASE §2-3)

-- Single-default constraints
CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_single_default
  ON branches (is_default)
  WHERE is_default = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_charge_single_default
  ON delivery_charge_options (is_default)
  WHERE is_default = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_methods_single_default
  ON payment_methods (is_default)
  WHERE is_default = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_couriers_single_default
  ON couriers (is_default)
  WHERE is_default = true;

-- Product variants partial unique barcode & non-negative checks
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_variants_barcode
  ON product_variants (barcode)
  WHERE barcode IS NOT NULL;

ALTER TABLE product_variants
  DROP CONSTRAINT IF EXISTS chk_product_variants_non_negative;
ALTER TABLE product_variants
  ADD CONSTRAINT chk_product_variants_non_negative
  CHECK (reserved_stock >= 0 AND selling_price >= 0 AND cost_price >= 0);

-- Stock movements double-posting guard
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_movements_posting_guard
  ON stock_movements (reference_type, reference_id, variant_id, movement_type)
  WHERE movement_type IN (
    'SALE_ORDER',
    'SALE_STORE',
    'STOCK_RECEIVED',
    'GRN_REVERSAL',
    'CANCELLATION_RESTOCK',
    'SALE_VOID_RESTOCK',
    'SUPPLIER_RETURN'
  );

ALTER TABLE stock_adjustments
  DROP CONSTRAINT IF EXISTS chk_stock_adjustments_nonzero;
ALTER TABLE stock_adjustments
  ADD CONSTRAINT chk_stock_adjustments_nonzero
  CHECK (quantity <> 0);

-- Orders partial index for lead follow-up queue & item qty check
CREATE INDEX IF NOT EXISTS idx_orders_next_followup_lead
  ON orders (next_followup_at)
  WHERE is_lead = true;

ALTER TABLE order_items
  DROP CONSTRAINT IF EXISTS chk_order_items_qty_positive;
ALTER TABLE order_items
  ADD CONSTRAINT chk_order_items_qty_positive
  CHECK (quantity > 0);

-- Payments & cash movements checks
ALTER TABLE payments
  DROP CONSTRAINT IF EXISTS chk_payments_amount_positive;
ALTER TABLE payments
  ADD CONSTRAINT chk_payments_amount_positive
  CHECK (amount > 0);

ALTER TABLE store_sale_items
  DROP CONSTRAINT IF EXISTS chk_store_sale_items_qty_positive;
ALTER TABLE store_sale_items
  ADD CONSTRAINT chk_store_sale_items_qty_positive
  CHECK (quantity > 0);

CREATE UNIQUE INDEX IF NOT EXISTS uq_shift_sessions_open_register
  ON shift_sessions (register_id)
  WHERE status = 'OPEN';

ALTER TABLE cash_movements
  DROP CONSTRAINT IF EXISTS chk_cash_movements_amount_positive;
ALTER TABLE cash_movements
  ADD CONSTRAINT chk_cash_movements_amount_positive
  CHECK (amount > 0);

-- Couriers & shipments constraints
ALTER TABLE couriers
  DROP CONSTRAINT IF EXISTS chk_couriers_connector_key;
ALTER TABLE couriers
  ADD CONSTRAINT chk_couriers_connector_key
  CHECK (integration_type = 'API' OR connector_key IS NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_courier_status_mappings_lower
  ON courier_status_mappings (courier_id, lower(courier_status));

CREATE UNIQUE INDEX IF NOT EXISTS uq_shipments_active_order
  ON shipments (order_id)
  WHERE is_active = true AND booking_status NOT IN ('FAILED', 'CANCELLED');

CREATE UNIQUE INDEX IF NOT EXISTS uq_shipments_api_waybill
  ON shipments (courier_id, waybill_number)
  WHERE waybill_source = 'API_CONFIRMED' AND waybill_number IS NOT NULL;

-- Returns & procurement checks
ALTER TABLE return_items
  DROP CONSTRAINT IF EXISTS chk_return_items_qty_positive;
ALTER TABLE return_items
  ADD CONSTRAINT chk_return_items_qty_positive
  CHECK (quantity > 0);

ALTER TABLE po_items
  DROP CONSTRAINT IF EXISTS chk_po_items_qty_positive;
ALTER TABLE po_items
  ADD CONSTRAINT chk_po_items_qty_positive
  CHECK (ordered_qty > 0);

ALTER TABLE grn_items
  DROP CONSTRAINT IF EXISTS chk_grn_items_quantities;
ALTER TABLE grn_items
  ADD CONSTRAINT chk_grn_items_quantities
  CHECK (rejected_qty <= received_qty AND accepted_qty = received_qty - rejected_qty);

ALTER TABLE grn_landed_costs
  DROP CONSTRAINT IF EXISTS chk_grn_landed_costs_amount_positive;
ALTER TABLE grn_landed_costs
  ADD CONSTRAINT chk_grn_landed_costs_amount_positive
  CHECK (amount > 0);

ALTER TABLE supplier_return_items
  DROP CONSTRAINT IF EXISTS chk_supplier_return_items_qty_positive;
ALTER TABLE supplier_return_items
  ADD CONSTRAINT chk_supplier_return_items_qty_positive
  CHECK (quantity > 0);

ALTER TABLE supplier_payments
  DROP CONSTRAINT IF EXISTS chk_supplier_payments_amount_positive;
ALTER TABLE supplier_payments
  ADD CONSTRAINT chk_supplier_payments_amount_positive
  CHECK (amount > 0);

ALTER TABLE supplier_payment_allocations
  DROP CONSTRAINT IF EXISTS chk_supplier_payment_allocations_amount_positive;
ALTER TABLE supplier_payment_allocations
  ADD CONSTRAINT chk_supplier_payment_allocations_amount_positive
  CHECK (amount > 0);

ALTER TABLE expenses
  DROP CONSTRAINT IF EXISTS chk_expenses_amount_positive;
ALTER TABLE expenses
  ADD CONSTRAINT chk_expenses_amount_positive
  CHECK (amount > 0);

-- Notifications dedupe key partial unique index
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_user_dedupe
  ON notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;
