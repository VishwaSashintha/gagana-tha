export interface StatusVisualStyle {
  label: string;
  hex: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  iconName:
    | 'phone'
    | 'sparkles'
    | 'clock'
    | 'rotate-ccw'
    | 'badge-check'
    | 'check-circle'
    | 'package'
    | 'box'
    | 'truck'
    | 'map-pin'
    | 'navigation'
    | 'x-circle'
    | 'alert-triangle'
    | 'corner-down-left'
    | 'shield-check'
    | 'shield-alert'
    | 'hand'
    | 'cog'
    | 'arrow-up'
    | 'minus'
    | 'flame'
    | 'help-circle';
}

export const ORDER_STATUS_STYLES: Record<string, StatusVisualStyle> = {
  LEAD_FOLLOWUP: {
    label: 'Lead Follow-up',
    hex: '#7C5CC4',
    bgClass: 'bg-[#F1ECFA]',
    textClass: 'text-[#5C3FA8]',
    borderClass: 'border-[#D9CDF4]',
    iconName: 'phone',
  },
  NEW: {
    label: 'New',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'sparkles',
  },
  PENDING_VERIFICATION: {
    label: 'Pending Verification',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'clock',
  },
  RETURNED_FOR_CORRECTION: {
    label: 'Needs Correction',
    hex: '#F2A900',
    bgClass: 'bg-[#FFF1CC]',
    textClass: 'text-[#9A6800]',
    borderClass: 'border-[#F7DC94]',
    iconName: 'rotate-ccw',
  },
  VERIFIED: {
    label: 'Verified',
    hex: '#2A3F8F',
    bgClass: 'bg-[#E6EBFA]',
    textClass: 'text-[#2A3F8F]',
    borderClass: 'border-[#C8D3F5]',
    iconName: 'badge-check',
  },
  CONFIRMED: {
    label: 'Confirmed',
    hex: '#1F2F6B',
    bgClass: 'bg-[#E6EBFA]',
    textClass: 'text-[#1F2F6B]',
    borderClass: 'border-[#BECAF0]',
    iconName: 'check-circle',
  },
  PROCESSING: {
    label: 'Processing',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'package',
  },
  READY_TO_DISPATCH: {
    label: 'Ready to Dispatch',
    hex: '#3A55B8',
    bgClass: 'bg-[#E6EBFA]',
    textClass: 'text-[#2A3F8F]',
    borderClass: 'border-[#C8D3F5]',
    iconName: 'box',
  },
  DISPATCHED: {
    label: 'Dispatched',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'truck',
  },
  IN_TRANSIT: {
    label: 'In Transit',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'truck',
  },
  AT_DELIVERY_HUB: {
    label: 'At Delivery Hub',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'map-pin',
  },
  OUT_FOR_DELIVERY: {
    label: 'Out for Delivery',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'navigation',
  },
  DELIVERED: {
    label: 'Delivered',
    hex: '#1E9E6A',
    bgClass: 'bg-[#E3F6EE]',
    textClass: 'text-[#14744D]',
    borderClass: 'border-[#B6E8D4]',
    iconName: 'check-circle',
  },
  CANCELLED: {
    label: 'Cancelled',
    hex: '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'x-circle',
  },
  DELIVERY_FAILED: {
    label: 'Delivery Failed',
    hex: '#D63B3B',
    bgClass: 'bg-[#FDE7E7]',
    textClass: 'text-[#A62626]',
    borderClass: 'border-[#F7C2C2]',
    iconName: 'alert-triangle',
  },
  RETURN_REQUESTED: {
    label: 'Return Requested',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'corner-down-left',
  },
  RETURNED: {
    label: 'Returned',
    hex: '#A94A4A',
    bgClass: 'bg-[#F8EAEA]',
    textClass: 'text-[#8C3737]',
    borderClass: 'border-[#EAC8C8]',
    iconName: 'corner-down-left',
  },
  AWAITING_DISPATCH: {
    label: 'Awaiting Dispatch',
    hex: '#3A55B8',
    bgClass: 'bg-[#E6EBFA]',
    textClass: 'text-[#2A3F8F]',
    borderClass: 'border-[#C8D3F5]',
    iconName: 'box',
  },
  BOOKED: {
    label: 'Booked',
    hex: '#0F766E',
    bgClass: 'bg-[#DDF5F2]',
    textClass: 'text-[#0F766E]',
    borderClass: 'border-[#B0E4DD]',
    iconName: 'shield-check',
  },
  DISPATCHED_MANUAL: {
    label: 'Dispatched (Manual)',
    hex: '#8A5A00',
    bgClass: 'bg-[#FBF1DC]',
    textClass: 'text-[#8A5A00]',
    borderClass: 'border-[#F0D9AA]',
    iconName: 'hand',
  },
};

export const PAYMENT_STATUS_STYLES: Record<string, StatusVisualStyle> = {
  PAID: {
    label: 'Paid',
    hex: '#1E9E6A',
    bgClass: 'bg-[#E3F6EE]',
    textClass: 'text-[#14744D]',
    borderClass: 'border-[#B6E8D4]',
    iconName: 'check-circle',
  },
  COD_SETTLED: {
    label: 'COD Settled',
    hex: '#1E9E6A',
    bgClass: 'bg-[#E3F6EE]',
    textClass: 'text-[#14744D]',
    borderClass: 'border-[#B6E8D4]',
    iconName: 'check-circle',
  },
  PENDING: {
    label: 'Pending',
    hex: '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'clock',
  },
  UNPAID: {
    label: 'Unpaid',
    hex: '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'clock',
  },
  AWAITING_CONFIRMATION: {
    label: 'Awaiting Verification',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'clock',
  },
  PARTIALLY_PAID: {
    label: 'Partially Paid',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'clock',
  },
  COD_PENDING_SETTLEMENT: {
    label: 'COD Pending Settlement',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'clock',
  },
  FAILED: {
    label: 'Failed',
    hex: '#D63B3B',
    bgClass: 'bg-[#FDE7E7]',
    textClass: 'text-[#A62626]',
    borderClass: 'border-[#F7C2C2]',
    iconName: 'alert-triangle',
  },
  REFUNDED: {
    label: 'Refunded',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'rotate-ccw',
  },
  PARTIALLY_REFUNDED: {
    label: 'Partially Refunded',
    hex: '#2B7BE4',
    bgClass: 'bg-[#E4F0FD]',
    textClass: 'text-[#1E5FB8]',
    borderClass: 'border-[#BDD8FA]',
    iconName: 'rotate-ccw',
  },
  VOID: {
    label: 'Voided',
    hex: '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'x-circle',
  },
};

export const RISK_LABEL_STYLES: Record<string, StatusVisualStyle> = {
  NORMAL: {
    label: 'Normal',
    hex: '#1E9E6A',
    bgClass: 'bg-[#E3F6EE]',
    textClass: 'text-[#14744D]',
    borderClass: 'border-[#B6E8D4]',
    iconName: 'shield-check',
  },
  REVIEW_REQUIRED: {
    label: 'Review Required',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'alert-triangle',
  },
  SUSPICIOUS: {
    label: 'Suspicious',
    hex: '#D9622B',
    bgClass: 'bg-[#FDEEE6]',
    textClass: 'text-[#B54715]',
    borderClass: 'border-[#F6CCB7]',
    iconName: 'shield-alert',
  },
  RESTRICTED: {
    label: 'Restricted',
    hex: '#D63B3B',
    bgClass: 'bg-[#FDE7E7]',
    textClass: 'text-[#A62626]',
    borderClass: 'border-[#F7C2C2]',
    iconName: 'x-circle',
  },
};

export const PRIORITY_STYLES: Record<string, StatusVisualStyle> = {
  NORMAL: {
    label: 'Normal',
    hex: '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'minus',
  },
  HIGH: {
    label: 'High',
    hex: '#E08A00',
    bgClass: 'bg-[#FFF3DC]',
    textClass: 'text-[#9F6100]',
    borderClass: 'border-[#F7DDA8]',
    iconName: 'arrow-up',
  },
  URGENT: {
    label: 'Urgent',
    hex: '#D63B3B',
    bgClass: 'bg-[#FDE7E7]',
    textClass: 'text-[#A62626]',
    borderClass: 'border-[#F7C2C2]',
    iconName: 'flame',
  },
};

export const SOURCE_TAG_STYLES: Record<string, StatusVisualStyle> = {
  API: {
    label: 'Courier-confirmed',
    hex: '#0F766E',
    bgClass: 'bg-[#DDF5F2]',
    textClass: 'text-[#0F766E]',
    borderClass: 'border-[#B0E4DD]',
    iconName: 'shield-check',
  },
  MANUAL: {
    label: 'Manual',
    hex: '#8A5A00',
    bgClass: 'bg-[#FBF1DC]',
    textClass: 'text-[#8A5A00]',
    borderClass: 'border-[#F0D9AA]',
    iconName: 'hand',
  },
  SYSTEM: {
    label: 'System',
    hex: '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'cog',
  },
};

export function resolveStatusVisual(
  map: Record<string, StatusVisualStyle>,
  code: string | null | undefined,
  customLabel?: string | null,
  customHex?: string | null,
): StatusVisualStyle {
  const key = (code || '').toUpperCase();
  const base = map[key] ?? {
    label: customLabel || key.replace(/_/g, ' ') || 'Unknown',
    hex: customHex || '#7B8499',
    bgClass: 'bg-[#EEF0F4]',
    textClass: 'text-[#525A6D]',
    borderClass: 'border-[#DFE3EA]',
    iconName: 'help-circle' as const,
  };

  if (customLabel || customHex) {
    return {
      ...base,
      label: customLabel || base.label,
      hex: customHex || base.hex,
    };
  }
  return base;
}
