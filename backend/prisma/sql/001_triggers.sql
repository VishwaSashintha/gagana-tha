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
