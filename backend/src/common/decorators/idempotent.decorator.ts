import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_METADATA_KEY = 'is_idempotent_route';

export const Idempotent = () => SetMetadata(IDEMPOTENT_METADATA_KEY, true);
