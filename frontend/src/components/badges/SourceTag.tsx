'use client';

import React from 'react';
import {
  resolveStatusVisual,
  SOURCE_TAG_STYLES,
} from '@/lib/constants/status';
import { VisualBadgePill } from './StatusIcon';

export type SourceTagType = 'API' | 'MANUAL' | 'SYSTEM' | string;

export interface SourceTagProps {
  source?: SourceTagType | null;
  size?: 'sm' | 'md';
  className?: string;
}

export function SourceTag({ source, size = 'sm', className }: SourceTagProps) {
  const normalized = (source || 'MANUAL').toUpperCase();
  const visual = resolveStatusVisual(SOURCE_TAG_STYLES, normalized);
  return <VisualBadgePill visual={visual} size={size} className={className} />;
}
