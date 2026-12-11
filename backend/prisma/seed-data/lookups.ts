import { PaymentKind, Prisma, PrismaClient } from '@prisma/client';

export async function seedLookups(prisma: PrismaClient): Promise<{
  mainBranchId: string;
}> {
  // 1. Branch & Register (§5.1)
  const branch = await prisma.branch.upsert({
    where: { code: 'MAIN' },
    update: { name: 'Main Branch', isDefault: true, isActive: true },
    create: { name: 'Main Branch', code: 'MAIN', isDefault: true, sortOrder: 1 },
  });

  const existingRegister = await prisma.register.findFirst({
    where: { name: 'Main Counter', branchId: branch.id },
  });
  if (!existingRegister) {
    await prisma.register.create({
      data: { name: 'Main Counter', branchId: branch.id, sortOrder: 1 },
    });
  }

  // 2. Order Status Config (§5.5)
  const statuses = [
    { code: 'LEAD_FOLLOWUP', label: 'Lead / Follow-Up', color: '#7C5CC4', stage: 'LEAD', sortOrder: 1, isSystem: true },
    { code: 'NEW', label: 'New', color: '#2B7BE4', stage: 'PRE_DISPATCH', sortOrder: 2, isSystem: true },
    { code: 'PENDING_VERIFICATION', label: 'Pending Verification', color: '#E08A00', stage: 'PRE_DISPATCH', sortOrder: 3, isSystem: true },
    { code: 'RETURNED_FOR_CORRECTION', label: 'Returned for Correction', color: '#F2A900', stage: 'PRE_DISPATCH', sortOrder: 4, isSystem: false },
    { code: 'VERIFIED', label: 'Verified', color: '#2A3F8F', stage: 'PRE_DISPATCH', sortOrder: 5, isSystem: false },
    { code: 'CONFIRMED', label: 'Confirmed', color: '#1F2F6B', stage: 'PRE_DISPATCH', sortOrder: 6, isSystem: true },
    { code: 'PROCESSING', label: 'Processing', color: '#2B7BE4', stage: 'PRE_DISPATCH', sortOrder: 7, isSystem: false },
    { code: 'READY_TO_DISPATCH', label: 'Ready to Dispatch', color: '#3A55B8', stage: 'PRE_DISPATCH', sortOrder: 8, isSystem: false },
    { code: 'DISPATCHED', label: 'Dispatched', color: '#2B7BE4', stage: 'SHIPPED', sortOrder: 9, isSystem: true },
    { code: 'IN_TRANSIT', label: 'In Transit', color: '#2B7BE4', stage: 'SHIPPED', sortOrder: 10, isSystem: false },
    { code: 'AT_DELIVERY_HUB', label: 'At Delivery Hub', color: '#2B7BE4', stage: 'SHIPPED', sortOrder: 11, isSystem: false },
    { code: 'OUT_FOR_DELIVERY', label: 'Out for Delivery', color: '#2B7BE4', stage: 'SHIPPED', sortOrder: 12, isSystem: false },
    { code: 'DELIVERED', label: 'Delivered', color: '#1E9E6A', stage: 'FINAL', sortOrder: 13, isSystem: true },
    { code: 'CANCELLED', label: 'Cancelled', color: '#7B8499', stage: 'FINAL', sortOrder: 14, isSystem: true },
    { code: 'DELIVERY_FAILED', label: 'Delivery Failed', color: '#D63B3B', stage: 'FINAL', sortOrder: 15, isSystem: false },
    { code: 'RETURN_REQUESTED', label: 'Return Requested', color: '#E08A00', stage: 'FINAL', sortOrder: 16, isSystem: false },
    { code: 'RETURNED', label: 'Returned', color: '#A94A4A', stage: 'FINAL', sortOrder: 17, isSystem: true },
  ];
  for (const s of statuses) {
    await prisma.orderStatusConfig.upsert({
      where: { code: s.code },
      update: { stage: s.stage, isSystem: s.isSystem },
      create: s,
    });
  }

  // 3. Payment Methods (§5.6)
  const paymentMethods = [
    { name: 'Cash', code: 'CASH', kind: PaymentKind.CASH, requiresVerification: false, affectsCashDrawer: true, isDefault: true, sortOrder: 1 },
    { name: 'Cash on Delivery', code: 'COD', kind: PaymentKind.COD, requiresVerification: false, affectsCashDrawer: false, isDefault: false, sortOrder: 2 },
    { name: 'Bank Transfer', code: 'BANK_TRANSFER', kind: PaymentKind.BANK_TRANSFER, requiresVerification: true, affectsCashDrawer: false, isDefault: false, sortOrder: 3 },
  ];
  for (const pm of paymentMethods) {
    await prisma.paymentMethod.upsert({
      where: { code: pm.code },
      update: {},
      create: pm,
    });
  }

  // 4. Delivery Charge Options (§5.7)
  const deliveryCount = await prisma.deliveryChargeOption.count();
  if (deliveryCount === 0) {
    await prisma.deliveryChargeOption.createMany({
      data: [
        { name: 'Standard Delivery', amount: new Prisma.Decimal('450.00'), isDefault: true, restricted: false, sortOrder: 1 },
        { name: 'Alternative Delivery', amount: new Prisma.Decimal('300.00'), isDefault: false, restricted: true, sortOrder: 2 },
        { name: 'Free Delivery', amount: new Prisma.Decimal('0.00'), isDefault: false, restricted: true, sortOrder: 3 },
      ],
    });
  }

  // 5. Risk Labels (§5.8)
  const riskLabels = [
    { name: 'Normal', code: 'NORMAL', severity: 0, color: '#1E9E6A', blocksBooking: false, isSystem: true, sortOrder: 1 },
    { name: 'Review Required', code: 'REVIEW_REQUIRED', severity: 1, color: '#E08A00', blocksBooking: false, isSystem: true, sortOrder: 2 },
    { name: 'Suspicious', code: 'SUSPICIOUS', severity: 2, color: '#D9622B', blocksBooking: false, isSystem: true, sortOrder: 3 },
    { name: 'Restricted', code: 'RESTRICTED', severity: 3, color: '#D63B3B', blocksBooking: true, isSystem: true, sortOrder: 4 },
  ];
  for (const rl of riskLabels) {
    await prisma.riskLabel.upsert({
      where: { code: rl.code },
      update: { isSystem: rl.isSystem },
      create: rl,
    });
  }

  // 6. Lead Sources, Follow-up Statuses, Call Outcomes (§5.9)
  const leadSources = [
    { name: 'WhatsApp', code: 'WHATSAPP', sortOrder: 1 },
    { name: 'Facebook', code: 'FACEBOOK', sortOrder: 2 },
    { name: 'Phone Call', code: 'PHONE_CALL', sortOrder: 3 },
    { name: 'Website', code: 'WEBSITE', sortOrder: 4 },
    { name: 'Walk-In Inquiry', code: 'WALK_IN_INQUIRY', sortOrder: 5 },
    { name: 'Referral', code: 'REFERRAL', sortOrder: 6 },
    { name: 'Other', code: 'OTHER', sortOrder: 7 },
  ];
  for (const ls of leadSources) {
    await prisma.leadSource.upsert({ where: { code: ls.code }, update: {}, create: ls });
  }

  const followupStatuses = [
    { name: 'Open / Follow-Up Required', code: 'OPEN_FOLLOWUP', requiresCallbackAt: false, requiresReason: false, isTerminal: false, isSystem: true, sortOrder: 1 },
    { name: 'No Answer', code: 'NO_ANSWER', requiresCallbackAt: false, requiresReason: false, isTerminal: false, isSystem: true, sortOrder: 2 },
    { name: 'Callback Scheduled', code: 'CALLBACK_SCHEDULED', requiresCallbackAt: true, requiresReason: false, isTerminal: false, isSystem: true, sortOrder: 3 },
    { name: 'On Hold', code: 'ON_HOLD', requiresCallbackAt: false, requiresReason: true, isTerminal: false, isSystem: true, sortOrder: 4 },
    { name: 'Customer Confirmed', code: 'CUSTOMER_CONFIRMED', requiresCallbackAt: false, requiresReason: false, isTerminal: true, isSystem: true, sortOrder: 5 },
    { name: 'Not Interested', code: 'NOT_INTERESTED', requiresCallbackAt: false, requiresReason: true, isTerminal: true, isSystem: true, sortOrder: 6 },
  ];
  for (const fs of followupStatuses) {
    await prisma.followupStatus.upsert({ where: { code: fs.code }, update: { isSystem: fs.isSystem }, create: fs });
  }

  const callOutcomes = [
    { name: 'Answered - Confirmed', code: 'ANSWERED_CONFIRMED', countsAsUnanswered: false, isConfirmation: true, isSystem: true, sortOrder: 1 },
    { name: 'Answered - Needs Time', code: 'ANSWERED_NEEDS_TIME', countsAsUnanswered: false, isConfirmation: false, isSystem: true, sortOrder: 2 },
    { name: 'Answered - Declined', code: 'ANSWERED_DECLINED', countsAsUnanswered: false, isConfirmation: false, isSystem: true, sortOrder: 3 },
    { name: 'No Answer', code: 'NO_ANSWER', countsAsUnanswered: true, isConfirmation: false, isSystem: true, sortOrder: 4 },
    { name: 'Busy', code: 'BUSY', countsAsUnanswered: true, isConfirmation: false, isSystem: true, sortOrder: 5 },
    { name: 'Switched Off', code: 'SWITCHED_OFF', countsAsUnanswered: true, isConfirmation: false, isSystem: true, sortOrder: 6 },
    { name: 'Wrong Number', code: 'WRONG_NUMBER', countsAsUnanswered: true, isConfirmation: false, isSystem: true, sortOrder: 7 },
    { name: 'Callback Requested', code: 'CALLBACK_REQUESTED', countsAsUnanswered: false, isConfirmation: false, isSystem: true, sortOrder: 8 },
  ];
  for (const co of callOutcomes) {
    await prisma.callOutcome.upsert({ where: { code: co.code }, update: { isSystem: co.isSystem }, create: co });
  }

  // 7. Return Reasons (§5.10)
  if ((await prisma.returnReason.count()) === 0) {
    await prisma.returnReason.createMany({
      data: [
        { name: 'Customer refused', isCustomerRefusal: true, sortOrder: 1 },
        { name: 'Customer unavailable', isCustomerRefusal: false, sortOrder: 2 },
        { name: 'Wrong address', isCustomerRefusal: false, sortOrder: 3 },
        { name: 'Wrong product', isCustomerRefusal: false, sortOrder: 4 },
        { name: 'Damaged product', isCustomerRefusal: false, sortOrder: 5 },
        { name: 'Changed mind', isCustomerRefusal: true, sortOrder: 6 },
        { name: 'Other', isCustomerRefusal: false, sortOrder: 7 },
      ],
    });
  }

  // 8. Expense Categories (§5.11)
  const expenseCategories = [
    { name: 'Delivery expenses', code: 'DELIVERY_EXPENSES', affectsPl: true, isSystem: false, sortOrder: 1 },
    { name: 'Packaging', code: 'PACKAGING', affectsPl: true, isSystem: false, sortOrder: 2 },
    { name: 'Product purchasing', code: 'PRODUCT_PURCHASING', affectsPl: false, isSystem: false, sortOrder: 3 },
    { name: 'Supplier Payments', code: 'SUPPLIER_PAYMENTS', affectsPl: false, isSystem: true, sortOrder: 4 },
    { name: 'Staff payments', code: 'STAFF_PAYMENTS', affectsPl: true, isSystem: false, sortOrder: 5 },
    { name: 'Rent', code: 'RENT', affectsPl: true, isSystem: false, sortOrder: 6 },
    { name: 'Electricity', code: 'ELECTRICITY', affectsPl: true, isSystem: false, sortOrder: 7 },
    { name: 'Water', code: 'WATER', affectsPl: true, isSystem: false, sortOrder: 8 },
    { name: 'Internet and telephone', code: 'INTERNET_TELEPHONE', affectsPl: true, isSystem: false, sortOrder: 9 },
    { name: 'Marketing', code: 'MARKETING', affectsPl: true, isSystem: false, sortOrder: 10 },
    { name: 'Transport', code: 'TRANSPORT', affectsPl: true, isSystem: false, sortOrder: 11 },
    { name: 'Maintenance', code: 'MAINTENANCE', affectsPl: true, isSystem: false, sortOrder: 12 },
    { name: 'Cash Shortage / Excess', code: 'CASH_VARIANCE', affectsPl: true, isSystem: true, sortOrder: 13 },
    { name: 'Inbound Freight (Capitalized)', code: 'INBOUND_FREIGHT_CAPITALIZED', affectsPl: false, isSystem: true, sortOrder: 14 },
    { name: 'Other', code: 'OTHER', affectsPl: true, isSystem: false, sortOrder: 15 },
  ];
  for (const ec of expenseCategories) {
    await prisma.expenseCategory.upsert({ where: { code: ec.code }, update: { isSystem: ec.isSystem }, create: ec });
  }

  const otherCat = await prisma.expenseCategory.findUnique({ where: { code: 'OTHER' } });

  // 9. Cash-Out / Cash-In Reasons (§5.12)
  const cashReasons = [
    { name: 'Petty expense', code: 'PETTY_EXPENSE', createsExpense: true, expenseCategoryId: otherCat?.id, isSupplierPayment: false, isOwnerWithdrawal: false, isSystem: false, sortOrder: 1 },
    { name: 'Owner withdrawal', code: 'OWNER_WITHDRAWAL', createsExpense: false, isSupplierPayment: false, isOwnerWithdrawal: true, isSystem: false, sortOrder: 2 },
    { name: 'Supplier payment', code: 'SUPPLIER_PAYMENT', createsExpense: false, isSupplierPayment: true, isOwnerWithdrawal: false, isSystem: false, sortOrder: 3 },
    { name: 'Change float adjustment', code: 'CHANGE_FLOAT_ADJ', createsExpense: false, isSupplierPayment: false, isOwnerWithdrawal: false, isSystem: false, sortOrder: 4 },
    { name: 'Change float', code: 'CHANGE_FLOAT', createsExpense: false, isSupplierPayment: false, isOwnerWithdrawal: false, isSystem: false, sortOrder: 5 },
    { name: 'Owner injection', code: 'OWNER_INJECTION', createsExpense: false, isSupplierPayment: false, isOwnerWithdrawal: false, isSystem: false, sortOrder: 6 },
    { name: 'Credit payment received', code: 'CREDIT_PAYMENT_RECEIVED', createsExpense: false, isSupplierPayment: false, isOwnerWithdrawal: false, isSystem: true, sortOrder: 7 },
    { name: 'Other', code: 'OTHER', createsExpense: false, isSupplierPayment: false, isOwnerWithdrawal: false, isSystem: false, sortOrder: 8 },
  ];
  for (const cr of cashReasons) {
    await prisma.cashOutReason.upsert({ where: { code: cr.code }, update: { isSystem: cr.isSystem }, create: cr });
  }

  // 10. Product Categories & Attributes (§5.13)
  if ((await prisma.productCategory.count()) === 0) {
    await prisma.productCategory.create({ data: { name: 'General', sortOrder: 1 } });
  }

  const attributes: Array<{ name: string; values: string[]; sortOrder: number }> = [
    { name: 'Size', values: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], sortOrder: 1 },
    { name: 'Color', values: ['Black', 'White', 'Red', 'Blue', 'Green', 'Yellow', 'Grey', 'Brown'], sortOrder: 2 },
    { name: 'Weight', values: ['100g', '250g', '500g', '1kg', '2kg'], sortOrder: 3 },
    { name: 'Material', values: ['Cotton', 'Polyester', 'Leather'], sortOrder: 4 },
  ];
  for (const attr of attributes) {
    const record = await prisma.attribute.upsert({
      where: { name: attr.name },
      update: {},
      create: { name: attr.name, sortOrder: attr.sortOrder },
    });
    for (let i = 0; i < attr.values.length; i++) {
      const value = attr.values[i];
      await prisma.attributeValue.upsert({
        where: { attributeId_value: { attributeId: record.id, value } },
        update: {},
        create: { attributeId: record.id, value, sortOrder: i + 1 },
      });
    }
  }

  // 11. Payment Terms (§5.16)
  if ((await prisma.paymentTerm.count()) === 0) {
    await prisma.paymentTerm.createMany({
      data: [
        { name: 'Cash', days: 0, sortOrder: 1 },
        { name: '14 Days', days: 14, sortOrder: 2 },
        { name: '30 Days', days: 30, sortOrder: 3 },
      ],
    });
  }

  // 12. Number Sequences (§2.2, §5.17)
  const sequences = [
    { key: 'ORDER', prefix: 'GT-ORD-', padding: 6 },
    { key: 'INVOICE', prefix: 'GT-INV-', padding: 6 },
    { key: 'CUSTOMER', prefix: 'GT-CUS-', padding: 6 },
    { key: 'PO', prefix: 'GT-PO-', padding: 6 },
    { key: 'GRN', prefix: 'GT-GRN-', padding: 6 },
    { key: 'RETURN', prefix: 'GT-RTN-', padding: 6 },
    { key: 'EXPENSE', prefix: 'GT-EXP-', padding: 6 },
    { key: 'SUPPLIER', prefix: 'GT-SUP-', padding: 6 },
    { key: 'SUPPLIER_RETURN', prefix: 'GT-SRT-', padding: 6 },
    { key: 'SUPPLIER_PAYMENT', prefix: 'GT-SPY-', padding: 6 },
    { key: 'STOCK_ADJ', prefix: 'GT-ADJ-', padding: 6 },
    { key: 'BARCODE', prefix: 'GT', padding: 8 },
  ];
  for (const seq of sequences) {
    await prisma.numberSequence.upsert({
      where: { key: seq.key },
      update: {},
      create: { key: seq.key, prefix: seq.prefix, padding: seq.padding, nextValue: 1n, includeYear: false },
    });
  }

  return { mainBranchId: branch.id };
}
