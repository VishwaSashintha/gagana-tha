# API SPEC — base `/api/v1`. JSON UTF-8. Swagger at `/api/docs`, JSON `/api/docs-json`.

## 0. Conventions
- **Success:** `{ "success": true, "data": <T>, "meta"?: {page,limit,total,totalPages} }`. **Error:** `{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [{"field":"phonePrimary","message":"..."}], "requestId": "uuid" } }`.
- **Codes:** 200 OK · 201 created · 202 accepted (queued) · 204 no body · 400 BAD_REQUEST · 401 UNAUTHENTICATED/TOKEN_EXPIRED · 403 FORBIDDEN/SELF_APPROVAL_NOT_ALLOWED · 404 NOT_FOUND · 409 CONFLICT/VERSION_CONFLICT/INSUFFICIENT_STOCK/DUPLICATE_BOOKING/LEAD_NOT_CONFIRMED/INVALID_TRANSITION/DUPLICATE_RECORD · 413 FILE_TOO_LARGE · 415 UNSUPPORTED_FILE · 422 VALIDATION_ERROR/INVALID_PHONE · 423 PERIOD_CLOSED/SHIFT_CLOSED · 429 RATE_LIMITED · 502 COURIER_ERROR · 503 COURIER_UNAVAILABLE.
- **Headers:** cookies `gt_at`,`gt_rt`,`gt_csrf`; mutating requests `X-CSRF-Token`; optional `Idempotency-Key: <uuid>` on POST create endpoints; `X-Request-Id` returned.
- **Types:** `Money` = string `"1234.50"` (2dp, ≥0 unless stated). `Qty` = number (≤3dp). `UUID`, `Date`=`YYYY-MM-DD`, `DateTime`=ISO-8601 UTC. camelCase keys.
- **List query (all GET lists):** `page=1&limit=20(max100)&sort=field:asc|desc&q=text`. Date filters `from`,`to` inclusive Asia/Colombo.
- **Entity DTO rule:** table columns camelCased; each FK gives `xId` and expanded `x:{id,name|code}` where useful; fields restricted by permission are **omitted** (e.g. `costPrice` without `products.view_cost`).
- **Perm column:** all listed keys required; `A|B` = any. Every route also requires authentication unless "public". Backend must enforce; UI hiding is not security.
- **Audit:** every mutating endpoint writes `audit_logs` (action = `<entity>.<verb>`, before/after).
- **Period lock:** endpoints marked 🔒 call PeriodGuard on the effective business date; closed ⇒ 423 unless override (`periodOverrideReason` body field + `accounts.reopen_period`).

## 1. Shared DTOs
```ts
Page<T>={items:T[]}  // with meta
Ref={id:UUID;name:string;code?:string}
UserDto={id,fullName,email,phone?,roleId,role:Ref,isActive,mustChangePassword,lastLoginAt?,locale,createdAt}
CustomerDto={id,customerCode,fullName,phonePrimary,phoneSecondary?,email?,status,riskLabelId,riskLabel:Ref&{severity,color},notes?,flags:FlagDto[],defaultAddress?:AddressDto,stats?:CustomerStats,version,createdAt,updatedAt}
AddressDto={id,label?,addressLine,city,district,postalCode?,instructions?,isDefault}
CustomerStats={totalOrders,delivered,cancelled,failedDeliveries,returned,lastOrderAt?,totalDeliveredValue?:Money /*requires orders view + accounts.financial*/}
RiskCheckResult={suggestedLabel:'NORMAL'|'REVIEW_REQUIRED'|'SUSPICIOUS'|'RESTRICTED',currentLabel?:Ref,indicators:{code:string,severity:'INFO'|'WARN'|'HIGH',message:string,count?:number}[],matches:{customerId,customerCode,fullName,phone,matchedOn:'PHONE_PRIMARY'|'PHONE_SECONDARY'|'ADDRESS'|'NAME_SIMILAR',riskLabel:Ref}[],latestReview?:{decision,reason,reviewedBy,reviewedAt}}
OrderItemInput={variantId:UUID,quantity:Qty(>0),unitPrice?:Money /*needs orders.edit_price if ≠ variant price*/,discount?:Money /*needs orders.apply_discount*/}
OrderCreate={isLead?:bool,leadSourceId?,preferredCallTime?,customerId?|customer?:{fullName,phonePrimary,phoneSecondary?},addressId?|address?:{addressLine,city,district,postalCode?,instructions?,saveToCustomer?:bool},courierId?,items:OrderItemInput[],orderDiscount?:Money,deliveryChargeOptionId?:UUID|null /*null=0*/,paymentMethodId,priority?,internalNotes?,assignedTo?,callbackAt?,clientUuid?:UUID}
OrderDto={id,orderNumber,status:{code,label,color},priority,orderDate,isLead,customerId,customer:Ref,customerName,phonePrimary,phoneSecondary?,address:{addressLine,city,district,postalCode?,instructions?},leadSource?:Ref,followupStatus?:{code,label},callbackAt?,holdReason?,holdReviewDate?,nextFollowupAt?,callAttemptCount,confirmationRecorded,gateOverridden:bool,courier?:Ref&{integrationType},items:OrderItemDto[],subtotal,discountTotal,orderDiscount,deliveryChargeOption?:Ref&{amount},deliveryChargeAmount,taxTotal,total,paymentMethod:Ref&{kind},paymentStatus,codAmount,paidAmount,assignedTo?:Ref,createdBy:Ref,verifiedBy?:Ref,riskLabel:Ref,shipment?:ShipmentSummary,invoiceNumber?,internalNotes?,attachments:AttachmentDto[],allowedTransitions:string[],version,createdAt,updatedAt}
OrderItemDto={id,variantId,sku,productName,variantLabel?,quantity,unitPrice,discount,lineTotal,unitCost?:Money /*products.view_cost*/}
TotalsPreview={subtotal,discountTotal,deliveryChargeAmount,taxTotal,total,codAmount,lines:{variantId,unitPrice,lineTotal,available:Qty,warning?:'LOW_STOCK'|'EXCEEDS_STOCK'}[]}
VariantDto={id,productId,productName,sku,barcode?,label?,attributes:{attribute:Ref,value:Ref}[],costPrice?:Money,sellingPrice,minStock,currentStock,reservedStock,availableStock,imageUrl?,showInPos,status,isLowStock}
ProductDto={id,name,productType,baseSku,category?:Ref,description?,imageUrl?,unitOfMeasure,defaultSupplier?:Ref,status,showInPos,attributes:{attribute:Ref,values:Ref[]}[],variants:VariantDto[],version}
ShipmentSummary={id,courier:Ref&{integrationType},dispatchType,bookingStatus,waybillNumber?,waybillSource?,shipmentStatus?,courierCharge?,trackingUrl?}
ShipmentDto=ShipmentSummary&{orderId,orderNumber,customerName,phone,address,codAmount,bookedAt?,dispatchedAt?,failureReason?,deliveryFailureReason?,attemptCount,hasLabel,tracking:TrackingEntryDto[],codRecord?:CodDto}
TrackingEntryDto={id,rawStatus?,statusCode?,statusLabel?,source:'API'|'MANUAL'|'SYSTEM',occurredAt,recordedAt,recordedBy?:Ref,location?,note?,isMapped,attachments:AttachmentDto[]}
PaymentDto={id,payableType,payableId,direction,method:Ref&{kind},amount,status,transferReference?,transferDate?,receivedAt?,verifiedBy?:Ref,verifiedAt?,verificationNote?,attachments:AttachmentDto[],notes?}
CodDto={id,orderId,orderNumber,courier?:Ref,waybillNumber?,expectedAmount,collectedAmount,courierCollectionStatus,settlementStatus,settlementDate?,settledAmount,outstandingAmount,discrepancyAmount,notes?}
ShiftDto={id,register:Ref,status,openedBy:Ref,openedAt,openingBalance,previousClosingBalance?,openingDifference?,closedBy?:Ref,closedAt?,countedCash?,expectedCash,cashSales,nonCashSales:{method:Ref,amount:Money}[],cashRefunds,cashIn,cashOut,bankDeposits,discrepancy?,discrepancyReason?,reviewStatus,denominations?,saleCount}
AttachmentDto={id,fileName,mime,sizeBytes,kind?,uploadedBy:Ref,uploadedAt}
```
**Money/stock calc (authoritative, server):** `line = qty×unitPrice − lineDiscount`; `subtotal = Σ qty×unitPrice`; `discountTotal = Σ lineDiscount + orderDiscount`; `taxTotal` = 0 unless `tax.enabled` (exclusive: `(subtotal−discountTotal)×rate`; inclusive: extract); `total = subtotal − discountTotal + deliveryChargeAmount + taxTotal` (never <0). `deliveryChargeAmount` = snapshot of selected option amount (null ⇒ 0; unticked). `codAmount` = if method.kind=COD: `total − Σ confirmed IN payments`, else 0. Quantity must be integer unless variant `unitOfMeasure ∉ {piece,pack,box,pair}`.

## 2. AUTH
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| AUTH-01 | POST /auth/login (public) | – | `{email,password}` | `{user:UserDto,permissions:string[],csrfToken,settings:{idleTimeoutMinutes,offlineMaxHours}}` + cookies | `email` is a login identifier; the configured local seed administrator may use a non-email username. Staff account creation still requires a valid email. 401 INVALID_CREDENTIALS (generic msg); lock after 5 fails 15 min → 423 ACCOUNT_LOCKED; inactive → 403 ACCOUNT_DISABLED; writes login_history |
| AUTH-02 | POST /auth/refresh (public, cookie) | – | – | `{csrfToken}` + rotated cookies | Reuse of revoked refresh → revoke family, 401 |
| AUTH-03 | POST /auth/logout | auth | – | 204 | Revoke session, clear cookies, login_history.logged_out_at |
| AUTH-04 | GET /auth/me | auth | – | `{user,permissions,settings}` | |
| AUTH-05 | POST /auth/forgot-password (public) | – | `{email}` | 200 always | Rate-limit 5/h/IP; email token link `APP_URL/reset-password?token=` |
| AUTH-06 | POST /auth/reset-password (public) | – | `{token,newPassword}` | 204 | Password policy: ≥10 chars, upper, lower, digit; revoke all sessions |
| AUTH-07 | POST /auth/change-password | auth | `{currentPassword,newPassword}` | 204 | Clears `mustChangePassword` |
| AUTH-08 | PATCH /auth/me | auth | `{fullName?,phone?,locale?}` | UserDto | |

## 3. STAFF, ROLES
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| USR-01 | GET /users | staff.view | q,roleId,isActive | Page<UserDto> | |
| USR-02 | POST /users | staff.create | `{fullName,email,phone?,roleId,password,mustChangePassword?=true}` | UserDto | Email unique (409 DUPLICATE_RECORD); only Administrator may assign Administrator role |
| USR-03 | GET /users/:id | staff.view | | UserDto | |
| USR-04 | PATCH /users/:id | staff.update | `{fullName?,phone?,roleId?,version}` | UserDto | Role change bumps tokenVersion; cannot change own role; last active Administrator cannot be demoted |
| USR-05 | POST /users/:id/deactivate | staff.deactivate | `{reason?}` | UserDto | Revoke sessions; cannot deactivate self or last Administrator |
| USR-06 | POST /users/:id/activate | staff.deactivate | | UserDto | |
| USR-07 | POST /users/:id/reset-password | staff.update | `{newPassword}` | 204 | Sets mustChangePassword=true, revokes sessions |
| USR-08 | POST /users/:id/revoke-sessions | staff.update | | 204 | |
| USR-09 | GET /users/lookup | auth | `q?` | `{id,fullName,roleName}[]` (active users only) | For assignee/reassign/task pickers; no email/phone |
| ROL-01 | GET /roles | staff.view|staff.roles | | `{id,name,description,isSystem,userCount}[]` | |
| ROL-02 | POST /roles | staff.roles | `{name,description?,copyFromRoleId?}` | RoleDto | |
| ROL-03 | GET /roles/:id | staff.roles | | `{...role,permissionKeys:string[]}` | |
| ROL-04 | PATCH /roles/:id | staff.roles | `{name?,description?}` | RoleDto | System role names immutable |
| ROL-05 | PUT /roles/:id/permissions | staff.roles | `{permissionKeys:string[]}` | `{permissionKeys}` | Administrator role immutable (400); bumps tokenVersion of role users; audited with diff |
| ROL-06 | DELETE /roles/:id | staff.roles | | 204 | 409 if system or has users |
| ROL-07 | GET /permissions | staff.roles | | `{key,module,action,description,isFinancial}[]` grouped by module | |

## 4. CUSTOMERS & RISK
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| CUS-01 | GET /customers | customers.view | q (phone/name/code/order no./address text), riskLabelId, status, hasFlags | Page<CustomerDto> | Phone q normalized; search covers phone1/2, name (trigram), customerCode, previous order number, address |
| CUS-02 | POST /customers | customers.create | `{fullName,phonePrimary,phoneSecondary?,email?,notes?,addresses?:AddressInput[],clientUuid?,confirmDuplicate?:bool}` | CustomerDto | If any phone matches existing customers and `confirmDuplicate!=true` → 409 `DUPLICATE_CUSTOMER` with `details.matches` (never auto-merge). Default risk label NORMAL |
| CUS-03 | GET /customers/:id | customers.view | | CustomerDto(with stats, flags, addresses) | |
| CUS-04 | PATCH /customers/:id | customers.update | `{fullName?,phonePrimary?,phoneSecondary?,email?,notes?,version}` | CustomerDto | Phone change audited |
| CUS-05 | GET /customers/lookup | customers.view|orders.create|leads.create | `phone` (req) , `name?` | `{matches:RiskCheckResult['matches']}` | Exact match on normalized phone1/phone2 first; fast (<150 ms) |
| CUS-06 | GET /customers/:id/history | customers.view | page | `{stats:CustomerStats,orders:{id,orderNumber,orderDate,status,total?,paymentMethod,courier?,outcome}[],returns:[...],callSummary:{attempts,unanswered}}` | `total` omitted unless `accounts.financial` |
| CUS-07 | GET /customers/:id/addresses | customers.view | | AddressDto[] | |
| CUS-08 | POST /customers/:id/addresses | customers.update | AddressInput `{label?,addressLine,city,district,postalCode?,instructions?,isDefault?}` | AddressDto | district ∈ SL districts; first address becomes default |
| CUS-09 | PATCH /customers/:id/addresses/:aid | customers.update | partial AddressInput | AddressDto | |
| CUS-10 | DELETE /customers/:id/addresses/:aid | customers.update | | 204 (soft) | |
| CUS-11 | POST /customers/:id/flags | customers.flag | `{flagType,note?}` | FlagDto | |
| CUS-12 | POST /customers/:id/flags/:flagId/resolve | customers.flag | `{note?}` | FlagDto | History kept |
| CUS-13 | PUT /customers/:id/risk-label | customers.risk_manage | `{riskLabelId,reason}` | CustomerDto | reason required; writes label history; never automatic |
| CUS-14 | POST /customers/:id/archive | customers.archive | `{reason?}` | 204 | |
| CUS-15 | POST /customers/:id/restore | customers.archive | | CustomerDto | |
| CUS-16 | GET /customers/export | customers.export | filters + `format=csv|xlsx` | file | |
| RSK-01 | GET /risk/check | orders.create|leads.create|customers.view|orders.verify | `phone?,customerId?,addressLine?,city?` (≥1) | RiskCheckResult | See risk rules below |
| RSK-02 | POST /customers/:id/risk-reviews | customers.risk_review | `{decision,reason,notes?,orderId?}` | ReviewDto | reason mandatory; decision in {PROCEED,DO_NOT_PROCEED,REQUEST_CONFIRMATION,REFER_TO_MANAGEMENT,MARK_REVIEWED}; stores indicator snapshot; REFER_TO_MANAGEMENT creates notification+task for Managers |
| RSK-03 | GET /customers/:id/risk-reviews | customers.view | | ReviewDto[] | |

**Risk indicator rules (settings `risk.*`)** computed from history by customer (matched by phone1/2 across customers too):
`COD_REFUSAL` count of returns whose reason `is_customer_refusal` on COD orders: ≥`cod_refusal_warn`→WARN, ≥`cod_refusal_high`→HIGH, 1→INFO · `FAILED_DELIVERY` shipments with delivery failure ≥`failed_delivery_warn`→WARN · `FREQUENT_CANCEL` cancelled/total ≥`cancel_ratio` and total ≥`min_orders_for_ratio`→WARN · `HIGH_RETURN` returned/total ≥`return_ratio` (same min)→WARN · `INVALID_PHONE`→HIGH · `INCOMPLETE_ADDRESS` (address <10 chars or missing city/district)→WARN · `CONFLICTING_INFO` same phone on customers with different names, or same address text with different phones→WARN · `SIMILAR_CUSTOMER`→INFO · `CALL_UNANSWERED` ≥`unanswered_calls_30d` unanswered/wrong-number outcomes in 30 d→INFO (informational only, SRS 6.12.8). **suggestedLabel**: any HIGH→SUSPICIOUS; ≥2 WARN→REVIEW_REQUIRED; else NORMAL; a single event never exceeds INFO/REVIEW; suggestion is advisory (never sets label). `RESTRICTED` only by manual CUS-13. Booking is blocked (`409 CUSTOMER_RESTRICTED`) when customer label `blocks_booking` unless a `PROCEED` review exists after label set.

## 5. ORDERS & LEADS
**State machine** (`allowedTransitions` in DTO; enforced in `OrderStateMachine`; each change writes `order_status_history`):
```
LEAD_FOLLOWUP→NEW|PENDING_VERIFICATION|CANCELLED          (only via LD-05 confirm, LD-06 cancel, LD-08 override)
NEW→PENDING_VERIFICATION|CANCELLED
PENDING_VERIFICATION→VERIFIED|RETURNED_FOR_CORRECTION|CANCELLED(reject)
RETURNED_FOR_CORRECTION→PENDING_VERIFICATION|CANCELLED
VERIFIED→CONFIRMED|CANCELLED
CONFIRMED→PROCESSING|READY_TO_DISPATCH|CANCELLED
PROCESSING→READY_TO_DISPATCH|CANCELLED
READY_TO_DISPATCH→DISPATCHED|CANCELLED               (DISPATCHED set by booking success or manual dispatch)
DISPATCHED→IN_TRANSIT|AT_DELIVERY_HUB|OUT_FOR_DELIVERY|DELIVERED|DELIVERY_FAILED|RETURN_REQUESTED
IN_TRANSIT→AT_DELIVERY_HUB|OUT_FOR_DELIVERY|DELIVERED|DELIVERY_FAILED|RETURN_REQUESTED
AT_DELIVERY_HUB→OUT_FOR_DELIVERY|DELIVERED|DELIVERY_FAILED|RETURN_REQUESTED
OUT_FOR_DELIVERY→DELIVERED|DELIVERY_FAILED
DELIVERY_FAILED→OUT_FOR_DELIVERY|RETURN_REQUESTED
DELIVERED→RETURN_REQUESTED
RETURN_REQUESTED→RETURNED
CANCELLED, RETURNED: terminal
```
Courier-driven (API/manual tracking) transitions skip intermediate states allowed (forward only); never moves backwards except DELIVERY_FAILED→OUT_FOR_DELIVERY.
**Rules R1–R10:**
- R1 *Order number* generated at creation (also leads): `GT-ORD-000125`.
- R2 *Single-user*: users with `orders.self_approve` may verify/confirm orders they created; others → 403 `SELF_APPROVAL_NOT_ALLOWED`. `ORD-11 quick-confirm` runs submit→verify(APPROVED)→confirm in one tx (3 history rows) for users holding `orders.submit`+`orders.verify`+`orders.confirm`+`orders.self_approve`.
- R3 *Workflow switch*: if `workflow.require_verification=false`, ORD-05 moves NEW→VERIFIED directly (history still written).
- R4 *Gate*: orders with `isLead=true` and `confirmationRecorded=false` cannot leave LEAD_FOLLOWUP except LD-05/LD-06/LD-08; any attempt → 409 `LEAD_NOT_CONFIRMED`. Setting `leads.confirmation_gate_enabled=false` disables the gate.
- R5 *Stock deduction point* (`inventory.deduction_point`): CONFIRMED (default) or DISPATCHED. At that transition `OrderStockService.deduct` aggregates qty per variant, locks variants, checks `available = current − reserved(others)`; if insufficient and `!allow_negative_stock` → 409 `INSUFFICIENT_STOCK` `details:[{variantId,sku,requested,available}]` and transition aborted; writes `SALE_ORDER` movements and sets `order_items.unit_cost = variant.costPrice` (snapshot), `stock_deducted=true`. Idempotent via unique index. Consumes reservations.
- R6 *Cancel*: allowed before DISPATCHED. If `stock_deducted` → `CANCELLATION_RESTOCK` movements restore stock at snapshot cost (no WAC change); releases reservations; cancels pending payments; reason mandatory. Active shipment `QUEUED/FAILED` cancelled; `CONFIRMED` API booking → must use DEL-08 first (409 `SHIPMENT_ACTIVE`).
- R7 *Edit*: PATCH allowed in LEAD_FOLLOWUP, NEW, RETURNED_FOR_CORRECTION, PENDING_VERIFICATION (verifier/admin), and (with `orders.update` + reason) up to READY_TO_DISPATCH; after stock deducted, item quantity/variant changes re-adjust stock atomically. Every changed field logged in `order_edit_history` (fields: phonePrimary, phoneSecondary, address, city, district, items (qty/price/discount/variant), orderDiscount, deliveryChargeAmount, paymentMethodId, courierId, priority, internalNotes). Editing a PENDING_VERIFICATION order by creator sets status back to RETURNED_FOR_CORRECTION? No — it stays; verifier sees "edited after submit" badge. Requires `version`.
- R8 *Edit restrictions*: `unitPrice ≠ variant.sellingPrice` needs `orders.edit_price`; any discount needs `orders.apply_discount`; delivery option with `restricted=true` or unticking charge needs `orders.change_delivery_charge` (unless option unrestricted).
- R9 *Duplicate (ORD-10)*: copies customer, address, items (current prices), courier, payment method; new number; status NEW; clears verification/payments/shipment/confirmation; `duplicatedFromId` set.
- R10 *Visibility*: without `orders.view_all`, only own/assigned.
**Payment status derivation (`PaymentStatusService.recompute(orderId)`)**: COD method: before delivery `PENDING`; shipment DELIVERED & cod_record collected & not settled → `COD_PENDING_SETTLEMENT`; settled ≥ expected → `COD_SETTLED`; returned/refused → `FAILED`. Other methods (with confirmed IN − confirmed OUT = net): any AWAITING_CONFIRMATION & net<total → `AWAITING_CONFIRMATION`; net=0 → `PENDING`; 0<net<total → `PARTIALLY_PAID`; net≥total → `PAID`; refunds ≥ paid → `REFUNDED`, partial → `PARTIALLY_REFUNDED`; all payments FAILED/CANCELLED → `FAILED`.

| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| ORD-01 | GET /orders | orders.view | q(order no/name/phone/waybill/tracking ref), status[], statusStage, courierId, paymentMethodId, paymentStatus, priority, createdBy, assignedTo, from,to, isLead, riskLabelId | Page<OrderDto-lite> | Scope per R10; `total` omitted if no `accounts.financial`? NO — order totals are operational: shown to all with orders.view; profit never |
| ORD-02 | POST /orders | orders.create (leads.create if isLead) | OrderCreate | 201 OrderDto | Customer: `customerId` or inline `customer` (dup-detect like CUS-02: matches → 409 DUPLICATE_CUSTOMER unless `confirmDuplicate`); lead status = LEAD_FOLLOWUP with followup OPEN_FOLLOWUP, requires only (customerName|phone) + ≥1 item OR note; non-lead status NEW and requires address(addressLine,city,district), items≥1, courier (default courier), payment method. Calls risk check, stores nothing but returns `riskCheck` in response meta. Reserves stock if lead & `leads.reserve_stock`. Idempotent by `clientUuid` |
| ORD-03 | GET /orders/:id | orders.view | | OrderDto | |
| ORD-04 | PATCH /orders/:id | orders.update | partial OrderCreate fields `+version, reason?` | OrderDto | R7,R8; 409 VERSION_CONFLICT |
| ORD-05 | POST /orders/:id/submit | orders.submit | `{note?}` | OrderDto | NEW|RETURNED_FOR_CORRECTION→PENDING_VERIFICATION; validates completeness (address, items, phone valid, courier, payment); notifies verifiers |
| ORD-06 | POST /orders/:id/verify | orders.verify | `{decision:'APPROVED'|'REJECTED'|'RETURNED_FOR_CORRECTION',notes?}` | OrderDto | notes required for REJECTED/RETURNED; APPROVED→VERIFIED; REJECTED→CANCELLED(rejectionReason); RETURNED→RETURNED_FOR_CORRECTION (notify creator); R2 self-approval; writes order_verifications |
| ORD-07 | POST /orders/:id/confirm | orders.confirm | `{note?}` | OrderDto | VERIFIED→CONFIRMED; if gate unmet 409; R5 if deduction_point=CONFIRMED; sets `orderConfirmedBy` |
| ORD-08 | POST /orders/:id/transition | orders.update + (deliveries.manual_status for shipped states) | `{toStatus,reason?}` | OrderDto | Only transitions in machine; for CONFIRMED→PROCESSING→READY_TO_DISPATCH etc.; DISPATCHED/DELIVERED/RETURNED via this route forbidden for API-courier orders (use DEL routes) |
| ORD-09 | POST /orders/:id/cancel | orders.cancel | `{reason}` | OrderDto | R6 |
| ORD-10 | POST /orders/:id/duplicate | orders.duplicate | | 201 OrderDto | R9 |
| ORD-11 | POST /orders/:id/quick-confirm | orders.submit + orders.verify + orders.confirm + orders.self_approve | `{note?}` | OrderDto | R2 |
| ORD-12 | GET /orders/:id/history | orders.view | | `{statusHistory[],editHistory[],verifications[],followupHistory[]}` | |
| ORD-13 | GET /orders/:id/notes | orders.view | | `{id,note,createdBy,createdAt}[]` | |
| ORD-14 | POST /orders/:id/notes | orders.update|orders.verify|leads.update | `{note}` | note | Internal only; never printed |
| ORD-15 | PATCH /orders/:id/courier | orders.update | `{courierId,reason?}` | OrderDto | Only if no active shipment in CONFIRMED/SUBMITTED; couriers inactive rejected |
| ORD-16 | POST /orders/:id/invoice | orders.invoice | | `{invoiceNumber}` | Only if setting `invoicing.courier_invoice_enabled`; idempotent; generates GT-INV number |
| ORD-17 | GET /orders/:id/invoice.pdf | orders.invoice|orders.print | | application/pdf | No internal notes |
| ORD-18 | POST /orders/:id/assign | orders.assign | `{assignedTo,note?}` | OrderDto | Notifies assignee; optional Task |
| ORD-19 | GET /orders/export | orders.export | filters + format | file | |
| ORD-20 | POST /orders/preview-totals | orders.create|orders.update | `{items,orderDiscount?,deliveryChargeOptionId?,paymentMethodId?}` | TotalsPreview | No persistence; includes stock warnings |
| ORD-21 | GET /orders/counts | orders.view | filters from,to | `{[statusCode]:number}` | Scope per R10 |
| LD-01 | GET /leads | leads.view | q, followupStatus[], assignedTo, source, due=`overdue|today|week`, priority, from,to | Page<LeadRow{orderId,orderNumber,customerName,phone,leadSource,followupStatus,callAttemptCount,lastOutcome,nextFollowupAt,callbackAt,holdReviewDate,assignedTo,priority,isOverdue,riskLabel}> | Orders with status LEAD_FOLLOWUP; scope without `orders.view_all`: own/assigned; sorted overdue first |
| LD-02 | POST /orders/:id/followup | leads.update | `{followupStatusCode,callbackAt?,holdReason?,holdReviewDate?,note?}` | OrderDto | CALLBACK_SCHEDULED requires future `callbackAt`; ON_HOLD requires holdReason+holdReviewDate; NOT_INTERESTED requires holdReason → cancels order (status CANCELLED, history); CUSTOMER_CONFIRMED → use LD-05; writes followup_status_history |
| LD-03 | POST /orders/:id/calls | leads.log_call | `{method,outcomeId,note?,nextFollowupAt?,attemptedAt?,clientUuid?}` | CallAttemptDto | attemptNo=count+1; attemptedAt default now (offline: client time); immutable; updates order counters/last outcome; outcome NO_ANSWER etc ⇒ followupStatus NO_ANSWER (if not terminal); outcome CALLBACK_REQUESTED requires nextFollowupAt ⇒ CALLBACK_SCHEDULED; when attempts ≥ `leads.max_call_attempts` with no confirmation ⇒ notification to Managers (no auto-cancel); only for orders in LEAD_FOLLOWUP |
| LD-04 | GET /orders/:id/calls | leads.view|orders.view | | CallAttemptDto[] asc | |
| LD-05 | POST /orders/:id/lead/confirm | leads.update | `{via:'PHONE_CALL'|'WHATSAPP'|'SMS'|'OTHER',note?,submitForVerification?:bool}` | OrderDto | Sets confirmationRecorded, confirmedBy/at/via, followup CUSTOMER_CONFIRMED; status→NEW (or PENDING_VERIFICATION if flag and order complete); validates address completeness when submitting; releases lead reservation (re-reserve/deduct per R5 later) |
| LD-06 | POST /orders/:id/lead/cancel | leads.update | `{reason}` | OrderDto | → CANCELLED; releases reservations |
| LD-07 | POST /orders/:id/lead/reassign | leads.reassign | `{assignedTo,note?}` | OrderDto | Notifies new assignee |
| LD-08 | POST /orders/:id/lead/override-gate | orders.override_gate | `{reason}` | OrderDto | Sets gateOverride*, moves LEAD_FOLLOWUP→NEW with confirmationRecorded=false & flag `gateOverridden`; audited action `order.gate_override` |
| LD-09 | GET /leads/summary | leads.view | | `{total,overdue,dueToday,dueThisWeek,byStatus:{code:count}[],bySource:[]}` | |

## 6. PAYMENTS & COD
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| PAY-01 | GET /payments | payments.view | status, methodKind, payableType, customerId, from,to, q(order no/reference) | Page<PaymentDto&{orderNumber?}> | "Bank transfers awaiting confirmation" = status AWAITING_CONFIRMATION & kind BANK_TRANSFER |
| PAY-02 | POST /orders/:id/payments 🔒 | payments.record | `{paymentMethodId,amount,transferReference?,transferDate?,receiptFileId?,notes?,clientUuid?}` | PaymentDto | BANK_TRANSFER ⇒ status AWAITING_CONFIRMATION (requires reference+date); CASH ⇒ CONFIRMED immediately (requires open shift if method.affects_cash_drawer & `pos.require_open_shift`, links shift); COD method rejected here; amount ≤ remaining due (409 OVERPAYMENT) ; recompute payment status |
| PAY-03 | POST /payments/:id/verify 🔒 | payments.verify | `{decision:'CONFIRM'|'REJECT',note?}` | PaymentDto | Only AWAITING_CONFIRMATION; CONFIRM sets CONFIRMED, verifiedBy/at; REJECT→FAILED (note required); recompute; notify |
| PAY-04 | GET /payments/:id | payments.view | | PaymentDto | |
| PAY-05 | POST /orders/:id/refunds 🔒 | payments.refund | `{paymentMethodId,amount,reason,transferReference?}` | PaymentDto(direction OUT, CONFIRMED) | amount ≤ net paid; cash refund requires open shift (recorded as shift cash refund) |
| COD-01 | GET /cod | cod.view | courierId, settlementStatus, collectionStatus, from,to, q(waybill/order) | Page<CodDto> | |
| COD-02 | GET /cod/:id | cod.view | | CodDto & settlements[] | |
| COD-03 | PATCH /cod/:id 🔒 | cod.reconcile | `{collectedAmount?,courierCollectionStatus?,notes?}` | CodDto | Manual collection entry for manual couriers; recompute outstanding/discrepancy |
| COD-04 | POST /cod/settlements 🔒 | cod.reconcile | `{courierId,settlementRef,settlementDate,items:[{codRecordId|waybill,amount}],notes?}` | SettlementDto | UQ(courier,ref); per item `settled += amount`; `outstanding = expected − settled`; `discrepancy = settled − collected` (≠0 ⇒ settlementStatus DISCREPANCY + notification); fully settled ⇒ SETTLED & order payment COD_SETTLED |
| COD-05 | POST /cod/settlements/import | cod.reconcile | multipart `courierId, file(csv: waybill,collected,settled,settlementRef,settlementDate), mode=preview|commit` | `{rows:[{line,waybill,status:'OK'|'UNMATCHED'|'DUPLICATE',message}],summary}` | commit only valid rows |
| COD-06 | POST /cod/sync/:courierId | cod.reconcile | | 202 `{jobId}` | Only for connectors with `codSettlement`; else 400 NOT_SUPPORTED |
| COD-07 | GET /cod/settlements | cod.view | courierId, from,to | Page<SettlementDto> | |
| COD-08 | GET /cod/summary | cod.view | courierId?,from,to | `{expected,collected,settled,outstanding,discrepancy,pendingCount}` | |

## 7. STORE SALES, POS, CREDIT
**Store-sale rules:** invoice `GT-INV-######`; `saleDate` default now (back-dating beyond today needs `store_sales.back_date`); stock deducted immediately per variant (`SALE_STORE`, WAC snapshot cost); `INSUFFICIENT_STOCK` unless allow_negative or `offline=true` sync (then allowed, flagged + notification `STOCK_NEGATIVE_AFTER_SYNC`); no courier/delivery charge; `externalInvoiceRef` optional, stored separately, duplicates → warning `meta.warnings:['DUPLICATE_EXTERNAL_REF']` (not blocking); `enteredAt` ≠ `saleDate`; payments[] splits: CASH requires open shift when `pos.require_open_shift` (auto-links); BANK_TRANSFER via store ⇒ AWAITING_CONFIRMATION? store bank payments are CONFIRMED only if method `requires_verification=false`; otherwise AWAITING_CONFIRMATION and store sale `PARTIALLY_PAID` until verified. Credit: `isCredit=true` requires `credit.enabled` + `credit.sell` + customerId + account enabled; `unpaid = total − Σ payments` added to credit ledger; if balance+unpaid > limit or risk label ∈ {Review,Suspicious,Restricted} → 409 `CREDIT_WARNING` unless body `creditOverride:true` + `credit.write_off`? no → requires `credit.set_limit`. Sale paid fully by payments ⇒ PAID.
**Shift formula:** `expectedCash = openingBalance + cashSales + cashIn − cashRefunds − cashOut − bankDeposits` where `cashSales` = Σ CONFIRMED CASH IN payments (store sales; order cash payments received at counter also link to shift) linked to shift; `cashRefunds` = Σ CASH OUT payments linked; `cashIn` = Σ CASH_IN+ADJUSTMENT_IN; `cashOut` = Σ CASH_OUT+ADJUSTMENT_OUT; `bankDeposits` = Σ BANK_DEPOSIT. Cash credit repayments create automatic CASH_IN (`isSystemGenerated`, reason "Credit payment received"). `discrepancy = countedCash − expectedCash` (negative = shortage). Non-cash sales never enter expected cash.
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| SS-01 | GET /store-sales | store_sales.view | q(invoice/external ref/customer/phone), from,to, status, shiftId, paymentStatus, isCredit, createdBy | Page<StoreSaleLite> | |
| SS-02 | POST /store-sales 🔒 | store_sales.create | `{saleDate?,customerId?,customerName?,phone?,items:[{variantId,quantity,unitPrice?,discount?}],orderDiscount?,payments:[{paymentMethodId,amount,transferReference?}],isCredit?,creditOverride?,externalInvoiceRef?,notes?,registerId?,clientUuid,offline?}` | 201 StoreSaleDto `{id,invoiceNumber,...,items,payments,total,amountPaid,change?:Money}` | Rules above; price/discount permissions as orders (`orders.edit_price`/`orders.apply_discount`); cash tendered > total ⇒ `change` returned (payment amount stored = total share) |
| SS-03 | GET /store-sales/:id | store_sales.view | | StoreSaleDto | |
| SS-04 | POST /store-sales/:id/void 🔒 | store_sales.void | `{reason}` | StoreSaleDto | Reverses stock (`SALE_VOID_RESTOCK`), cash payments → CASH OUT adjustment in the *current* open shift (or original if still open), credit ledger reversed; period lock |
| SS-05 | GET /store-sales/:id/receipt.pdf | store_sales.print | `format=thermal80|a4` | pdf | No internal notes; includes tax lines if tax.enabled |
| SS-06 | GET /store-sales/check-external-ref | store_sales.create | `ref` | `{exists:bool,matches:{invoiceNumber,saleDate}[]}` | |
| SS-07 | GET /store-sales/export | store_sales.export | filters+format | file | |
| SS-08 | POST /store-visits | store_sales.create | `{visitDate?,customerId?,customerName?,phone?,notes?,clientUuid?}` | VisitDto | |
| SS-09 | GET /store-visits | store_sales.view | from,to,q | Page<VisitDto> | |
| SH-01 | GET /registers/active | pos.open_shift|pos.view_discrepancies | | `{id,name,openShiftId?}[]` | |
| SH-02 | GET /shifts | pos.open_shift|pos.view_discrepancies | registerId,status,openedBy,from,to | Page<ShiftDto> | Users without `pos.view_discrepancies` get discrepancy fields omitted |
| SH-03 | POST /shifts/open | pos.open_shift | `{registerId,openingBalance,note?,clientUuid?}` | ShiftDto | 409 SHIFT_ALREADY_OPEN; `previousClosingBalance` = last closed shift's counted cash; `openingDifference = opening − previous`; if ≠0 and carry_forward enabled ⇒ require `note`, notify Managers |
| SH-04 | GET /shifts/current | pos.open_shift | `registerId` | ShiftDto|null | Live expected cash |
| SH-05 | GET /shifts/:id | pos.open_shift|pos.view_discrepancies | | ShiftDto+`sales:[…],paymentsByMethod:[{name,kind,affectsCashDrawer,confirmedAmount,awaitingAmount}],movements:[…]` | |
| SH-06 | POST /shifts/:id/movements | pos.cash_movement | `{movementType:'CASH_IN'|'CASH_OUT'|'BANK_DEPOSIT',amount,reasonId?,note?,bankName?,bankReference?,depositDate?,receiptFileId?,supplierId?,supplierPaymentAmountAllocation?,expenseCategoryId?,clientUuid?}` | CashMovementDto | Shift must be OPEN (423 SHIFT_CLOSED); CASH_OUT needs reasonId; reason `creates_expense` ⇒ creates linked expense (source REGISTER_CASH_OUT, cash method) in same tx — **no second entry**; reason `is_supplier_payment` ⇒ requires supplierId, creates supplier_payment (CASH) + ledger entry, linked, **no expense**; BANK_DEPOSIT requires bankReference & depositDate; amount ≤ expected cash for CASH_OUT/BANK_DEPOSIT else 409 (warn override with `confirmNegative:true`) |
| SH-07 | GET /shifts/:id/movements | pos.open_shift|pos.view_discrepancies | | CashMovementDto[] | |
| SH-08 | POST /shifts/:id/close | pos.close_shift | `{countedCash,denominations?:{[denom:string]:number},discrepancyReason?,note?}` | ShiftDto | Computes expected & discrepancy; if |discrepancy|>0 ⇒ `discrepancyReason` required (422); if |discrepancy| > `pos.discrepancy_tolerance` ⇒ reviewStatus PENDING + notify Manager/Admin; else NOT_REQUIRED; if `pos.denomination_counting` ⇒ denominations required and must sum to countedCash; closed shift immutable (423); no pending offline ops required |
| SH-09 | POST /shifts/:id/review | pos.review_discrepancy | `{decision:'APPROVED'|'REJECTED',note}` | ShiftDto | Cannot review own shift unless `orders.self_approve`; APPROVED posts cash variance to P&L line (shortage/excess) |
| SH-10 | GET /shifts/:id/summary.pdf | pos.open_shift|pos.view_discrepancies | | pdf (Z-report): sales by method, movements, deposits, expected/counted/discrepancy | |
| SH-11 | POST /shifts/:id/adjustments 🔒 | pos.adjust_closed_shift | `{movementType:'ADJUSTMENT_IN'|'ADJUSTMENT_OUT',amount,reason}` | CashMovementDto | For CLOSED shifts only; audited; period lock |
| SH-12 | GET /shifts/discrepancies | pos.view_discrepancies | registerId,cashierId,from,to | `{rows:[{shiftId,register,cashier,closedAt,expected,counted,discrepancy,reason,reviewStatus}],totals:{shortage,excess,net}}` | |
| CRD-01 | GET /credit/accounts | credit.view | q,overdue,minBalance | Page<{customer:Ref,creditLimit,balance,overdueAmount,oldestDueDate}> | |
| CRD-02 | GET /credit/accounts/:customerId | credit.view | | `{account,ledger:[{entryType,amount,runningBalance,storeSale?,note,createdAt}]}` | |
| CRD-03 | PUT /credit/accounts/:customerId | credit.set_limit | `{creditLimit,isEnabled}` | account | |
| CRD-04 | POST /credit/payments 🔒 | credit.receive_payment | `{customerId,amount,paymentMethodId,reference?,allocate?:'OLDEST_FIRST'}` | PaymentDto | Cash ⇒ requires open shift & auto CASH_IN movement; reduces balance; amount ≤ balance |
| CRD-05 | POST /credit/write-offs 🔒 | credit.write_off | `{customerId,amount,reason}` | ledger entry | Reduces balance; counted as "Bad debt" line in P&L |
| CRD-06 | GET /credit/aging | credit.view | | `{buckets:{current,d1_30,d31_60,d61_90,d90plus},rows:[…]}` | Aging by sale date + `credit.due_days` (default 30) |

## 8. COURIERS & DELIVERY
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| CRR-01 | GET /couriers | couriers.view|orders.create|deliveries.view | includeInactive? | `CourierDto[]` `{id,name,code,integrationType,connectorKey?,isActive,isDefault,supportsCod,capabilities,trackingUrlTemplate?,hasCredentials,labelTemplate?,notes}` | credentials never returned |
| CRR-02 | POST /couriers | couriers.manage | `{name,code,integrationType,connectorKey?,contact*,merchantRef?,supportsCod,coverageNotes?,defaultCharge?,rateNotes?,trackingUrlTemplate?,labelTemplateId?,notes?}` | CourierDto | API requires valid `connectorKey` from CRR-12; MANUAL forbids connectorKey; adding a courier needs no code change for MANUAL |
| CRR-03 | GET /couriers/:id | couriers.view | | CourierDto | |
| CRR-04 | PATCH /couriers/:id | couriers.manage | partial + version | CourierDto | Changing integrationType with active shipments → 409 |
| CRR-05 | POST /couriers/:id/activate | couriers.manage | | CourierDto | API courier requires credentials + successful test |
| CRR-06 | POST /couriers/:id/deactivate | couriers.manage | | CourierDto | Cannot deactivate default (409) |
| CRR-07 | POST /couriers/:id/set-default | couriers.manage | | CourierDto | Must be active |
| CRR-08 | PUT /couriers/:id/credentials | couriers.credentials | `{credentials:object,webhookSecret?}` | `{hasCredentials:true}` | AES-GCM encrypt; never logged/returned; audited without values |
| CRR-09 | POST /couriers/:id/test-connection | couriers.credentials | | `{ok,message}` | Calls connector.testConnection; stores result |
| CRR-10 | GET /couriers/:id/status-mappings | couriers.mappings|couriers.view | | `{id,courierStatus,gtStatusCode?,isReviewed,occurrenceCount,lastSeenAt}[]` | |
| CRR-11 | PUT /couriers/:id/status-mappings | couriers.mappings | `{mappings:[{courierStatus,gtStatusCode|null}]}` | same | Upsert; marks reviewed; never rewrites history |
| CRR-12 | GET /couriers/connectors | couriers.manage | | `{key,name,capabilities}[]` | |
| CRR-13 | GET /couriers/:id/cities | orders.create|couriers.view | q? | `{id,name,district?}[]` | API couriers with `cities`; cached 24 h |
| CRR-14 | GET /couriers/suggest | orders.create | district | `{courierId,reason}|null` | Advisory only per `courier.suggestion_rules`; never auto-books |
| CRR-15 | GET /couriers/sticker-batches/status | couriers.view, deliveries.view, orders.view | | `{warning,couriers:[{courierId,hasUsableBatch,nextNumber?,remaining?}]}` | Readiness warning only; numbers are strings to preserve `BIGINT` precision |
| CRR-16 | GET /couriers/sticker-batches | couriers.view, deliveries.view | | sticker batches by courier | Exposes ranges and remaining counts, not credentials |
| CRR-17 | POST /couriers/sticker-batches | couriers.manage | `{courierId,startNumber:string,endNumber:string}` | created batch | Replaces that courier's active range; assigned numbers are never changed; only one active range per courier |
| CRR-18 | PATCH /couriers/sticker-batches/:id | couriers.manage | `{isActive:boolean}` | updated batch | Deactivation does not reclaim numbers already assigned |
| DEL-01 | GET /deliveries | deliveries.view | q(waybill/tracking ref/order no/customer/phone), courierId, integrationType, filter=`AWAITING_DISPATCH|BOOKED|DISPATCHED_MANUAL|DISPATCHED|IN_TRANSIT|AT_HUB|OUT_FOR_DELIVERY|DELIVERED|FAILED|RETURNED`, trackingSource, codPending, from,to | Page<ShipmentDto-lite> | `AWAITING_DISPATCH` lists orders READY_TO_DISPATCH without active shipment (`shipmentId=null`; UI shows Dispatch button, not tracking); BOOKED = API courier booking CONFIRMED; DISPATCHED_MANUAL = manual courier dispatch (no courier confirmation) |
| DEL-02 | GET /deliveries/:shipmentId | deliveries.view | | ShipmentDto | |
| DEL-03 | POST /orders/:id/shipments/book | deliveries.book | `{courierId?,parcelDescription?,parcelCount?=1,specialInstructions?,clientUuid?}` | 202 ShipmentDto(bookingStatus QUEUED) | Validations: courier API & active & capability booking; order status ∈ {CONFIRMED,PROCESSING,READY_TO_DISPATCH}; gate OK; no active shipment (409 DUPLICATE_BOOKING); not booked with another courier; customer risk not blocking; order valid per courier fields (district/city); `codAmount = order.codAmount`; idempotencyKey=`sha256(orderId|courierId|bookingCycle)`; enqueue. Order stays status until success then → DISPATCHED. Never shows "booked" until CONFIRMED |
| DEL-04 | POST /orders/:id/shipments/manual-dispatch | deliveries.manual_dispatch | `{courierId,trackingReference?,courierCharge?,parcelDescription?,parcelCount?,note?,dispatchedAt?,clientUuid?}` | 201 ShipmentDto | Courier must be MANUAL; creates shipment `dispatchType=MANUAL, bookingStatus=NOT_BOOKED, waybillSource=MANUALLY_ENTERED (if ref)`; order→DISPATCHED; tracking entry (source MANUAL, "Dispatched (Manual)"); duplicate ref ⇒ `meta.warnings:['DUPLICATE_TRACKING_REF']`; stock deducted if deduction_point=DISPATCHED; COD record created if COD |
| DEL-05 | PATCH /shipments/:id/tracking-ref | deliveries.manual_dispatch | `{trackingReference}` | ShipmentDto | MANUAL couriers only; API couriers → 403 `WAYBILL_NOT_EDITABLE`; audited |
| DEL-06 | POST /shipments/:id/tracking | deliveries.manual_status | `{statusCode,note?,occurredAt?,location?,failureReason?,evidenceFileId?}` | ShipmentDto | statusCode ∈ order statuses IN_TRANSIT…RETURNED; source MANUAL; for API couriers only when `deliveries.manual_status` AND `tracking capability unavailable` (courier tracking last sync >24 h ago or courier inactive) and it never overwrites a COURIER_API-confirmed latest status (409 `API_STATUS_PRECEDENCE`); DELIVERY_FAILED requires failureReason; updates order via state machine with `source=MANUAL_COURIER`; DELIVERED for COD ⇒ cod_record collected |
| DEL-07 | POST /shipments/:id/sync-tracking | deliveries.sync | | `{added:number}` | API couriers only; synchronous call connector.getTracking |
| DEL-08 | POST /shipments/:id/cancel | deliveries.cancel_booking | `{reason}` | ShipmentDto | API: connector.cancelShipment if supported else 409 `CANCEL_UNSUPPORTED` (manual action needed, then mark with note); sets `is_active=false`, CANCELLED; order back to READY_TO_DISPATCH; allows rebooking/other courier |
| DEL-09 | POST /shipments/:id/retry-booking | deliveries.book | | 202 ShipmentDto | Only FAILED; reuses idempotency key family (checks connector.findShipmentByReference first) |
| DEL-10 | GET /shipments/:id/label | deliveries.print_label | `format?=A4|A6|THERMAL_100x150,templateId?` | application/pdf | API courier default/A4/A6 ⇒ official PDF (stored/fetched; never regenerated or imitated); explicit `THERMAL_100x150` ⇒ monochrome internal 100×150 mm Gagana Tharu label for any courier; MANUAL non-thermal ⇒ configured template. Internal labels are not carrier-issued. Official API label requires CONFIRMED booking; otherwise 409 `NO_LABEL` |
| DEL-11 | POST /shipments/labels | deliveries.print_label | `{shipmentIds:UUID[](≤100),format?,templateId?}` | pdf (merged) | Mixed couriers allowed; skip+report unavailable |
| DEL-12 | GET /shipments/:id/booking-requests | deliveries.view | | `{attemptNo,success,httpStatus,errorCode,errorMessage,createdAt}[]` | payloads visible only to Admin |
| DEL-13 | POST /shipments/bulk-book | deliveries.book | `{orderIds:UUID[](≤50),courierId?}` | 202 `{queued:[{orderId,shipmentId}],skipped:[{orderId,reason}]}` | Per-order validation as DEL-03 |
| DEL-14 | GET /deliveries/summary | deliveries.view | from,to,courierId | `{awaitingDispatch,booked,dispatchedManual,inTransit,atHub,outForDelivery,delivered,failed,returned,codPending}` | |
| DEL-15 | GET /deliveries/check-tracking-ref | deliveries.manual_dispatch | `courierId,ref` | `{exists,matches:[{orderNumber}]}` | |
| DEL-16 | POST /shipments/:id/assign-sticker | deliveries.print_label | | `{stickerNumber}` | Idempotently assigns the next number from the shipment courier's active range; existing assignment is retained; no available range leaves the shipment unnumbered |
| DEL-17 | POST /shipments/:id/label-printed | deliveries.print_label | | shipment label-print metadata | Records the user and time after a label is opened for printing; does not claim physical printer completion |
| WH-01 | POST /webhooks/couriers/:code (public, raw body) | – | courier payload | 200 | Verify signature with decrypted webhook secret via connector.parseWebhook; reject 401 otherwise; idempotent by externalEventId; applies tracking (8.4) |
**Booking worker** retries as in ARCHITECTURE §8.2. Unmapped courier status ⇒ `tracking_entries.is_mapped=false`, upsert `courier_status_mappings` (gt_status_code NULL), notification `COURIER_STATUS_UNMAPPED` to Admin; order status unchanged.

**Royal Express live connector status:** BLOCKED until official API documentation, sandbox access, and credentials are supplied by the account owner. Do not infer endpoints or authentication. Use the Mock connector for local verification; keep unsupported live capabilities disabled until verified against official documentation and contract tests.

## 9. RETURNS
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| RTN-01 | GET /returns | returns.view | q(return no/order no/waybill/phone), status, reasonId, courierId, from,to, source | Page<ReturnLite> | |
| RTN-02 | POST /returns | returns.create | `{source:'COURIER_ORDER'|'STORE_SALE',orderId?|storeSaleId?,returnDate?,reasonId,initiatedBy,items:[{orderItemId|storeSaleItemId,quantity}],notes?,attachmentFileIds?,clientUuid?}` | 201 ReturnDto | Quantities ≤ sold − already returned; links shipment/waybill; courier order ⇒ order status RETURN_REQUESTED (if state allows); customer-refusal reasons feed risk |
| RTN-03 | GET /returns/:id | returns.view | | ReturnDto `{…,items,attachments,financialImpact}` | |
| RTN-04 | PATCH /returns/:id | returns.create | `{notes?,resolution?,reasonId?}` | ReturnDto | Not after COMPLETED |
| RTN-05 | POST /returns/:id/inspect | returns.inspect | `{items:[{returnItemId,condition,restockQty?,note?}]}` | ReturnDto | RESELLABLE ⇒ stock +restockQty (`RETURN_RESTOCK` at snapshot unit cost; no WAC change); others ⇒ no stock; inspection mandatory before any stock effect (SRS 14.4); sets status INSPECTED; order → RETURNED; financialImpact = Σ non-resellable cost + courier charge |
| RTN-06 | POST /returns/:id/refund 🔒 | returns.refund | `{amount,paymentMethodId,transferReference?,note?}` | ReturnDto | Creates OUT payment (PAY-05 rules; store cash refund → shift cash refund); partial ok; status COMPLETED when refunded/no-refund resolution |
| RTN-07 | POST /returns/:id/cancel | returns.create | `{reason}` | ReturnDto | Only PENDING_INSPECTION |
| RTN-08 | GET /returns/export | returns.export | filters+format | file | |
Auto-creation: when tracking maps to RETURNED and no return exists, system creates return (source COURIER_ORDER, initiatedBy SYSTEM, all items, status PENDING_INSPECTION) + notification + task RETURN_INSPECTION.

## 10. PRODUCTS, VARIANTS, BARCODES
**Rules:** `base_sku` unique; variant `sku` globally unique & immutable once movements exist; barcode unique (409 DUPLICATE_BARCODE); SIMPLE product requires exactly one variant (created automatically from `variants[0]` or top-level `sku/sellingPrice/costPrice/minStock/openingStock`); VARIABLE requires ≥1 attribute and ≥1 variant, each variant must have one value for every product attribute and unique combination. Parent holds no stock/price. Archive instead of delete; variants with history can only be archived. Price changes → `price_history`; cost changes by hand → `cost_history` (source MANUAL, needs `products.update_cost`) and do not alter past orders (snapshots). Cost price fields omitted without `products.view_cost`. `showInPos` is independently configurable on product and variant; POS eligibility requires both true. SKU auto pattern (`sku.pattern`): `{BASE}-{VALUES}` where VALUES = uppercase value codes joined with `-` (e.g. `SHIRT-BLUE-M`). Barcode auto-generation (internal): `GT` + 8-digit BARCODE sequence, Code 128; EAN-13 manufacturer codes validated by checksum.
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| PRD-01 | GET /products | products.view | q(name/sku/barcode), categoryId, productType, status, lowStock | Page<ProductDto-lite{id,name,type,category,variantCount,totalStock,priceRange,status}> | |
| PRD-02 | POST /products | products.create | `{name,productType,baseSku,categoryId?,description?,imageFileId?,unitOfMeasure?,defaultSupplierId?,showInPos?,attributeIds?:UUID[],variants:[{sku?,barcode?,attributeValueIds?:UUID[],costPrice,sellingPrice,minStock,openingStock?,showInPos?,imageFileId?}]}` | 201 ProductDto | `openingStock>0` ⇒ OPENING_STOCK movement (cost = costPrice); `costPrice` needs `products.update_cost` else 0; POS visibility defaults to true |
| PRD-03 | GET /products/:id | products.view | | ProductDto | |
| PRD-04 | PATCH /products/:id | products.update | `{name?,categoryId?,description?,imageFileId?,unitOfMeasure?,defaultSupplierId?,showInPos?,status?,version}` | ProductDto | Hidden products cannot be found or sold through POS |
| PRD-05 | POST /products/:id/archive | products.archive | | 204 | Archives all variants; blocked if open POs/orders contain them? → warn only |
| PRD-06 | POST /products/:id/restore | products.archive | | ProductDto | |
| PRD-07 | POST /products/variants/generate | products.create|products.update | `{baseSku,attributes:[{attributeId,attributeValueIds:UUID[]}],defaults?:{costPrice,sellingPrice,minStock}}` | `{combinations:[{key,label,sku,attributeValueIds}]}` | Cartesian product; no persistence; SKU collisions flagged `skuExists:true` |
| PRD-08 | POST /products/:id/variants | products.update | `{variants:[{sku?,barcode?,attributeValueIds,costPrice,sellingPrice,minStock,openingStock?}]}` | VariantDto[] | Duplicate combination → 409; only for VARIABLE |
| PRD-09 | PATCH /variants/:id 🔒(price) | products.update (+products.update_price, products.update_cost) | `{sku?,sellingPrice?,costPrice?,minStock?,showInPos?,imageFileId?,status?,version}` | VariantDto | SKU edit blocked if movements exist; stock never edited here |
| PRD-10 | POST /variants/:id/archive | products.archive | | VariantDto | |
| PRD-11 | POST /variants/:id/restore | products.archive | | VariantDto | |
| PRD-12 | POST /products/:id/variants/bulk-update | products.update | `{variantIds:UUID[],sellingPrice?,costPrice?,minStock?}` | VariantDto[] | Permission per field |
| PRD-13 | POST /products/:id/convert | products.convert | `{toType:'SIMPLE'|'VARIABLE',attributeIds?,assignments?:[{variantId,attributeValueIds}]}` | ProductDto | SIMPLE→VARIABLE keeps existing variant (assign values); VARIABLE→SIMPLE only if exactly one non-archived variant; stock/history preserved; audited |
| PRD-14 | GET /products/:id/history | products.view | | `{priceHistory,costHistory(if view_cost),stockMovements(summary),edits}` | |
| PRD-15 | GET /products/export | products.export | filters+format | file | cost columns only with view_cost |
| VAR-01 | GET /variants | products.view|orders.create|store_sales.create|purchasing.view|leads.create | q,barcode,sku,categoryId,status=ACTIVE,inStock?,supplierId?,forPos?,limit≤50 | VariantDto[] (selector payload) | `forPos=true` requires both product and variant to be active and POS-visible; used by POS searches |
| VAR-02 | GET /variants/lookup | store_sales.create|products.view | `barcode` or `sku` | VariantDto | 404 UNKNOWN_BARCODE (client warns; never auto-creates) |
| BC-01 | POST /variants/:id/barcode/generate | products.update | `{symbology?:'CODE128'}` | VariantDto | 409 if barcode already exists unless item has no history & `replace:true` (audited) |
| BC-02 | PUT /variants/:id/barcode | products.update | `{barcode,symbology?:'CODE128'|'EAN13'}` | VariantDto | EAN13 checksum validation (422 INVALID_BARCODE); unique; change on item with movements requires `products.convert`? → requires `products.update` + `reason`, audited |
| BC-03 | GET /barcodes/render | products.view|products.print_barcode | `value,symbology,format=png|svg,scale?` | image | |
| BC-04 | POST /labels/barcodes | products.print_barcode | `{templateId,items:[{variantId,quantity(1..500)}],startPosition?:int,isReprint?}` | pdf | A4 grid fills cells sequentially from startPosition; thermal = one label per page; fields per template (businessName, productName, variantLabel, sku, barcode, price); missing barcode ⇒ 409 `NO_BARCODE` listing variants (or `autoGenerate:true`); logs barcode_print_log |
| BC-05 | POST /labels/barcodes/from-grn/:grnId | products.print_barcode | `{templateId,quantities?:[{variantId,quantity}]}` | pdf | Default quantity = accepted qty |

## 11. INVENTORY
**Costing (WAC):** on GRN post per variant: `newCost = (max(currentStock,0)×currentCost + acceptedQty×effectiveUnitCost) / (max(currentStock,0)+acceptedQty)` rounded 2dp (if currentStock ≤0 → newCost = effectiveUnitCost). Writes `cost_history` (GRN). Sales snapshot `unit_cost`. GRN reversal recomputes by reversing quantities at same cost (reverse formula; if impossible keep cost) — written to cost_history source REVERSAL. COGS = Σ qty × snapshot unit_cost.
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| INV-01 | GET /inventory/stock | inventory.view | q,categoryId,lowStock,supplierId,status | Page<VariantDto&{stockValue?}> | `stockValue`,`costPrice` need `inventory.valuation`/`products.view_cost` |
| INV-02 | GET /inventory/movements | inventory.view | variantId,movementType,referenceType,from,to,createdBy | Page<{id,variant,type,quantity,balanceAfter,unitCost?,reference:{type,id,number?},reason,createdBy,createdAt}> | |
| INV-03 | POST /inventory/adjustments | inventory.adjust | `{variantId,adjustmentType,quantity(signed ≠0),reason}` | AdjustmentDto | reason required; if `inventory.adjustment_approval_required` and actor lacks `inventory.approve_adjustment` ⇒ status PENDING (no stock change) else APPROVED & applied immediately (movement type per adjustmentType); negative result stock ⇒ 409 unless allowed |
| INV-04 | GET /inventory/adjustments | inventory.view | status,from,to | Page<AdjustmentDto> | |
| INV-05 | POST /inventory/adjustments/:id/approve | inventory.approve_adjustment | `{note?}` | AdjustmentDto | Applies; approver ≠ requester unless `orders.self_approve` |
| INV-06 | POST /inventory/adjustments/:id/reject | inventory.approve_adjustment | `{reason}` | AdjustmentDto | |
| INV-07 | GET /inventory/low-stock | inventory.view | | VariantDto[] where `currentStock − reservedStock ≤ minStock` | Notification `LOW_STOCK` fired once per crossing (dedupe key `low:{variantId}`) |
| INV-08 | GET /inventory/valuation | inventory.valuation | asOf? (current only) | `{rows:[{variant,qty,unitCost,value}],total}` | |

## 12. SUPPLIERS & PROCUREMENT
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| SUP-01 | GET /suppliers | suppliers.view | q,status | Page<SupplierDto{id,code,name,contact,phone,paymentTerms,status,outstanding?}> | `outstanding` requires `supplier_payments.view` |
| SUP-02 | POST /suppliers | suppliers.manage | `{name,contactPerson?,phonePrimary?,phoneSecondary?,email?,address?,paymentTermsId?,bank?:{name,branch,accountName,accountNo},notes?,openingBalance?:Money}` | SupplierDto | Bank fields stored encrypted/visible only with `suppliers.view_bank`; opening balance ⇒ ledger OPENING_BALANCE |
| SUP-03 | GET /suppliers/:id | suppliers.view | | SupplierDto+`{products,summary:{poCount,grnCount,totalPurchases,returns,payments,outstanding}}` | summary money needs `supplier_payments.view` |
| SUP-04 | PATCH /suppliers/:id | suppliers.manage | partial + version | SupplierDto | |
| SUP-05 | POST /suppliers/:id/deactivate | suppliers.manage | | SupplierDto | Never deleted (history) |
| SUP-06 | POST /suppliers/:id/activate | suppliers.manage | | SupplierDto | |
| SUP-07 | GET /suppliers/:id/statement | supplier_payments.view | from,to,format=json|pdf|xlsx | `{opening,entries:[{date,type,ref,debit,credit,balance}],closing}` | |
| SUP-08 | PUT /suppliers/:id/products | suppliers.manage | `{items:[{variantId,supplierSku?}]}` | `SupplierProductDto[]` | `lastPurchaseCost` updated by GRN post |
| PO-01 | GET /purchase-orders | purchasing.view | q,supplierId,status[],from,to | Page<POLite> | |
| PO-02 | POST /purchase-orders | purchasing.create_po | `{supplierId,orderDate?,expectedDate?,items:[{variantId,orderedQty,expectedUnitCost,discount?}],discountTotal?,deliveryCharges?,otherCharges?,notes?,supplierNotes?,clientUuid?}` | 201 PODto | status DRAFT; `total = Σ(qty×cost − discount) − discountTotal + deliveryCharges + otherCharges`; expected cost visible only with `products.view_cost`? PO values need `purchasing.view` + `supplier_payments.view`? — PO monetary values require `purchasing.approve_po` or `suppliers.manage` or `supplier_payments.view` (financial); others see quantities only |
| PO-03 | GET /purchase-orders/:id | purchasing.view | | PODto `{...,items:[{…,orderedQty,receivedQty,outstandingQty}],grns:Ref[]}` | |
| PO-04 | PATCH /purchase-orders/:id | purchasing.create_po | partial + version + `reason?` | PODto | DRAFT: free edit; APPROVED/SENT/PARTIALLY_RECEIVED: only qty/date/notes, requires `purchasing.approve_po` + reason; CLOSED/CANCELLED immutable; audited |
| PO-05 | POST /purchase-orders/:id/submit | purchasing.create_po | | PODto | DRAFT→PENDING_APPROVAL if `total ≥ po.approval_threshold` AND threshold>0 AND actor lacks approve; otherwise → APPROVED directly (single-user) |
| PO-06 | POST /purchase-orders/:id/approve | purchasing.approve_po | `{note?}` | PODto | PENDING_APPROVAL→APPROVED |
| PO-07 | POST /purchase-orders/:id/mark-sent | purchasing.create_po | `{sentVia?:'EMAIL'|'WHATSAPP'|'PRINT'|'OTHER'}` | PODto | APPROVED→SENT (sharing happens outside system) |
| PO-08 | POST /purchase-orders/:id/cancel | purchasing.create_po | `{reason}` | PODto | Not if any POSTED GRN; stays visible |
| PO-09 | POST /purchase-orders/:id/close | purchasing.create_po | `{reason?}` | PODto | Closes partially received PO with outstanding qty |
| PO-10 | GET /purchase-orders/:id/pdf | purchasing.view | | pdf | Supplier-friendly: business header, PO no., supplier, items (SKU, name, variant, qty, unit cost, line total), totals, supplierNotes; no internal notes |
| PO-11 | GET /purchase-orders/:id/receivable | purchasing.receive_grn | | `{items:[{poItemId,variantId,sku,name,orderedQty,previouslyReceived,outstanding,expectedUnitCost}]}` | Used to prefill GRN |
| GRN-01 | GET /grns | purchasing.view | q,supplierId,poId,status,from,to | Page<GRNLite> | |
| GRN-02 | POST /grns | purchasing.receive_grn | `{poId?,supplierId (required if no poId),receivedDate?,supplierInvoiceNo?,deliveryNoteNo?,items:[{poItemId?,variantId,receivedQty,rejectedQty?=0,unitCost}],landedCosts?:[{description,amount,payableToSupplier,paymentMethodId?}],allocationMethod?,notes?,clientUuid?}` | 201 GRNDto (DRAFT) | Direct GRN (no poId) allowed only if `po.allow_direct_grn`; landedCosts only if `grn.allow_landed_costs`; `rejectedQty ≤ receivedQty`; `receivedQty` may exceed outstanding ⇒ warning flag `overReceipt:true` (allowed, highlighted); computes variance fields `qtyVariance=received−outstanding`, `costVariance=unitCost−expectedUnitCost` |
| GRN-03 | GET /grns/:id | purchasing.view | | GRNDto | Cost fields need financial perms |
| GRN-04 | PATCH /grns/:id | purchasing.receive_grn | partial + version | GRNDto | DRAFT only (409 `GRN_POSTED`) |
| GRN-05 | POST /grns/:id/post 🔒 | purchasing.post_grn | `{}` | GRNDto | **Atomic algorithm:** lock GRN row (`status=DRAFT` else 409 `GRN_ALREADY_POSTED`) → landed cost allocation (BY_VALUE: `lc_i = LC × (acc_i×cost_i)/Σ(acc×cost)`; BY_QTY proportional to accepted qty) ⇒ `effectiveUnitCost = unitCost + lc_i/acc_i` → for each variant: stock +acceptedQty (`STOCK_RECEIVED`, unique guard), WAC update (see §11), `cost_history`, `supplier_products.lastPurchaseCost` → update `po_items.received_qty`, PO status (PARTIALLY_RECEIVED / FULLY_RECEIVED) → `payableAmount = Σ(acc×unitCost) + Σ landedCosts where payableToSupplier` → `supplier_ledger` entry (+payable, dueDate = receivedDate + terms days) → for non-supplier landed costs create expense (category "Inbound Freight (Capitalized)", is_capitalized=true, source GRN_LANDED_COST) → rejected qty never enters stock → selling prices untouched; notification `COST_CHANGED` listing variants whose cost changed (to users with `products.update_price`) |
| GRN-06 | POST /grns/:id/reverse 🔒 | purchasing.reverse_grn | `{reason}` | GRNDto | POSTED→REVERSED; deducts accepted qty (`GRN_REVERSAL`) — if stock insufficient 409 (use supplier return instead); reverses ledger (`GRN_REVERSAL`), PO received_qty, reverses WAC (cost_history REVERSAL); blocked if payments allocated (must void payment first) |
| GRN-07 | DELETE /grns/:id | purchasing.receive_grn | | 204 | DRAFT only (soft delete) |
| GRN-08 | GET /grns/:id/pdf | purchasing.view | | pdf | |
| SRT-01 | GET /supplier-returns | purchasing.view | supplierId,from,to | Page | |
| SRT-02 | POST /supplier-returns 🔒 | purchasing.supplier_return | `{supplierId,grnId?,returnDate?,reason,items:[{variantId,quantity,unitCost?}],notes?}` | 201 | Stock − qty (`SUPPLIER_RETURN`); supplier ledger `RETURN` (−payable, debit note); unitCost defaults to GRN cost; cannot exceed available stock/GRN qty |
| SRT-03 | GET /supplier-returns/:id | purchasing.view | | | |
| SPAY-01 | GET /supplier-payments | supplier_payments.view | supplierId,from,to,status | Page | |
| SPAY-02 | POST /supplier-payments 🔒 | supplier_payments.create | `{supplierId,paymentDate?,amount,paymentMethodId,reference?,receiptFileId?,notes?,allocations?:[{grnId,amount}],clientUuid?}` | 201 | Σ allocations ≤ amount; remainder = advance (grnId NULL); allocation ≤ GRN outstanding; CASH method: if `affects_cash_drawer` requires open shift ⇒ auto CASH_OUT movement (reason Supplier payment) linked, **no expense row**; ledger `PAYMENT`(−payable); partial & advance supported |
| SPAY-03 | GET /supplier-payments/:id | supplier_payments.view | | | |
| SPAY-04 | POST /supplier-payments/:id/void 🔒 | supplier_payments.create + accounts.financial | `{reason}` | | Ledger `PAYMENT_VOID`; reverses linked cash movement via ADJUSTMENT_IN if shift closed |
| SPAY-05 | GET /suppliers/payables | supplier_payments.view | supplierId?,overdueOnly? | `{total,buckets:{current,d1_30,d31_60,d61_90,d90plus},rows:[{supplier,balance,overdue,oldestDue}]}` | Aging from ledger due dates |

## 13. EXPENSES, PERIODS, CASH SUMMARY
**Rules:** expense number `GT-EXP-######`; categories with `affects_pl=false` or `is_capitalized` are excluded from P&L operating expenses (prevents double counting with COGS/payables); courier charges are recorded automatically from shipments, UI warns on "Delivery expenses". Approval: if actor lacks `expenses.approve` and setting `expenses.approval_threshold>0` and amount ≥ threshold ⇒ PENDING; otherwise NOT_REQUIRED/APPROVED.
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| EXP-01 | GET /expenses | expenses.view | q,categoryId,from,to,approvalStatus,methodId,source | Page<ExpenseDto> | |
| EXP-02 | POST /expenses 🔒 | expenses.create | `{expenseDate,categoryId,description,amount,paymentMethodId,receiptFileId?,notes?,clientUuid?}` | 201 | CASH on drawer method ⇒ requires open shift & creates linked CASH_OUT movement (reason Petty expense) — single entry; system categories not selectable |
| EXP-03 | GET /expenses/:id | expenses.view | | ExpenseDto | |
| EXP-04 | PATCH /expenses/:id 🔒 | expenses.update | partial + version | ExpenseDto | Not when approved & period closed |
| EXP-05 | POST /expenses/:id/approve | expenses.approve | `{note?}` | ExpenseDto | |
| EXP-06 | POST /expenses/:id/reject | expenses.approve | `{reason}` | ExpenseDto | |
| EXP-07 | POST /expenses/:id/archive 🔒 | expenses.archive | `{reason}` | 204 | Soft; linked cash movement gets ADJUSTMENT_IN if shift closed |
| EXP-08 | GET /expenses/export | expenses.view + reports.export | filters+format | file | |
| PER-01 | GET /financial-periods | accounts.financial | type,year | `{id,type,periodStart,periodEnd,status,closedBy,closedAt}[]` | |
| PER-02 | POST /financial-periods/close | accounts.close_period | `{periodType:'DAY'|'MONTH',date}` | PeriodDto | Cannot close if open shifts or DRAFT-only pending items exist in range? → blocks if any OPEN shift in range (409 `OPEN_SHIFTS`); closing a MONTH locks all days; closed period locks: payments, store sales, expenses, shifts, GRNs, supplier payments, credit entries, stock adjustments dated within |
| PER-03 | POST /financial-periods/:id/reopen | accounts.reopen_period | `{reason}` | PeriodDto | Audited |
| ACC-01 | GET /accounts/cash-summary | accounts.financial | `date,registerId?` | `{date,cashSales,cashReceivedOrders,cashExpenses,cashMovements:{in,out,deposits},refunds,shifts:[{shiftId,expected,counted,discrepancy}],differencesRequiringReview:number}` | Incorporates shift reconciliation |

## 14. DASHBOARD, REPORTS
| ID | Route | Perm | Request | Response |
|---|---|---|---|---|
| DSH-01 | GET /dashboard | dashboard.view | `preset=today|yesterday|this_week|this_month|last_month|this_year|custom`,`from?`,`to?` | `{range,operational?:{orderCounts:{[status]:n},awaitingVerification,returnedForCorrection,verificationActivity:{approved,rejected,returnedForCorrection,byUser?:[]},suspiciousAlerts,pendingCodSettlements,bankTransfersAwaiting,lowStock,failedDeliveries,openLeads,overdueCallbacks,openShifts,latestShiftDiscrepancy?,posAwaitingReceipt,supplierPayablesDue,ordersByCourier:[{courier,count}],ownFollowupQueue:{overdue,dueToday}},financial?:{totalSales,cashReceived,bankTransfersReceived,codPendingSettlement,totalExpenses,productCosts,grossProfit,netProfit,daily:[{date,sales,netProfit}]}}` |
Dashboard composition by permission: operational blocks by respective view perms (Order Checker: verification-focused counts only; Data Entry: own entered orders, returned-for-correction, own follow-up queue, pending offline sync is client-side); `financial` only with `dashboard.financial` AND `accounts.financial`.
| RPT-01 | GET /reports | reports.view | | `{key,title,category,isFinancial,params:string[]}[]` filtered by the user's `reports.<key>` perms |
| RPT-02 | GET /reports/:key | reports.view + reports.<key> (+accounts.financial if financial) | `from,to,format=json|pdf|xlsx|csv` + report params, page,limit | `{title,params,columns:[{key,label,type}],rows:[…],totals?:{},meta}`; non-json ⇒ file; export also requires `reports.export` |
**Report registry (key → measures/columns/params):**
`orders` (orderNo,date,customer,status,courier,payment,total,createdBy; params status,courierId,createdBy) · `customers` (code,name,phone,orders,delivered,cancelled,failed,returned,riskLabel) · `suspicious_customers` (customer,label,indicators,lastReview) · `deliveries` (waybill/ref,order,courier,type,status,source,booked,delivered,days) · `returns` (no,order,reason,condition,restocked,financialImpact*) · `store_sales` (invoice,ext ref,date,staff,method,total,discount) · `sales_performance` (period buckets: day/week/month/year via `groupBy`, by product/staff/channel/payment/status; gross,discount,net,orders,units) · `expenses` (category,date,amount,staff) · `profit_loss` (see formula) · `inventory` (sku,name,stock,reserved,min,status) · `stock_movements` · `cod_settlements` (courier,order,expected,collected,settled,outstanding,discrepancy) · `bank_transfers` (order,ref,amount,status,verifiedBy) · `staff_activity` (user,orders entered,verified,rejected,store sales,returns,adjustments,expenses) · `leads` (created,confirmed,onHold,lost by source/staff; conversionRate; avgAttemptsToConfirm; noAnswerRate; returnRateConfirmedAfterCall vs withoutCall; codRefusalRateSame) · `shifts` (register,cashier,open/close,expected,counted,discrepancy,review) · `procurement` (PO by supplier/status, outstanding PO qty, GRN history, ordered-vs-received variance, cost history by variant, purchases by period — `section` param) · `courier_performance` (courier,delivered%,failed%,returned%,avgDays,courierCharges,codSettlementDays) · `delivery_performance` (same + failure reasons) · `credit_receivables` (customer,limit,balance,aging) · `supplier_payables` (supplier,balance,aging) · `supplier_payments` · `cash_summary` · `product_cost` (variant,cost,sold,cogs) · `refunds` · `inventory_valuation`.
**profit_loss formula (period by recognition date):** Recognition: courier orders when DELIVERED (by delivered date `tracking_entries.occurredAt`), store sales COMPLETED by `saleDate` (voided excluded); returns after delivery reverse revenue on return completion date. `GrossSales=Σ qty×unitPrice`; `Discounts=Σ discountTotal`; `NetSales=Gross−Discounts`; `COGS=Σ qty×unit_cost` (minus restocked-return cost); `GrossProfit=NetSales−COGS`; `DeliveryIncome=Σ deliveryChargeAmount` (recognized courier orders); `CourierCosts=Σ shipments.courier_charge` (dispatched in period, including returned); `DeliveryMargin=DeliveryIncome−CourierCosts` (e.g. 450−300=150); `OperatingExpenses=Σ APPROVED/NOT_REQUIRED expenses where category.affects_pl && !is_capitalized` (grouped by category); `InventoryWriteOffs=Σ|negative adjustments (DAMAGED/MANUAL/CORRECTION)|×cost + non-resellable returns cost`; `BadDebt=credit write-offs`; `CashVariance=Σ APPROVED shift discrepancies (shortage negative)`; `NetProfit=GrossProfit+DeliveryMargin−OperatingExpenses−InventoryWriteOffs−BadDebt+CashVariance`. Supplier payments and GRN values never appear as expenses (inventory asset → COGS on sale).

## 15. NOTIFICATIONS, SEARCH, TASKS, SAVED FILTERS
**Notification types (rules key):** NEW_ORDER_AWAITING_VERIFICATION, ORDER_RETURNED_FOR_CORRECTION, ORDER_APPROVED, COURIER_BOOKING_FAILED, COURIER_BOOKING_CONFIRMED, DELIVERY_STATUS_CHANGED, DELIVERY_FAILED, RETURN_RECORDED, LOW_STOCK, COD_SETTLEMENT_PENDING, COD_DISCREPANCY, BANK_TRANSFER_AWAITING, SYNC_FAILED, CALLBACK_DUE, CALLBACK_OVERDUE, LEAD_ATTEMPT_LIMIT, LEAD_AUTOCLOSE_WARNING, SHIFT_DISCREPANCY, SHIFT_LEFT_OPEN, SHIFT_OPENING_DIFFERENCE, PO_APPROVAL_NEEDED, PO_OVERDUE, GRN_VARIANCE, SUPPLIER_PAYMENT_DUE, COURIER_STATUS_UNMAPPED, COST_CHANGED, STOCK_NEGATIVE_AFTER_SYNC, TASK_ASSIGNED, RISK_REFERRED. Recipients: rule roles ∩ users holding relevant view permission (+ assignee/creator where relevant).
| ID | Route | Perm | Request | Response |
|---|---|---|---|---|
| NTF-01 | GET /notifications | auth | isRead?,type?,page | Page<{id,type,title,body,entity:{type,id,url},severity,isRead,createdAt}> |
| NTF-02 | GET /notifications/unread-count | auth | | `{count}` |
| NTF-03 | POST /notifications/:id/read | auth | | 204 |
| NTF-04 | POST /notifications/read-all | auth | | 204 |
| NTF-05 | GET /notifications/rules · PUT /notifications/rules | settings.manage | `{rules:[{type,enabled,roleIds}]}` | rules[] |
| SRCH-01 | GET /search | auth | `q (≥2 chars),limit=5` | `{orders[],customers[],shipments[](waybill/tracking ref),products[](name/sku/barcode),variants[],storeSales[](invoice/external ref),purchaseOrders[],grns[],suppliers[]}` each `{id,title,subtitle,url}`; each group only if user has the group's view permission |
| TSK-01 | GET /tasks | auth | mine?=true,status,type | Page<TaskDto> |
| TSK-02 | POST /tasks | tasks.assign | `{taskType,title,entityType?,entityId?,assignedTo,dueAt?,note?}` | TaskDto (notifies) |
| TSK-03 | PATCH /tasks/:id | auth (assignee/assigner) | `{status?,note?}` | TaskDto |
| TSK-04 | GET /tasks/counts | auth | | `{open,overdue}` |
| SF-01 | GET /saved-filters | auth | module | `{id,name,filters,isShared}[]` |
| SF-02 | POST /saved-filters | auth | `{module,name,filters,isShared?}` | row (isShared needs settings.manage) |
| SF-03 | DELETE /saved-filters/:id | owner | | 204 |

## 16. SETTINGS (all require `settings.view` to read, `settings.manage` to write; every change → `settings_history`)
| ID | Route | Request | Response | Rules |
|---|---|---|---|---|
| SET-01 | GET /settings/system | | `{[key]:value}` | |
| SET-02 | PUT /settings/system | `{values:{[key]:value}}` | same | Validates known keys & types (zod registry); history per key |
| SET-03 | GET /settings/history | entity?,key?,from,to,page | Page<{entity,key,previous,new,changedBy,changedAt}> | |
| SET-04 | GET /settings/numbering | | `[{key,prefix,padding,nextValue,includeYear}]` | |
| SET-05 | PATCH /settings/numbering/:key | `{prefix?,padding?,nextValue?(only increase)}` | row | Affects future numbers only |
| SET-06 | GET/PATCH /settings/business | `{name,address,phone,email,website?,logoFileId?,receiptFooter?,superAdminPasscode?}` | business profile (passcode is never returned) | Changes to protected identity/contact fields and website require a timing-safe match to `SUPER_ADMIN_PASSCODE`; receipt-footer-only edits do not. This does not change login credentials. |
**Generic config resources** (slug → table; same 7 routes each): `GET /settings/{slug}?includeInactive=true` · `POST /settings/{slug}` · `GET /settings/{slug}/:id` · `PATCH /settings/{slug}/:id` · `POST /settings/{slug}/:id/activate|deactivate` · `PUT /settings/{slug}/reorder {ids[]}` · `POST /settings/{slug}/:id/set-default` (only default-capable). IDs `SET-<slug>`. Rules: system rows (`is_system`) cannot be deleted/deactivated; no DELETE (deactivate only); changes never alter historical docs (documents hold snapshots). Slugs & body fields:
`delivery-charges {name,amount,isDefault?,restricted?}` · `payment-methods {name,code,kind,requiresVerification,affectsCashDrawer}` · `expense-categories {name,code,affectsPl}` · `return-reasons {name,isCustomerRefusal}` · `product-categories {name,parentId?}` · `risk-labels {name,code,severity,color,blocksBooking}` · `order-statuses {code(immutable),label,color,sortOrder,isActive}` (create custom non-system statuses allowed only in stage PRE_DISPATCH) · `lead-sources {name,code}` · `followup-statuses {name,code,requiresCallbackAt,requiresReason,isTerminal}` · `call-outcomes {name,code,countsAsUnanswered,isConfirmation}` · `cash-out-reasons {name,code,createsExpense,expenseCategoryId?,isSupplierPayment,isOwnerWithdrawal}` · `payment-terms {name,days}` · `discount-presets {name,type,value}` · `attributes {name}` + `POST/PATCH /settings/attributes/:id/values {value,sortOrder,isActive}` · `label-templates {name,kind,courierId?,paper,widthMm,heightMm,columns,rows,marginTopMm,marginLeftMm,gapXMm,gapYMm,symbology,fields[],isDefault}` · `registers {name,branchId,locationNote}` · `branches {name,code}`.

## 17. AUDIT, FILES, IMPORT, BACKUP, SYNC, HEALTH
| ID | Route | Perm | Request | Response | Rules |
|---|---|---|---|---|---|
| AUD-01 | GET /audit-logs | audit.view | userId,entityType,entityId,action,from,to | Page<{id,occurredAt,user,action,entityType,entityId,summary,ip}> | |
| AUD-02 | GET /audit-logs/:id | audit.view | | full before/after diff | Sensitive keys masked |
| AUD-03 | GET /activity/daily-summary | audit.view | date | `{perUser:[{user,ordersEntered,verified,rejected,storeSales,returns,stockAdjustments,expenses,leadsCreated,callsLogged}],importantChanges:[audit rows]}` | |
| AUD-04 | GET /login-history | audit.view | userId,success,from,to | Page | |
| AUD-05 | GET /activity/staff/:userId | audit.view | from,to | Page<audit rows> | Staff activity history |
| FILE-01 | POST /files | auth | multipart `file`, `entityType?`, `entityId?`, `kind?` | AttachmentDto | Max 4 MB; allow pdf/jpeg/png/webp; sniff magic bytes (file-type) & reject mismatch; random key; entity must exist & caller must have permission on entity (else orphan allowed temporarily, linked on entity save via fileId, purged after 24 h) |
| FILE-02 | GET /files/:id | auth (permission of owning entity) | | 302 → signed URL (TTL 5 min) | |
| FILE-03 | DELETE /files/:id | uploader or settings.manage | | 204 | Soft; blocked if entity locked by closed period |
| FILE-04 | GET /files | auth | entityType,entityId | AttachmentDto[] | |
| IMP-01 | POST /imports | products.import|customers.export? → products.import / customers.update | multipart `importType,file(csv|xlsx)` | ImportJobDto | Stores file; runs validation → status VALIDATED |
| IMP-02 | GET /imports/:id | same | | `{status,totalRows,validRows,errorRows,report:[{line,field,message,duplicateOf?}]}` | Validation: required cols, types, duplicate SKU/barcode/phone within file & DB, unknown category/attribute values |
| IMP-03 | POST /imports/:id/commit | same | `{skipInvalid:boolean}` | ImportJobDto | Atomic per file when `skipInvalid=false`; products ⇒ variants (OPENING_STOCK if qty column) |
| IMP-04 | GET /imports/templates/:type | same | | csv | |
| IMP-05 | GET /imports | same | | Page<ImportJobDto> | |
| BKP-01 | GET /backups | backups.manage | | Page<BackupDto> | |
| BKP-02 | POST /backups/run | backups.manage | `{kind}` | 202 BackupDto | |
| BKP-03 | GET /backups/:id/download-url | backups.manage | | `{url,expiresAt}` | audited |
| BKP-04 | POST /backups/:id/mark-restore-tested | backups.manage | `{note}` | BackupDto | |
| SYNC-01 | GET /sync/bootstrap | auth | | `{cursor,settings:{...client-needed},statuses,paymentMethods,deliveryCharges,couriers,leadSources,followupStatuses,callOutcomes,districts,categories,attributes,registers,cashOutReasons,riskLabels,expenseCategories,returnReasons,paymentTerms,discountPresets,branches,customers:[{id,code,name,phone1,phone2,riskLabel,addresses[]}](recent 5000 or full),variants:[VariantDto-lite incl. barcode,price,stock],labelTemplates}` | Fields obey permissions (cost omitted); non-system inactive rows excluded |
| SYNC-02 | GET /sync/pull | auth | `since=<cursor>` | `{cursor,upserts:{customers,variants,...},deletes:{...}}` | Delta by `updated_at` |
| SYNC-03 | POST /sync/push | auth | `{deviceId,operations:[{clientUuid,opType,payload,dependsOn?:UUID[],baseVersion?,clientCreatedAt,tempIds?:{[tmpId]:string}}]}` | `{results:[{clientUuid,status:'SUCCESS'|'FAILED'|'CONFLICT'|'SKIPPED_DUPLICATE',error?:{code,message},result?:{entityId,number?,idMap?:{[tmpId]:UUID}}}]}` | Process in array order within one request; each op in own tx; `clientUuid` UQ ⇒ replay returns stored result (idempotent); `dependsOn` failed/conflict ⇒ op FAILED `DEPENDENCY_FAILED` (retryable); tmp ids (`tmp:<uuid>`) resolved through idMap of earlier ops; authorization checked per op as the pushing user (op needs the same permission as its online route); conflicts: ops carrying `baseVersion` ≠ current `version` ⇒ CONFLICT + `sync_conflicts` row (no overwrite). **opTypes → route semantics:** CUSTOMER_CREATE(CUS-02), LEAD_CREATE & ORDER_CREATE(ORD-02), CALL_LOG_CREATE(LD-03), FOLLOWUP_UPDATE(LD-02), STORE_SALE_CREATE(SS-02, offline=true), STORE_VISIT_CREATE(SS-08), SHIFT_OPEN(SH-03), SHIFT_MOVEMENT_CREATE(SH-06), SHIFT_CLOSE(SH-08), GRN_DRAFT_CREATE(GRN-02), MANUAL_DISPATCH_CREATE(DEL-04), ORDER_NOTE_CREATE(ORD-14), PAYMENT_RECORD(PAY-02), EXPENSE_CREATE(EXP-02), ORDER_BOOKING_REQUEST(DEL-03: runs fresh central risk check + gate + stock; produces QUEUED shipment, never CONFIRMED), ORDER_SUBMIT(ORD-05). Online-only (rejected in queue UI): live risk check, API booking confirmation, tracking, bank verification, COD sync. |
| SYNC-04 | GET /sync/operations | auth | status,from,to | Page<SyncOpDto> (own; admin all) | |
| SYNC-05 | POST /sync/operations/:id/retry | auth | | SyncOpDto | Only FAILED |
| SYNC-06 | GET /sync/conflicts | sync.resolve | status | Page<ConflictDto{serverSnapshot,clientPayload,diff}> | |
| SYNC-07 | POST /sync/conflicts/:id/resolve | sync.resolve | `{resolution:'KEEP_SERVER'|'APPLY_CLIENT'|'MERGED',mergedPayload?,note}` | ConflictDto | APPLY_CLIENT re-applies op with current version; audited |
| HLT-01 | GET /health (public) | – | | `{status:'ok',time}` | Used for online detection |
| HLT-02 | GET /health/ready (public) | – | | `{db:'ok',redis:'ok'}` | |