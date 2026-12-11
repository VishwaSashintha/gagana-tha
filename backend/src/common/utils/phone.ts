import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';

const MOBILE_REGEX = /^(?:\+94|0094|94|0)?(7\d{8})$/;
const LANDLINE_REGEX = /^(?:\+94|0094|94|0)?([1-9]\d{8})$/;

export function stripPhonePunctuation(raw: string): string {
  return raw.replace(/[\s\-().]/g, '');
}

export function tryNormalizeSlPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = stripPhonePunctuation(raw.trim());
  if (!cleaned) return null;

  const mobileMatch = cleaned.match(MOBILE_REGEX);
  if (mobileMatch) {
    return `+94${mobileMatch[1]}`;
  }

  const landlineMatch = cleaned.match(LANDLINE_REGEX);
  if (landlineMatch && !landlineMatch[1].startsWith('7')) {
    return `+94${landlineMatch[1]}`;
  }

  return null;
}

export function normalizeSlPhone(raw: string, field = 'phonePrimary'): string {
  const normalized = tryNormalizeSlPhone(raw);
  if (!normalized) {
    throw AppError.validation(
      'Invalid Sri Lankan phone number',
      [{ field, message: 'Enter a valid Sri Lankan number (e.g. 0771234567)' }],
      ErrorCodes.INVALID_PHONE,
    );
  }
  return normalized;
}

export function formatSlPhoneDisplay(normalizedOrRaw: string | null | undefined): string {
  if (!normalizedOrRaw) return '';
  const normalized = tryNormalizeSlPhone(normalizedOrRaw) ?? normalizedOrRaw;
  const localMatch = normalized.match(/^\+94(\d{9})$/);
  if (!localMatch) return normalizedOrRaw;
  const local = `0${localMatch[1]}`;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
}
