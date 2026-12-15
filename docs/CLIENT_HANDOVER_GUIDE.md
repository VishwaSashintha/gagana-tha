# Gagana Tharu ERP — Client Handover Guide

## Before first use

The business dataset is intentionally empty. The application keeps its system settings, logo, roles, reference lists, courier/payment setup, and administrator accounts. Add your own products and customers before using sales or inventory features. Do not expect the dashboard or POS to show activity until real records are entered.

Existing sessions were invalidated during the fresh-start cleanup. Sign in again with your organization-provided account.

The Backups page may show one failed database-backup record and two unread failure notifications from the earlier PostgreSQL client-version mismatch. The API/worker image has since been corrected and its backup output validated; review the historical alert before marking it read.

## Sign in

1. Open the ERP sign-in page at `/login`.
2. Use the account and temporary password provided by your system administrator.
3. If asked to change the password, complete that step before continuing.
4. Use **Profile** to update your own permitted account/security information. Never share passwords.

No default password is printed in this guide. The initial administrator credentials must be provided through the organization's secure handover channel.

## Create employees and assign roles

1. Open **Staff Management → Staff Directory**.
2. Choose **Add staff member**, enter the employee's name/contact/login details, and assign the least-privileged suitable role.
3. Save the account and provide its login instructions securely.
4. Review **Roles & Permissions** before creating custom roles. Administrators can manage roles; the seeded roles are Administrator, Manager, Order Checker, Data Entry, Product Manager, Order Manager, and POS User.

Use **POS User** only for cashiers. It is intended for POS, cashier-owned sales/shifts, and profile/password actions—not administration, reports, settings, or other employees' records.

## Enter products and stock

1. Open **Products & Inventory → Products** and choose **New product** to enter a product manually.
2. Define whether it is simple or variable, then enter its SKU/variants, selling price, and other required details.
3. Use **Stock Levels** and authorized **Adjustments** to inspect or correct stock.
4. To import a catalog, use **System Settings → Bulk Imports**, download the Products template, complete it, upload it, review every validation result, and explicitly commit the valid rows.

POS product browsing only shows active products/variants configured to appear in POS. An empty catalog results in the POS empty state; do not create placeholder products just to populate the dashboard.

## Add customers

Open **Customers → New customer** and enter the customer's name and primary Sri Lankan phone number. Add addresses and optional contact information as needed. For a larger list, use **Bulk Imports → Customers** and review duplicate/phone/address validation before committing.

## Create and process orders

1. Open **Orders → New Order**.
2. Select an existing customer or enter customer details, add products, and complete the courier, delivery, payment, priority, and assignment fields required by your workflow.
3. Save or submit the order. The configured verification/confirmation process controls what happens next.
4. From **Orders**, open the order to review its history and permitted actions.
5. Use **Delivery Management** for courier booking, manual dispatch/status updates, tracking, and labels.

Only select a courier that has been configured by an administrator. An order may require a valid product/variant, payment method, customer, courier, and open business period depending on settings.

## Use the POS

1. Sign in with a POS User account; it should open the POS Terminal.
2. Open a register shift with the correct opening cash balance before cash transactions.
3. Search or scan a barcode, choose the product/variant, and add it to the cart.
4. Select a customer when required, review the sale details and totals, and enter the payment method(s).
5. Choose **Pay & print** to record the sale and print the available receipt format.
6. Use **Hold** only for a cart that should be resumed on the same device. Held carts are stored locally on that device.
7. Close the shift and enter the counted cash. A manager may need to review a discrepancy.

Credit sales, discounts, backdating, and shift review require the relevant setting/permission. Do not share a cashier login; sales and shift access are tied to the cashier.

## Manage deliveries and returns

- **Delivery Management → Shipments** shows dispatch/tracking information. Use **Courier Sync & Print** for configured API couriers and **Batch Labels** for eligible shipments.
- Use manual dispatch/status actions only when the courier is managed outside the supported API integration.
- Open **Returns Management → New Return**, select the original sale/order, and record only the quantities and reasons being returned. Inspection, refund, and restocking actions require separate permissions.

## Record expenses and use reports

- Authorized users record expenses under **Accounts & Expenses → Expenses** and follow any approval workflow.
- Payments, COD, cash summaries, supplier payables, and financial periods are restricted by role. Contact an Administrator if a required financial view is missing.
- **Reports & Analytics** shows only reports authorized for your role. Downloaded reports may contain confidential business information.

## Business settings

An authorized administrator should review **System Settings → General & Lists**, courier configuration, payment methods, categories, and business contact/receipt settings before daily operations. Keep the existing logo and core configuration unless an administrator approves a change. Configure courier credentials through the protected courier settings page.

## Import client data

Use **System Settings → Bulk Imports**:

1. Select the data type and download its template.
2. Fill in the required columns and save as CSV or XLSX.
3. Upload the file and inspect the valid/error row counts and row-level issues.
4. Correct the source file and upload again, or explicitly choose to skip invalid rows.
5. Commit only after reviewing the results; the ERP shows the committed job summary.

Historical orders are a separate, optional import type and are not loaded automatically. The normal client setup starts by entering/importing the current product and customer catalog. See `CSV_IMPORT_GUIDE.md` for exact columns and validation.

