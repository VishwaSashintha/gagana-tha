# Gagana Tharu ERP — CSV/XLSX Import Guide

## User workflow

Open **System Settings → Bulk Imports** (`/settings/imports`), choose an import type, download its CSV template, fill it with the client's own data, upload it, review validation issues, and explicitly commit. The API accepts CSV or XLSX files up to 10 MiB. XLSX parsing reads the first worksheet.

Uploads create an import job and are not committed automatically. Each validation issue includes a spreadsheet line number, field, message, and duplicate reference when applicable. A commit is blocked when invalid rows exist unless the user explicitly checks **Skip invalid rows**; only valid rows are committed. The commit uses a database transaction. Successful and skipped-row totals are shown in the job summary.

### Permissions

- Products, Variants, and Historical Orders: `products.import`.
- Customers: `customers.update` (users with `products.import` can also import customers).
- Viewing the page/job list requires `products.import` or `customers.update`.

## Supported import types

The required columns below are derived from the current validation rules. Other template columns are optional unless a rule is noted.

### Products

**Required:** `name`, `baseSku`, `sku`, `sellingPrice`.

**Template columns:** `name`, `productType`, `baseSku`, `category`, `unitOfMeasure`, `sku`, `barcode`, `variantLabel`, `attributes`, `costPrice`, `sellingPrice`, `openingStock`, `minStock`.

- `productType`, when supplied, must be `SIMPLE` or `VARIABLE`.
- Category must match an active configured product category.
- Attributes use `Name:Value;Name:Value` and must match configured attributes and values.
- Price and stock values must be numeric and non-negative.
- Duplicate SKUs/barcodes are rejected against the database and within the uploaded file. A base SKU already in the database must use the Variants import instead.
- Rows sharing a base SKU are grouped as variants of one product; review the template and product grouping before committing.

### Variants

**Required:** `baseSku`, `sku`, `sellingPrice`.

**Template columns:** `baseSku`, `sku`, `barcode`, `variantLabel`, `attributes`, `costPrice`, `sellingPrice`, `openingStock`, `minStock`.

- `baseSku` must match an existing product.
- SKU/barcode duplicate, numeric, and attribute validation matches the Products import.
- Create/import the parent product before importing additional variants.

### Customers

**Required:** `fullName`, `phonePrimary`.

**Template columns:** `fullName`, `phonePrimary`, `phoneSecondary`, `email`, `addressLine1`, `city`, `district`, `notes`.

- Primary and optional secondary phones must be valid Sri Lankan phone numbers.
- Duplicate primary phones are rejected against existing customers and within the file.
- Email format and Sri Lankan district names are validated when supplied.
- Address/contact/note fields are optional.

### Historical Orders

This is an explicit, optional historical-data import. It is **not automatic** and is not required to start using the ERP. For a fresh business, create/import current products and variants first; order rows require references to configured statuses, payment methods, couriers (when supplied), and existing variant SKUs.

**Required:** `orderNumber`, `orderDate`, `status`, `customerName`, `phonePrimary`, `paymentMethod`, `sku`, `quantity`, `unitPrice`.

**Template columns:** `orderNumber`, `orderDate`, `status`, `customerName`, `phonePrimary`, `deliveryAddress`, `city`, `district`, `paymentMethod`, `paymentStatus`, `courier`, `deliveryCharge`, `orderDiscount`, `sku`, `quantity`, `unitPrice`, `notes`.

- Order number must be present and not already exist.
- Date must parse as a valid date (template format `YYYY-MM-DD`).
- Status, payment method, optional courier, and SKU must match existing system records.
- Quantity must be positive; unit price must be non-negative.
- This import is distinct from the developer-only `backend/prisma/import-historical.ts` script. Do not run that script as part of routine client setup.

## Duplicate and error behavior

- Missing required values, invalid numbers, unsupported status/category/attribute, and duplicate identifiers are reported against the input row.
- A row with any validation issue is invalid; errors are not silently ignored.
- The user can fix and re-upload, or explicitly skip invalid rows at commit time. If every row is invalid, commit is rejected.
- Job history remains visible to authorized import users. Retain the client's original source file according to the organization's data-retention policy.

## Notes for a clean start

- Templates contain illustrative sample rows for format guidance; downloading a template does not create database records.
- Do not upload prior historical data unless the client explicitly requests it and verifies all referenced products, payment methods, couriers, and statuses.
- No demo products, customers, or transactions should be entered to make dashboard charts appear populated.
- The existing application stores uploaded import files through its configured S3-compatible object storage. A local database cleanup does not delete remote object-store content.

