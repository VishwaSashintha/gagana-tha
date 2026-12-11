import { BullModule } from '@nestjs/bullmq';

export const QUEUE_NAMES = {
  COURIER_BOOKING: 'courier-booking',
  TRACKING_POLL: 'tracking-poll',
  COD_SYNC: 'cod-sync',
  RESERVATION_EXPIRY: 'reservation-expiry',
  LEAD_REMINDERS: 'lead-reminders',
  LEAD_AUTOCLOSE: 'lead-autoclose',
  SHIFT_WATCH: 'shift-watch',
  BACKUP: 'backup',
  PO_OVERDUE: 'po-overdue',
  EMAIL: 'email',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const ALL_QUEUE_NAMES: QueueName[] = Object.values(QUEUE_NAMES);

export const registeredBullQueues = BullModule.registerQueue(
  ...ALL_QUEUE_NAMES.map((name) => ({ name })),
);
