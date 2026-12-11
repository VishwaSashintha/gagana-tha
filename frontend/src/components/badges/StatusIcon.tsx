'use client';

import {
  AlertTriangle,
  ArrowUp,
  BadgeCheck,
  Box,
  CheckCircle2,
  Clock,
  Cog,
  CornerDownLeft,
  Flame,
  Hand,
  HelpCircle,
  MapPin,
  Minus,
  Navigation,
  Package,
  Phone,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Truck,
  XCircle,
} from 'lucide-react';
import React from 'react';
import { StatusVisualStyle } from '@/lib/constants/status';
import { cn } from '@/lib/utils';

export function renderStatusIcon(iconName: StatusVisualStyle['iconName'], className = 'h-3.5 w-3.5 shrink-0') {
  switch (iconName) {
    case 'phone':
      return <Phone className={className} aria-hidden />;
    case 'sparkles':
      return <Sparkles className={className} aria-hidden />;
    case 'clock':
      return <Clock className={className} aria-hidden />;
    case 'rotate-ccw':
      return <RotateCcw className={className} aria-hidden />;
    case 'badge-check':
      return <BadgeCheck className={className} aria-hidden />;
    case 'check-circle':
      return <CheckCircle2 className={className} aria-hidden />;
    case 'package':
      return <Package className={className} aria-hidden />;
    case 'box':
      return <Box className={className} aria-hidden />;
    case 'truck':
      return <Truck className={className} aria-hidden />;
    case 'map-pin':
      return <MapPin className={className} aria-hidden />;
    case 'navigation':
      return <Navigation className={className} aria-hidden />;
    case 'x-circle':
      return <XCircle className={className} aria-hidden />;
    case 'alert-triangle':
      return <AlertTriangle className={className} aria-hidden />;
    case 'corner-down-left':
      return <CornerDownLeft className={className} aria-hidden />;
    case 'shield-check':
      return <ShieldCheck className={className} aria-hidden />;
    case 'shield-alert':
      return <ShieldAlert className={className} aria-hidden />;
    case 'hand':
      return <Hand className={className} aria-hidden />;
    case 'cog':
      return <Cog className={className} aria-hidden />;
    case 'arrow-up':
      return <ArrowUp className={className} aria-hidden />;
    case 'minus':
      return <Minus className={className} aria-hidden />;
    case 'flame':
      return <Flame className={className} aria-hidden />;
    default:
      return <HelpCircle className={className} aria-hidden />;
  }
}

export interface VisualBadgePillProps {
  visual: StatusVisualStyle;
  size?: 'sm' | 'md';
  customHex?: string | null;
  className?: string;
}

export function VisualBadgePill({
  visual,
  size = 'md',
  customHex,
  className,
}: VisualBadgePillProps) {
  const inlineStyle = customHex
    ? {
        borderColor: `${customHex}44`,
        backgroundColor: `${customHex}18`,
        color: customHex,
      }
    : undefined;

  return (
    <span
      style={inlineStyle}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border font-semibold whitespace-nowrap',
        size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs',
        !customHex && [visual.bgClass, visual.textClass, visual.borderClass],
        className,
      )}
    >
      {renderStatusIcon(visual.iconName, size === 'sm' ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0')}
      <span>{visual.label}</span>
    </span>
  );
}
