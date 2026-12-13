import { AuthUser } from '../../common/decorators/current-user.decorator';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';

describe('SettingsController business passcode handling', () => {
  const actor: AuthUser = {
    id: 'admin-1',
    email: 'admin@gt.lk',
    fullName: 'Admin',
    roleId: 'r-admin',
    roleName: 'Administrator',
    isSystemAdmin: true,
    branchId: null,
    tokenVersion: 1,
    permissions: ['*'],
  };

  it('forwards the business DTO, including the passcode, to the protected service method', async () => {
    const dto = {
      website: 'https://example.com',
      superAdminPasscode: 'supplied-only-by-the-request',
    };
    const updateBusinessSettings = jest.fn().mockResolvedValue({ website: dto.website });
    const controller = new SettingsController({
      updateBusinessSettings,
    } as unknown as SettingsService);

    await expect(controller.updateBusinessSettings(dto, actor)).resolves.toEqual({
      website: dto.website,
    });
    expect(updateBusinessSettings).toHaveBeenCalledWith(dto, actor);
  });
});
