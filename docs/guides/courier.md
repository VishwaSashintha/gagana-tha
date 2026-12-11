# Courier Connector Guide

## Manual courier setup

1. Add the courier under Settings and select `MANUAL`.
2. Configure contact details and a manual label template.
3. Dispatch orders manually and enter the tracking reference only when it is confirmed.
4. Update tracking manually; manual updates remain source-tagged.

## API courier setup

1. Obtain official API documentation and credentials for the courier.
2. Store credentials only in the Courier credentials page; never place secrets in documents or source control.
3. Test the connection, confirm status mappings, and verify the label template.
4. API-confirmed waybills are immutable; use the courier cancellation or reversal workflow instead of editing.
5. Monitor queued, failed, and retrying bookings in Deliveries and Sync.

Royal Express remains blocked until official API documentation and sandbox credentials are supplied.
