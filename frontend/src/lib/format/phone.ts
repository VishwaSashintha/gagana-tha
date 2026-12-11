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

export function isValidSlPhone(raw: string | null | undefined): boolean {
  return tryNormalizeSlPhone(raw) !== null;
}

export function formatSlPhoneDisplay(raw: string | null | undefined): string {
  if (!raw) return '';
  const normalized = tryNormalizeSlPhone(raw);
  if (!normalized) return raw;
  const digits = normalized.slice(3); // 9 digits after +94
  return `0${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
}
