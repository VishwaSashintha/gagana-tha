export function canRunSeed(
  nodeEnv: string | undefined,
  bootstrapEnabled: string | undefined,
): boolean {
  if (nodeEnv !== 'production') return true;
  return bootstrapEnabled?.trim().toLowerCase() === 'true';
}

export function shouldPreserveExistingAdmin(nodeEnv: string | undefined): boolean {
  return nodeEnv === 'production';
}

export function canRunProductionBootstrap(
  nodeEnv: string | undefined,
  bootstrapEnabled: string | undefined,
  existingAdminCount: number,
): boolean {
  if (nodeEnv !== 'production') return true;
  return (
    bootstrapEnabled?.trim().toLowerCase() === 'true' &&
    existingAdminCount === 0
  );
}
