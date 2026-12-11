'use client';

import {
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
} from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';

export function usePermission(permission: string): boolean {
  const { permissions } = useSession();
  return hasPermission(permissions, permission);
}

export function useAnyPermission(candidates: readonly string[]): boolean {
  const { permissions } = useSession();
  return hasAnyPermission(permissions, candidates);
}

export function useAllPermissions(required: readonly string[]): boolean {
  const { permissions } = useSession();
  return hasAllPermissions(permissions, required);
}
