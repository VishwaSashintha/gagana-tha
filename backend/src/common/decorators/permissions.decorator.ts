import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_ALL_KEY = 'permissions_all';
export const PERMISSIONS_ANY_KEY = 'permissions_any';

export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_ALL_KEY, permissions);

export const RequireAnyPermission = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_ANY_KEY, permissions);
