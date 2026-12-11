'use client';

import React from 'react';
import {
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
} from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';

export interface PermissionGateProps {
  permission?: string;
  permissions?: readonly string[];
  mode?: 'all' | 'any';
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

export function PermissionGate({
  permission,
  permissions: requiredList,
  mode = 'all',
  fallback = null,
  children,
}: PermissionGateProps) {
  const { permissions } = useSession();

  let allowed = true;
  if (permission) {
    allowed = hasPermission(permissions, permission);
  }
  if (allowed && requiredList && requiredList.length > 0) {
    allowed =
      mode === 'any'
        ? hasAnyPermission(permissions, requiredList)
        : hasAllPermissions(permissions, requiredList);
  }

  return allowed ? <>{children}</> : <>{fallback}</>;
}
