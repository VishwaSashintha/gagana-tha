# UI/UX DESIGN — `/frontend` (Next.js 15, Tailwind 4, shadcn/ui)
API IDs refer to `/docs/API_SPEC.md`. Aesthetic direction: **"Night-sky ledger"** — calm, dense, trustworthy operations software with a warm star-amber accent (Gagana=sky, Tharu=star). Not generic: strong typographic hierarchy, tabular numerals, confident status colors, generous touch targets for counter staff.

## 1. Design system
### 1.1 Color tokens (define in `src/app/globals.css` via `@theme`)
| Token | Hex | Use |
|---|---|---|
| `--color-ink-950` | #0B1230 | Sidebar bg, headings dark |
| `--color-ink-900` | #0E1737 | Sidebar hover |
| `--color-ink-800` | #16224F | Primary hover |
| `--color-brand-700` | #1F2F6B | Primary button bg |
| `--color-brand-600` | #2A3F8F | Primary active/link |
| `--color-brand-500` | #3A55B8 | Focus ring |
| `--color-brand-100` | #E6EBFA | Selected rows, chips |
| `--color-brand-50` | #F3F5FC | Page tint |
| `--color-star-500` | #F2A900 | Accent (CTA highlights, active nav marker, badges) |
| `--color-star-600` | #D18F00 | Accent hover |
| `--color-star-100` | #FFF1CC | Accent bg |
| `--color-n-0` | #FFFFFF | Surfaces |
| `--color-n-50` | #F7F8FA | App background |
| `--color-n-100` | #EEF0F4 | Table zebra/hover |
| `--color-n-200` | #DFE3EA | Borders |
| `--color-n-300` | #C6CCD8 | Disabled borders |
| `--color-n-500` | #7B8499 | Secondary text |
| `--color-n-700` | #3F475A | Body text |
| `--color-n-900` | #141824 | Primary text |
| `--color-success-600/50` | #1E9E6A / #E3F6EE | Delivered, Paid, Approved |
| `--color-warning-600/50` | #E08A00 / #FFF3DC | Pending, Review |
| `--color-danger-600/50` | #D63B3B / #FDE7E7 | Failed, Cancelled, Restricted |
| `--color-info-600/50` | #2B7BE4 / #E4F0FD | In transit, Info |
| `--color-offline-600/50` | #6B4FBB / #EFEAFB | Offline / pending sync |
| `--color-manual-600/50` | #8A5A00 / #FBF1DC | "Manual" tracking source tag |
| `--color-api-600/50` | #0F766E / #DDF5F2 | "Courier-confirmed" tag |
Light theme only in v1 (dark mode deferred). Contrast ≥ 4.5:1 for text.
**Status → color map** (`lib/constants/status.ts`): LEAD_FOLLOWUP=offline-ish violet `#7C5CC4`; NEW=info; PENDING_VERIFICATION=warning; RETURNED_FOR_CORRECTION=star; VERIFIED=brand-600; CONFIRMED=brand-700; PROCESSING=info; READY_TO_DISPATCH=brand-500; DISPATCHED/IN_TRANSIT/AT_DELIVERY_HUB/OUT_FOR_DELIVERY=info; DELIVERED=success; CANCELLED=n-500; DELIVERY_FAILED=danger; RETURN_REQUESTED=warning; RETURNED=danger-muted `#A94A4A`. Colors come from `order_status_config.color` when present. Payment status: PAID/COD_SETTLED=success; PENDING=n-500; AWAITING_CONFIRMATION/PARTIALLY_PAID/COD_PENDING_SETTLEMENT=warning; FAILED=danger; REFUNDED/PARTIALLY_REFUNDED=info. Risk label: NORMAL=success, REVIEW_REQUIRED=warning, SUSPICIOUS=orange `#D9622B`, RESTRICTED=danger. **Never rely on color alone**: every badge has icon + text.

### 1.2 Typography
Display/headings: **Bricolage Grotesque** (600/700). Body/UI: **Manrope** (400/500/600). Codes/numbers (order no., waybill, SKU, barcodes): **JetBrains Mono** (500). Sinhala/Tamil fallback: Noto Sans Sinhala / Noto Sans Tamil. Money uses `font-variant-numeric: tabular-nums`.
Scale (px/line-height): display 32/40, h1 28/36, h2 22/30, h3 18/26, body 15/22, small 13/18, caption 12/16, table 14/20. POS totals 40/48.
### 1.3 Spacing / radius / shadow / motion
Spacing 4-px base (`1=4,2=8,3=12,4=16,5=20,6=24,8=32,10=40,12=48`). Page padding 16 (mobile) / 24 (md) / 32 (xl). Radius: sm 6, md 10 (inputs/buttons), lg 14 (cards), xl 20 (dialogs), pill 999 (badges). Shadows: `sh-1: 0 1px 2px rgba(11,18,48,.06)`, `sh-2: 0 4px 12px rgba(11,18,48,.08)`, `sh-3: 0 12px 32px rgba(11,18,48,.14)` (dialogs/popovers). Motion 150 ms ease-out (hover), 220 ms (drawers); respect `prefers-reduced-motion`. Focus ring: 2 px `brand-500` + 2 px offset.
### 1.4 Breakpoints & layout
`sm 480 · md 768 · lg 1024 · xl 1280 · 2xl 1536`. **≥lg:** fixed sidebar 248 px (collapsible to 72 px icon rail), topbar 56 px. **md:** collapsed rail + drawer. **<md:** topbar + bottom tab bar (Dashboard, Orders, Store Sales, Delivery, More) and full-screen sheets; tables become **card lists** (each row = card with key fields + status badge); forms single-column; no horizontal scroll (tables inside `overflow-x-auto` only on ≥md). Touch targets ≥ 44 px.
### 1.5 Global UI patterns
**Top bar:** sidebar toggle · breadcrumb · `GlobalSearch` (Ctrl/⌘K) · `ConnectionPill` (Online ● green / Offline ● purple "Offline – N pending") · `SyncPill` (click → /sync) · `NotificationBell` (badge from NTF-02) · user menu (profile, change password, logout).
**Sidebar nav** (permission-gated; icons lucide): Dashboard · Orders (Orders, Leads / Follow-Ups) · Customers · Store Sales (Sales, Shifts, Credit, Visits) · Delivery Management · Returns Management · Products & Inventory (Products, Barcode Labels, Stock, Movements, Adjustments) · Suppliers & Purchasing (Suppliers, Purchase Orders, GRNs, Supplier Returns, Payments, Payables) · Accounts & Expenses (Expenses, Payments/Bank Transfers, COD, Cash Summary, Periods) · Reports & Analytics · Staff Management (Staff, Roles) · System Settings (…, Couriers, Backups, Imports) · Activity Logs. Item shown iff user has the module's `*.view` key.
**Quick actions** (dashboard + `+` menu): Create Order · Add Lead · Add Customer · Record Store Sale · Open/Close Shift · Add Expense · Create PO · Receive Goods · Search Order · Search Customer.
**Offline banner:** sticky amber/purple bar "You're offline. Changes are saved on this device and will sync automatically." Hidden online. Online-only buttons (Book courier, Live risk check, Verify payment, Sync tracking) disabled with tooltip "Requires internet".
**Messages (toasts via sonner):** success green 4 s; error red persistent with code; always state what happened + next action (e.g. "Courier booking failed — Royal Express rejected the district. Fix the address and retry.").
### 1.6 Shared components (`src/components/*`)
| Component | Props / behavior |
|---|---|
| `AppShell, SidebarNav, Topbar, BottomTabs` | layout; nav config in `lib/nav.ts` with permission keys |
| `PageHeader` | title, description, actions slot, breadcrumbs |
| `DataTable<T>` | TanStack Table; server pagination/sort via query-string; column visibility; row click; sticky header; mobile card renderer prop `renderCard`; export menu (CSV/XLSX/PDF per `*.export`); skeleton/empty/error slots |
| `FilterBar` | search input (debounce 300 ms), filter chips, date range, `SavedFilters` (SF-01..03), reset |
| `StatusBadge`, `PaymentStatusBadge`, `RiskBadge`, `PriorityBadge` | icon + label + color |
| `SourceTag` | `API`→"Courier-confirmed" (teal, shield-check icon), `MANUAL`→"Manual" (amber, hand icon), `SYSTEM`→"System" (grey, cog). **Used on every tracking entry/delivery row** |
| `CourierChip` | name + `API`/`Manual` mini tag |
| `Money` | `Rs. 1,234.50`; negative red; `MoneyInput` (numeric keyboard, 2dp, ≥0) |
| `PhoneInput` | auto-format `07X XXX XXXX`, validates SL (regex in ARCHITECTURE §10), shows normalized; `onBlur` triggers customer lookup (CUS-05) |
| `CustomerPicker` | typeahead by phone/name (CUS-01/05); "Create new" inline drawer; duplicate-warning dialog (never auto-merges) |
| `VariantPicker` | search by name/SKU/barcode (VAR-01); shows attrs, stock badge, price; supports scan input |
| `AddressForm` | line, city (autocomplete from CRR-13 when courier supports, else free text), district select (25 SL districts), postal, instructions |
| `RiskAlertPanel` | renders RSK-01 indicators with severity icons, matches list, "Review" button (RSK-02) |
| `Timeline` | status/edit/verification/call/tracking history (icon, actor, time, source tag, note) |
| `ReasonDialog` | required textarea (min 5 chars) + confirm; used for cancel/void/override/reject |
| `ConfirmDialog`, `Drawer`, `Sheet`, `Tabs`, `Stepper` | shadcn |
| `FileUploader` | FILE-01; drag/drop+camera capture; 4 MB, pdf/jpg/png/webp; progress; preview |
| `KpiCard` | label, value, delta, icon, link |
| `DateRangePicker` | presets Today/Yesterday/This week/This month/Last month/This year/Custom |
| `EmptyState`, `ErrorState`(retry), `Skeleton*`, `ForbiddenState` | |
| `PermissionGate` | `<PermissionGate perm="orders.verify">` |
| `ScanInput` | hidden-focus keyboard-wedge capture + camera button (@zxing); beeps `scan-ok/scan-fail` |
| `ShiftBanner` | shows open shift (register, since, expected cash) in POS |
| `PrintMenu` | opens PDF in new tab (`window.open(blobUrl)`), supports A4/thermal choices |
| `OfflineBanner, ConnectionPill, SyncPill, PendingBadge` | offline UX; `PendingBadge` "Pending sync" on rows with `tmp:`/`OFF-` ids |
### 1.7 Validators (Zod, `features/*/schemas.ts`, mirror backend)
`phoneSL` (regex ARCHITECTURE §10, message "Enter a valid Sri Lankan number e.g. 0771234567") · `money` (`/^\d+(\.\d{1,2})?$/`, ≥0) · `qty` (>0, ≤3dp; int if UoM piece) · `sku` (`/^[A-Za-z0-9._-]{2,80}$/`) · `barcode` (Code128 ≤32 chars printable; EAN-13 checksum) · `email` · `password` (≥10, upper, lower, digit) · `name` (1–150 trimmed) · `district` (enum of 25 districts: Ampara, Anuradhapura, Badulla, Batticaloa, Colombo, Galle, Gampaha, Hambantota, Jaffna, Kalutara, Kandy, Kegalle, Kilinochchi, Kurunegala, Mannar, Matale, Matara, Monaragala, Mullaitivu, Nuwara Eliya, Polonnaruwa, Puttalam, Ratnapura, Trincomalee, Vavuniya) · `reason` (≥5 chars) · `futureDateTime`.
### 1.8 Page patterns
**LIST PAGE:** `PageHeader(title, [primary action])` → `FilterBar` → `DataTable` → pagination. States: *loading* = 8 skeleton rows; *empty* = icon + "No X yet" + CTA (or "No results – clear filters"); *error* = ErrorState with retry + request id; *forbidden* = ForbiddenState; *offline* = list from cache where available with "Showing saved data" chip.
**FORM PAGE:** two-column ≥lg (main + sticky summary), single column below; inline errors under fields (red, icon); submit button shows spinner & disables; `beforeunload` guard on dirty; 422 `details` mapped to fields; 409 VERSION_CONFLICT opens "Record changed by someone else – reload" dialog.
**DETAIL PAGE:** header (number, status badge, key actions) + tabs (Overview, History, Notes, Attachments …) + right rail (summary/risk).
```
LIST            ┌ Title ───────────────────────────── [+ Primary] ┐
 (≥lg)          │ [Search…] [Status▾][Courier▾][Dates▾] [Saved▾]   │
                ├──────────────────────────────────────────────────┤
                │ ☐ No.     Customer  Status  Total   …  ⋮         │
                │ rows …                                           │
                └ ◀ 1 2 3 ▶  20/page ─────────────────────────────┘
```

## 2. Page specifications
Legend: **API** = IDs used · **UI** = key components/behavior · **V** = validations · **S** = states beyond pattern.

### 2.1 Auth
| Route | API | UI / V / S |
|---|---|---|
| `/login` | AUTH-01 | Centered card on ink-950 starfield bg; email, password(show/hide), "Forgot password?". V: email, password required. S: invalid creds (generic message), locked (shows retry time), disabled, network error, if `mustChangePassword` → redirect `/profile?force=1`. Redirect to `?next=` after login |
| `/forgot-password` | AUTH-05 | Email only; always shows "If the account exists, an email was sent" |
| `/reset-password?token=` | AUTH-06 | New + confirm password with strength meter; expired token state with link to request again |
| `/profile` | AUTH-04/07/08 | Tabs Profile (name, phone, language), Security (change password). Forced mode hides nav |

### 2.2 Dashboard `/`
API: DSH-01, LD-09, TSK-04. Layout:
```
┌ Greeting · [DateRange: Today ▾]                        [Quick actions ⌄]┐
│ KPI row (operational): New | Awaiting verification | Confirmed | Ready │
│ Dispatched | Delivered | Failed | Returned | Suspicious alerts          │
├ Row 2: Pending COD | Bank transfers awaiting | Low stock | Open leads   │
│        Overdue callbacks | Open shifts | Supplier payables due | POs    │
├ Financial (only if permitted): Total sales | Cash | Bank | COD pending  │
│   Expenses | Product costs | Gross profit | Net profit  + line chart    │
├ Orders by courier (bar) │ Orders by status (donut) │ My follow-ups list  │
└──────────────────────────────────────────────────────────────────────────┘
```
Role variants (render only returned blocks): Admin/Manager full; **Order Checker**: Awaiting verification, Returned for correction, Approved, Rejected, Suspicious alerts, Verification activity; **Data Entry**: Quick actions (Create order, Register customer, Record store sale), My entered orders, Awaiting verification, Returned for correction, Pending offline sync (from Dexie), My follow-up queue. KPI cards link to filtered lists. Filters: Today/Yesterday/This week/This month/Last month/This year/Custom (updates URL & query). S: skeleton cards; per-block error; financial blocks absent (not blurred) when not permitted.

### 2.3 Orders & Leads
| Route | API | UI / V / S |
|---|---|---|
| `/orders` | ORD-01, ORD-21, SF-01..03, CRR-01, ORD-19 | Tab strip by status stage with counts (ORD-21): All · Lead · New · Pending Verification · Returned for Correction · Confirmed · Ready to Dispatch · Dispatched · Delivered · Cancelled · Returns. Filters per ORD-01. Row: order no (mono), customer+phone, status badge, priority icon, courier chip, payment status, total, created by, date, risk badge. Bulk: select → "Book courier (bulk)" (DEL-13), "Print labels" (DEL-11). Type switch **Courier \| Store** (Store → `/store-sales`). Mobile = cards |
| `/orders/new` (also `/leads/new` = same form with Lead toggle on) | ORD-02, ORD-20, CUS-05, RSK-01, VAR-01/02, CRR-01/13/14, ORD-11, ORD-05 | **Fast entry form** (keyboard-first; Tab order = phone → name → address → items). Layout ≥lg: left form, right sticky *Summary*. Sections: ① Customer (PhoneInput first → lookup shows match card "Existing customer: Name · 12 orders · 2 returns" with Use / Create new; never auto-assume) ② Address (saved address select or new; district select) ③ Items (VariantPicker rows: qty stepper, unit price (editable only with `orders.edit_price`, else read-only), discount (only `orders.apply_discount`), line total) with scan input ④ Delivery (courier select default Royal Express [CRR-01 default], delivery charge **checkbox ticked + option select default "Standard Rs. 450"**, unticking = Free (needs perm if option restricted)) ⑤ Payment (method radio Cash/COD/Bank Transfer) ⑥ Priority, notes, assignee. `RiskAlertPanel` appears under customer as soon as phone valid (RSK-01), updates with address. Summary shows live totals via ORD-20 (debounced 400 ms; offline → local compute, flagged "estimate"). **Lead toggle** "This is an unconfirmed lead" reveals Lead source, preferred call time, callback date; minimal required fields (name or phone + 1 item or note). Buttons: *Save as draft (NEW)*, *Submit for verification* (ORD-05), *Quick Confirm* (ORD-11, only if user has all 4 perms; label "Verify & Confirm"), *Save lead*. V: phone valid; name required (non-lead); address line/city/district required (non-lead); items ≥1; qty>0; stock warning inline (LOW_STOCK amber/EXCEEDS red non-blocking until confirm). S: submitting spinner; 409 DUPLICATE_CUSTOMER dialog; offline → saved with `OFF-` ref & Pending badge |
| `/orders/[id]` | ORD-03, ORD-12..18, LD-02..08, PAY-01/02/05, DEL-03/04, DEL-10, RSK-01/02, TSK-02 | Header: order no, status badge, priority, courier chip, **allowedTransitions** action buttons (only valid next actions). Tabs: **Overview** (customer card + risk panel, address, items table, totals, payment panel with record payment/bank-transfer verification state, notes) · **Follow-up** (only leads: status select, callback datepicker, call log table, **Log call** drawer) · **Shipment** (courier, tracking list with SourceTag, label/print, book/manual-dispatch panels) · **Verification** (checker panel: Approve / Reject / Return for correction + notes; history) · **History** (Timeline of status/edit changes with old→new) · **Attachments**. Right rail: Customer history summary, risk, assignment (ORD-18), priority. Action rules in UI mirror API R1–R10; blocked actions show reason |
| `/orders/[id]/edit` | ORD-04 | Same form prefilled; requires reason textarea when status beyond NEW; shows diff preview; version conflict handling |
| `/leads` | LD-01, LD-09, ORD-14, LD-02..08 | **Follow-Up Queue.** Top chips: Overdue(n) · Due today · Due this week · All; status tabs (Open/Follow-Up Required, No Answer, Callback Scheduled, On Hold); filters source/assignee/priority. Row: customer, phone (tap-to-call link `tel:`), source, status, attempts (badge turns amber at max), last outcome, next follow-up (red if overdue), assignee. Row actions: **Log call** (drawer: method, outcome select, note, next follow-up datetime — required when outcome = Callback Requested), **Confirm** (LD-05 dialog: via, note, "submit for verification" checkbox), **Hold** (reason+review date), **Schedule callback**, **Reassign** (LD-07), **Cancel lead** (reason), **Override gate** (Admin only, LD-08, reason). Call-log drawer shows previous attempts timeline (append-only; "Add correction note" instead of edit). Works offline (queued ops, `Pending` chip) |

### 2.4 Customers
| Route | API | UI |
|---|---|---|
| `/customers` | CUS-01, CUS-16 | List; phone search emphasized (autofocus; numeric keyboard on mobile); columns code, name, phone(s), orders count, risk badge, status |
| `/customers/new` | CUS-02, CUS-05 | Form: name, phones, email, notes, first address; duplicate dialog lists matches with "Use existing" / "Create anyway" |
| `/customers/[id]` | CUS-03..15, RSK-01..03, CRD-02 | Tabs: Overview (stats cards, flags list with resolve, notes) · Addresses (CRUD, default) · Orders & returns (CUS-06) · Risk (indicators, reviews timeline, **Record review** form: decision, reason, notes; manual label change with reason for `customers.risk_manage`) · Credit (if enabled). Archive/restore actions |

### 2.5 Store Sales, POS, Shifts, Credit
POS searches and sale validation require both the product and variant to be active and POS-visible. Disabling POS visibility does not archive the product or affect courier-order availability.
| Route | API | UI / V / S |
|---|---|---|
| `/store-sales` | SS-01, SS-07, SS-06 | List with external-ref column; filter by shift, credit, payment status; row → detail |
| `/store-sales/new` (POS) | SS-02, VAR-01/02, SH-01/03/04/06, CUS-05, SS-06, SS-05, CRD-02 | Full-screen POS layout: ① **ShiftBanner** (if no open shift & required → modal "Open shift": register, opening balance (prefilled previous closing; shows difference warning + required note), [SH-03]) ② Left 60%: `ScanInput` (always focused; scan adds/increments; unknown barcode → red toast + sound, never creates) + manual search + product tiles; cart table with qty steppers, price (locked unless perm), discount, remove ③ Right 40%: customer (optional; required for credit), totals, payment split rows (method, amount, reference for transfer), tendered/change calculator for cash, **Credit sale** toggle (only if enabled+perm; shows balance/limit; CREDIT_WARNING dialog), actual sale date (default now; back-date only with perm), external invoice ref (optional, duplicate warning from SS-06), notes ④ Footer: *Pay & Print* (F4), *Hold cart* (local only, F6), *Clear* (F8). Shortcuts: F2 focus scan, F4 pay, Esc close dialogs. After success: receipt preview + print (thermal80/A4). Offline: cart/pay works; invoice shows `OFF-…` until synced. S: insufficient stock dialog (override only if allowed), shift closed (423) → reopen flow |
| `/store-sales/[id]` | SS-03/04/05, RTN-02 | Items, payments, shift, audit; Void (ReasonDialog), Print receipt, Create return |
| `/store-sales/shifts` | SH-02, SH-12, SH-03 | Shift list; **Open shift** button; discrepancy summary strip (shortage/excess/net) if permitted |
| `/store-sales/shifts/[id]` | SH-05..11 | Live summary card: Opening + Cash sales + Cash-in − Refunds − Cash-out − Deposits = **Expected cash** (equation layout); non-cash sales listed separately; movements table; actions *Cash in / Cash out / Bank deposit* (drawer: amount, reason, note, receipt upload; deposit requires bank ref+date); **Close shift** wizard: count cash (optional denomination grid when enabled; running total) → shows expected vs counted vs discrepancy (red/green) → reason textarea required if ≠0 → submit; if over tolerance shows "Needs manager review". Review panel for `pos.review_discrepancy`. Print Z-report (SH-10). Closed = read-only banner; adjustments (SH-11) for authorized |
| `/store-sales/credit`, `/store-sales/credit/[customerId]` | CRD-01..06 | Receivables list with aging chips; detail ledger; actions Receive payment (method, amount; cash requires open shift), Set limit, Write-off (ReasonDialog) |
| `/store-sales/visits` | SS-08/09 | Simple log + add visit drawer |

### 2.6 Delivery Management
| Route | API | UI / S |
|---|---|---|
| `/deliveries` | DEL-01, DEL-14, DEL-13, DEL-11, CRR-01 | Summary tiles (DEL-14) act as filters: Awaiting dispatch, Booked, Dispatched (Manual), In transit, At hub, Out for delivery, Delivered, Failed, Returned. Extra filters: **Courier, Integration type (API/Manual), Tracking source**. Columns: order no, customer/phone, courier chip, waybill / tracking ref (mono; manual refs show "Manually entered" tag), status, **SourceTag of last update**, COD amount & settlement, dates. Row actions: Book / Dispatch manually / Print label / Sync tracking / Update status. Booking states: QUEUED/SUBMITTED show spinner chip "Booking…" (poll 3 s); FAILED shows red chip + Retry (DEL-09). Bulk: select Awaiting dispatch rows → Book (API) |
| `/deliveries/[id]` | DEL-02..12, DEL-15, COD-02 | Left: parcel/recipient/COD; centre: **tracking timeline** (each entry: status, time, SourceTag, actor for manual, evidence attachment, unmapped statuses flagged "Unmapped – raw: …"); right: actions — API courier: Sync now, Print official label, Cancel booking, booking attempts table; Manual courier: Edit tracking ref (dup-check DEL-15 inline), **Update status** drawer (status select, note, occurredAt, location, failure reason required for Failed, evidence upload), Print generated label (template select A4/A5/A6/thermal), open public tracking (URL template). COD panel (expected/collected/settled/outstanding/discrepancy) |
| Dispatch modal (from order or list) | DEL-03 / DEL-04 | Courier select (default Royal Express). If API courier: shows parcel description/count/instructions + confirm text "Book with <courier>" → 202 → shows booking progress. If Manual courier: tracking reference (optional), courier charge, parcel description, dispatch date → "Mark as dispatched (manual)"; info note "Not confirmed by the courier" |
| `/deliveries/labels` | DEL-11, DEL-10 | Batch print: select shipments (filter), choose format/template, preview, print/download; shows skipped (no label) list |

### 2.7 Returns
| Route | API | UI / V / S |
|---|---|---|
| `/returns` | RTN-01, RTN-08 | List; chips by status (Pending inspection, Inspected, Refund pending, Completed, Cancelled); filters reason, courier, source (Courier/Store), dates; row → detail |
| `/returns/new` | RTN-02, ORD-01, SS-01 | Step 1 find order/store sale (search order no., waybill, phone, invoice). Step 2 items grid (qty ≤ remaining returnable), reason (bootstrap `returnReasons`), initiated by, notes, attachments (FILE-01). V: ≥1 item, qty>0 ≤ remaining, reason required. Prefill via `?orderId=` / `?storeSaleId=` |
| `/returns/[id]` | RTN-03..07 | Items table with **Condition** select (Resellable / Damaged / Defective / Pending inspection / Not suitable for resale) and **Restock qty** (enabled only for Resellable, ≤ qty). Banner: "Stock is added only after inspection." Buttons: *Complete inspection* (RTN-05, needs `returns.inspect`), *Record refund* (RTN-06 dialog: amount, method, reference), *Cancel return* (ReasonDialog). Shows financial impact, waybill, courier, timeline |

### 2.8 Products & Inventory
| Route | API | UI / V / S |
|---|---|---|
| `/products` | PRD-01, PRD-15, IMP-01 | Columns: image, name, Type badge (Simple/Variable), category, #variants, total stock, price range, low-stock icon, status; cost column only with `products.view_cost`; actions: New product, Import (→ `/settings/imports?type=PRODUCTS`), Export, bulk "Print barcode labels" |
| `/products/new`, `/products/[id]` | PRD-02..14, VAR-01, BC-01, BC-02, SUP-01 | See wireframe below. V: name, baseSku (sku regex, unique), ≥1 variant, each variant: unique SKU, price ≥0, cost ≥0 (cost fields hidden/disabled without `products.update_cost`), minStock ≥0, barcode valid/unique (Code128 or EAN-13 checksum). Variable: every variant must have a value for each chosen attribute; duplicate combination blocked; removing combinations allowed before save. S: generating >100 combos shows confirm; SKU collision rows flagged red (`skuExists`) and must be edited; 409 DUPLICATE_BARCODE inline |
```
Type  (●) Simple  ( ) Variable     Name* [______]  Base SKU* [____]  Category▾  Unit▾  Supplier▾
── SIMPLE ─────────────────────────────────────────────────────────────────────────────
SKU*[__] Barcode[__][Generate] Cost*[__] Price*[__] Min stock*[__] Opening stock[__]
── VARIABLE ───────────────────────────────────────────────────────────────────────────
Attributes: [Size ☑] [Color ☑] [Weight ☐] [+ new attribute value → Settings]
 Size:  ☑S ☑M ☑L ☐XL     Color: ☑Red ☑Blue
 [Generate variants ▸]  (PRD-07)         Bulk: Cost[__] Price[__] Min[__] [Apply to selected]
 ☑ | Variant     | SKU (editable)  | Barcode      | Cost | Price | Min | Opening | ⋮
 ☑ | Red / S     | SHIRT-RED-S     | [Generate]   | 800  | 1500  | 5   | 10      | remove
 …                                                                [+ Add single variant]
[Cancel]                                                          [Save product]
```
Detail tabs: **Variants** (inline edit via PRD-09/PRD-12; stock read-only with link to movements; archive/restore PRD-10/11; barcode generate/edit; print label) · **History** (PRD-14) · **Settings** (Convert Simple↔Variable PRD-13 with explanation dialog; archive PRD-05).
| `/products/labels` | BC-04, BC-05, VAR-01, bootstrap `labelTemplates` | Select template (thermal roll or A4 grid), add variants with quantity (or `?grnId=` prefills accepted qty → BC-05), **A4 start-position grid picker** (to reuse partly-used sheets), live PDF preview, Print/Download, "Reprint" checkbox. Items lacking barcode show "Generate barcode" action (BC-01) or "auto-generate" toggle |
| `/inventory` | INV-01, INV-07, INV-08 | Stock table with per-variant current/reserved/available/min, low-stock filter chip; **Valuation** tab only with `inventory.valuation` |
| `/inventory/movements` | INV-02 | Filterable ledger; reference column deep-links to order/GRN/sale |
| `/inventory/adjustments` | INV-03..06 | "New adjustment" drawer (variant picker, type, signed quantity, reason ≥5 chars); pending list with Approve/Reject for `inventory.approve_adjustment`; note when approval required |

### 2.9 Suppliers & Purchasing
| Route | API | UI |
|---|---|---|
| `/purchasing/suppliers` | SUP-01..06 | List (code, name, contact, terms, outstanding if permitted, status); New supplier drawer: name*, contact, phones (phoneSL), email, address, payment terms (bootstrap `paymentTerms`), bank block (only `suppliers.view_bank`), opening balance, notes |
| `/purchasing/suppliers/[id]` | SUP-03, SUP-04, SUP-07, SUP-08, PO-01, GRN-01, SPAY-02 | Tabs: Profile · Products (variant mapping, last cost) · Purchases (POs + GRNs) · **Payments & Balance** (ledger, aging, statement export PDF/XLSX, Record payment) · Notes/attachments |
| `/purchasing/orders` | PO-01 | Status chips Draft…Cancelled; overdue badge when `expectedDate` passed and not fully received |
| `/purchasing/orders/new`, `/purchasing/orders/[id]` | PO-02..11, SUP-01, VAR-01 (`supplierId`) | Form: supplier*, order date, expected date, items grid (VariantPicker, ordered qty>0, expected unit cost, discount, line total), delivery/other charges, discount, internal notes vs **supplier notes (printed)**, totals. Status stepper `Draft→Pending approval→Approved→Sent→Partially received→Fully received→Closed`. Buttons by state/permission: Save draft, Submit (PO-05), Approve (PO-06), Mark sent (PO-07), **PDF/Print** (PO-10), Cancel, Close, **Receive goods** → `/purchasing/grns/new?poId=`. Approved+ locks fields; editing needs reason (PO-04). Monetary fields hidden without financial perms |
| `/purchasing/grns` | GRN-01 | List; status DRAFT/POSTED/REVERSED |
| `/purchasing/grns/new`, `/purchasing/grns/[id]` | GRN-02..08, PO-11, SUP-01, VAR-01, bootstrap `paymentMethods` | See wireframe. Over-receipt flagged amber; cost variance red (higher)/green (lower). **Post** dialog: "Posting increases stock and updates product cost. Posted GRNs can't be edited — only reversed." After post: buttons *Print barcode labels* (→ `/products/labels?grnId=`), *PDF*, *Record supplier payment*. DRAFT may be saved offline |
```
GRN  Supplier* [▾]  PO [GT-PO-000012 ▾ optional]  Received date* [  ]  Supplier inv# [ ]  Delivery note# [ ]
Item          Ordered  Prev.recv  Received* Rejected  Accepted  Unit cost*  Exp. cost  Var.   Line total
Shirt Red/S   20       10         10        1         9         800.00      780.00     ▲20.00  7,200.00
…
Landed costs (if enabled): [description][amount][☐ payable to supplier][method]   [+ add]
Allocation: (●) by value ( ) by quantity           Items 7,200.00 | Landed 0.00 | Payable 7,200.00
[Save draft]                                                                         [Post GRN]
```
| `/purchasing/returns` | SRT-01..03 | List + "New supplier return" drawer (supplier, optional GRN, items, qty ≤ stock, reason) |
| `/purchasing/payments` | SPAY-01..04 | List; **Record payment** dialog: supplier, date, amount, method, reference, receipt upload, allocation grid of outstanding GRNs (auto "oldest first" button; remainder shown as advance); cash on drawer requires open shift (inline notice) |
| `/purchasing/payables` | SPAY-05 | Aging bar chart (current/1–30/31–60/61–90/90+), table per supplier with overdue highlight |

### 2.10 Accounts & Expenses
| Route | API | UI / V / S |
|---|---|---|
| `/accounts/expenses` | EXP-01..08, FILE-01, bootstrap `expenseCategories` | List with approval chips; New/Edit drawer: date*, category* (system categories hidden), description*, amount>0*, method*, receipt, notes. Info banner on category "Delivery expenses": "Courier charges are recorded automatically from shipments — don't re-enter." Cash-drawer method requires open shift (inline error 409/423 mapped). Approve/Reject for `expenses.approve` |
| `/accounts/payments` | PAY-01, PAY-03, PAY-04 | Default tab **Awaiting confirmation** (bank transfers): receipt thumbnail, reference, date, amount, order link; **Confirm** / **Reject (reason)** buttons; second tab All payments; refund records shown OUT |
| `/accounts/cod` | COD-01..08 | Tiles (expected/collected/settled/outstanding/discrepancy); table by courier/status; **Reconcile** drawer: courier select, settlement ref, date, lines (waybill/order + amount) or **CSV upload** with preview table (rows OK/UNMATCHED/DUPLICATE, COD-05) then commit; per-row manual collected edit (COD-03); "Sync now" visible only for couriers with `codSettlement` capability; discrepancy rows red with notes |
| `/accounts/periods` | PER-01..03 | Month list with day drill-down; Close (confirm lists what will lock; blocked with open shifts) / Reopen (reason). Closed rows show lock icon |
| `/accounts/cash-summary` | ACC-01 | Date + register selectors; cards (cash sales, order cash, expenses, deposits, refunds), shift table with discrepancy, "differences requiring review" count |

### 2.11 Reports `/reports`, `/reports/[key]`
`/reports` (RPT-01): cards grouped by category (Operational, Sales, Deliveries, Inventory, Procurement, Finance 🔒, Staff). `/reports/[key]` (RPT-02): left param panel (date range + report-specific params from catalog), results table with sticky totals row, chart above for `sales_performance`, `profit_loss`, `leads`, `courier_performance`; **Export** buttons PDF / Excel / CSV only if `reports.export`; P&L rendered as statement (indented lines: Gross sales, Discounts, Net sales, COGS, Gross profit, Delivery income, Courier costs, Delivery margin, Operating expenses by category, Inventory write-offs, Bad debt, Cash variance, **Net profit** bold). S: empty = "No data for selected period"; large exports show "Preparing file…".

### 2.12 Staff & Roles
| Route | API | UI |
|---|---|---|
| `/staff` | USR-01, USR-05, USR-06 | List (name, email, role, status, last login); filters role/status |
| `/staff/new`, `/staff/[id]` | USR-02..08, ROL-01, USR-09, AUD-05 | Form: name, email, phone, role select, password (+Generate), force-change toggle. Actions: Deactivate/Activate, Reset password, Revoke sessions, tab *Activity* (AUD-05) and *Login history* |
| `/staff/roles` | ROL-01, ROL-02, ROL-06 | Role cards with user count; create (optionally copy from role); system roles lock icon |
| `/staff/roles/[id]` | ROL-03, ROL-05, ROL-07 | **Permission matrix**: rows = modules, columns = View · Create · Update · Approve/Verify/Confirm · Reject · Archive/Delete · Export · Print · Manage-settings · Special (each cell = a permission key; unavailable cells blank; financial keys marked ₨). Bulk row/column toggles; sticky save bar with diff count; Administrator role read-only; warning when editing own role |

### 2.13 System Settings
Courier sticker-batch settings show range readiness and manage sequential ranges per courier; assigned numbers are retained when a range is deactivated. API-courier A4/A6 labels use the carrier PDF, while the explicit 100×150 mm thermal format is an internal Gagana Tharu label, not a carrier-issued waybill.
| Route | API | UI |
|---|---|---|
| `/settings` | – | Grid of sections: Business · Numbering · Workflow & Leads · Inventory & Costing · Risk thresholds · Payment methods · Delivery charges · Discounts · Order statuses · Risk labels · Lead sources · Follow-up statuses · Call outcomes · Expense categories · Return reasons · Cash-out reasons · Payment terms · Registers & POS · Credit · Product categories · Attributes · Barcode & SKU · Label templates · **Couriers** · Notifications · Backups · Imports · Change history |
| `/settings/[section]` | SET-01..06, SET-`<slug>`, NTF-05 | Singleton sections (system keys) = form with grouped fields; list sections = table with drag-to-reorder, edit drawer (fields per API §16), active toggle, set-default star, system rows locked. Right panel "History" (SET-03 filtered). Saving shows "Changes apply to new records only; historical records are unchanged." After save invalidate `reference-data` query (re-fetch SYNC-01) |
| `/settings/couriers` | CRR-01..07, CRR-12 | List cards/table: name, **API / Manual** chip, active toggle, default star, capabilities icons (Booking, Label, Tracking, COD). **Add courier** wizard: ① name, code, integration type ② API: connector select (CRR-12) + credentials form (write-only; shows "Credentials saved ✓" afterwards, never values) + **Test connection** (CRR-09); Manual: tracking URL template with `{ref}` hint, label template select ③ COD support, default charge/rate notes, coverage notes |
| `/settings/couriers/[id]` | CRR-03, CRR-04, CRR-08..11, CRR-13 | Tabs: General · Credentials (API) · **Status mapping** (table: courier status ↔ Gagana status select; unmapped rows highlighted with occurrence count; save CRR-11) · Labels (template select + sample preview) · Test & notes |
| `/settings/backups` | BKP-01..04 | Backup list (status, size, class daily/monthly, restore-tested badge), Run now, Download (signed URL), Mark restore tested; retention info |
| `/settings/imports` | IMP-01..05 | Wizard: choose type → upload CSV/XLSX → validation report (table of line/field/message/duplicate-of; counts) → Commit (with "skip invalid rows" checkbox) → result; template download |

### 2.14 Activity, Notifications, Tasks, Sync center
| Route | API | UI |
|---|---|---|
| `/activity` | AUD-01, AUD-02 | Filterable log table; row opens drawer with before/after JSON diff (masked sensitive keys) |
| `/activity/daily-summary` | AUD-03 | Date picker; per-employee table (orders entered, verified, rejected, store sales, returns, stock adjustments, expenses, leads, calls) + important changes list |
| `/activity/login-history` | AUD-04 | Table user/time/success/IP/logout reason |
| `/notifications` | NTF-01..04 | Grouped by day, unread highlighted, click → entity URL; mark all read |
| `/tasks` | TSK-01..04, TSK-02, USR-09 | My tasks / assigned by me; create task drawer (type, entity link, assignee, due, note) |
| `/sync` | SYNC-03..07 | **Sync center** tabs: Pending (local queue, from Dexie) · Failed (retry/view payload; never delete) · Conflicts (side-by-side server vs client, resolve KEEP_SERVER / APPLY_CLIENT / MERGED) · Completed (24 h). Header shows online status, last sync time, "Sync now" |

## 3. Offline UX specification
| Capability | Offline behavior | Visual |
|---|---|---|
| Customers, Orders, Leads, Call logs, Follow-up updates, Notes | Saved to Dexie + `syncQueue`; temp id `tmp:<uuid>`; ref shown `OFF-XXXXXXXX` | `PendingBadge` "Pending sync" (purple) on rows/cards |
| Store sales + barcode scan | Full POS works against cached variants/prices/stock; receipt shows `OFF-` invoice until synced; negative stock allowed locally (flagged) | Purple strip "Offline sale – syncs automatically" |
| Shift open / cash movement / close | Queued; expected cash computed locally from local data (labelled "estimate") | Pending badge on shift |
| Manual courier dispatch, manual tracking ref | Queued | Pending badge; label printing works (generated client-side? **No** — label PDFs need server; show "Print available after sync" and allow browser-print of a simple HTML fallback of the label) |
| GRN draft, expense, payment record | Queued as drafts | Pending badge |
| API courier booking | Request queued as `ORDER_BOOKING_REQUEST`; status "Booking requested (pending sync)" — **never** "Booked" | Purple chip |
| Live risk check | Uses cached customers/history; banner "Risk data may be outdated"; re-checked server-side on sync/booking | Amber banner in RiskAlertPanel |
| Disabled offline | Verify bank payment, COD sync, tracking sync, label download of official labels, reports, PO PDF, settings writes, user admin | Buttons disabled + tooltip "Requires internet" |
**Sync status per record:** Pending → Syncing (spinner) → Synced (green check, fades) / Failed (red, "Needs attention" → /sync) / Conflict (amber). Header SyncPill shows counts `⟳ 3 pending · ⚠ 1 failed`. Logout with non-empty queue warns and keeps queue (tagged to user). Offline max age exceeded (72 h) → read-only lock screen "Connect to the internet to continue".

## 4. Interaction, accessibility, i18n
- **Keyboard:** global `Ctrl/⌘+K` search; forms Tab order top→bottom; `Enter` submits single-line forms; `Ctrl+Enter` submits long forms; POS F2/F4/F6/F8/Esc; table row focus with arrow keys; dialogs trap focus, Esc closes.
- **Accessibility:** WCAG 2.1 AA; labels on all inputs; aria-live for toasts & sync status; status never color-only; min 44 px targets; visible focus ring; semantic tables with `scope`.
- **i18n:** all strings via `next-intl` keys (`messages/en.json` complete; `si.json`,`ta.json` stubs copy English); date `dd MMM yyyy`, time 12 h; money `Rs. 1,234.50`; locale switch in profile; fonts cover Sinhala/Tamil.
- **Confirmations:** destructive/financially significant actions (cancel, void, post GRN, close shift, close period, reverse) always use `ConfirmDialog` or `ReasonDialog`.
- **Print:** PDFs open in new tab via signed blob; thermal receipts 80 mm width CSS fallback `@media print`.

## 5. Reference data rule + API addenda (apply to `/docs/API_SPEC.md`)
Dropdown/reference data for pickers (payment methods, delivery charges, couriers, lead sources, follow-up statuses, call outcomes, risk labels, statuses, categories, attributes, registers, cash-out reasons, label templates, expense categories, return reasons, payment terms, discount presets, districts) MUST come from `SYNC-01` (auth-only), cached in React Query key `['reference-data']` + Dexie, **not** from `/settings/*` (those need `settings.view`). Settings pages use `SET-*`.
**Add these to API_SPEC.md:**
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| USR-09 | GET /users/lookup | auth | `q?` | `{id,fullName,roleName}[]` (active users only) | For assignee/reassign/task pickers; no email/phone |
| SYNC-01 (extend) | GET /sync/bootstrap | auth | | add keys: `expenseCategories, returnReasons, paymentTerms, discountPresets, branches` | Non-system inactive rows excluded |
| DSH-01 (extend) | GET /dashboard | | | `operational.verificationActivity:{approved,rejected,returnedForCorrection,byUser?:[]}` | Order Checker dashboard |
| DEL-01 (note) | | | | Rows with filter AWAITING_DISPATCH are **orders without shipment** (`shipmentId=null`); UI shows Dispatch button, not tracking | |

## 6. UI ↔ API coverage check (coding agent must verify in Phase 4)
Every API ID in API_SPEC.md is consumed by at least one component above except: AUTH-02 (client refresh), HLT-01/02 (connectivity), WH-01 (courier webhook, server-only), SYNC-02 (background), FILE-02/03 (via FileUploader/attachment links), BKP-03 (download button), SET-`<slug>` (settings pages). Any API without a UI consumer or UI element without an API ID is a defect to report in TASKS.md as a new task.