'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { PasswordField } from '@/components/auth/PasswordField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { useSession } from '@/lib/auth/session';
import type { components } from '@/types/api.generated';

type UpdateProfileRequest = components['schemas']['UpdateProfileDto'];
type ProfileTab = 'profile' | 'security';

export default function ProfilePage() {
  const t = useTranslations('auth');
  const router = useRouter();
  const { user, updateUser } = useSession();
  const protectedAdministrator = user?.role.name === 'Administrator';
  const forceChange = Boolean(user?.mustChangePassword);
  const [tab, setTab] = useState<ProfileTab>('profile');
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [locale, setLocale] = useState<UpdateProfileRequest['locale']>(
    user?.locale === 'si' || user?.locale === 'ta' ? user.locale : 'en',
  );
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [profileMessage, setProfileMessage] = useState('');
  const [securityMessage, setSecurityMessage] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setProfileMessage('');
    setIsSaving(true);
    try {
      const request: UpdateProfileRequest = {
        ...(!protectedAdministrator
          ? {
              fullName: fullName.trim(),
              phone: phone.trim() || undefined,
            }
          : {}),
        locale,
      };
      await api.patch<void>('/auth/me', request);
      document.cookie = `gt_locale=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${
        window.location.protocol === 'https:' ? '; Secure' : ''
      }`;
      updateUser(request);
      setProfileMessage(t('profileSaved'));
      router.refresh();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : t('unexpectedError'));
    } finally {
      setIsSaving(false);
    }
  }

  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSecurityMessage('');
    if (newPassword !== confirmation) {
      setError(t('passwordMismatch'));
      return;
    }
    if (
      newPassword.length < 10 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setError(t('passwordRequirements'));
      return;
    }
    setIsSaving(true);
    try {
      await api.post<void>('/auth/change-password', {
        currentPassword,
        newPassword,
      } satisfies components['schemas']['ChangePasswordDto']);
      updateUser({ mustChangePassword: false });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmation('');
      setSecurityMessage(t('passwordChanged'));
      if (forceChange) {
        router.replace('/');
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : t('unexpectedError'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className={forceChange ? 'mx-auto w-full max-w-xl' : 'mx-auto w-full max-w-3xl'}>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-n-900">{t('profileTitle')}</h1>
        {forceChange && <p className="mt-2 text-sm text-amber-800">{t('forcePasswordNotice')}</p>}
      </div>

      {!forceChange && !protectedAdministrator && (
        <div role="tablist" aria-label={t('profileTitle')} className="mb-5 flex gap-2 border-b">
          {(['profile', 'security'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => {
                setTab(value);
                setError('');
              }}
              className={`border-b-2 px-4 py-3 text-sm font-medium ${
                tab === value ? 'border-blue-700 text-blue-800' : 'border-transparent text-n-600'
              }`}
            >
              {value === 'profile' ? t('profileTab') : t('securityTab')}
            </button>
          ))}
        </div>
      )}

      {protectedAdministrator && !forceChange && (
        <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          The System Administrator identity and credentials are managed through the local environment and seed process.
        </p>
      )}

      {(!forceChange && (tab === 'profile' || protectedAdministrator)) ? (
        <form onSubmit={saveProfile} className="space-y-5 rounded-xl border bg-white p-5 shadow-sm md:p-7">
          <div className="space-y-2">
            <label htmlFor="profile-name" className="text-sm font-medium">{t('fullName')}</label>
            <Input
              id="profile-name"
              autoComplete="name"
              required
              disabled={protectedAdministrator}
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="profile-email" className="text-sm font-medium">{t('email')}</label>
            <Input id="profile-email" type="email" value={user?.email ?? ''} disabled />
          </div>
          <div className="space-y-2">
            <label htmlFor="profile-phone" className="text-sm font-medium">{t('phone')}</label>
            <Input
              id="profile-phone"
              type="tel"
              autoComplete="tel"
              disabled={protectedAdministrator}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="profile-locale" className="text-sm font-medium">{t('language')}</label>
            <select
              id="profile-locale"
              value={locale}
              onChange={(event) => setLocale(event.target.value as UpdateProfileRequest['locale'])}
              className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"
            >
              <option value="en">{t('english')}</option>
              <option value="si">{t('sinhala')}</option>
              <option value="ta">{t('tamil')}</option>
            </select>
          </div>
          {profileMessage && <p role="status" className="text-sm text-emerald-700">{profileMessage}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" disabled={isSaving}>{isSaving ? t('savingProfile') : t('saveProfile')}</Button>
        </form>
      ) : (
        <form onSubmit={changePassword} className="space-y-5 rounded-xl border bg-white p-5 shadow-sm md:p-7">
          <PasswordField
            id="current-password"
            label={t('currentPassword')}
            value={currentPassword}
            onChange={setCurrentPassword}
            autoComplete="current-password"
            showPasswordLabel={t('showPassword')}
            hidePasswordLabel={t('hidePassword')}
          />
          <PasswordField
            id="new-password"
            label={t('newPassword')}
            value={newPassword}
            onChange={setNewPassword}
            autoComplete="new-password"
            showPasswordLabel={t('showPassword')}
            hidePasswordLabel={t('hidePassword')}
          />
          <PasswordField
            id="confirm-new-password"
            label={t('confirmPassword')}
            value={confirmation}
            onChange={setConfirmation}
            autoComplete="new-password"
              showPasswordLabel={t('showPassword')}
              hidePasswordLabel={t('hidePassword')}
          />
          {securityMessage && <p role="status" className="text-sm text-emerald-700">{securityMessage}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" disabled={isSaving}>{isSaving ? t('savingPassword') : t('changePassword')}</Button>
        </form>
      )}
    </div>
  );
}
