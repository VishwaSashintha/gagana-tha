import { AppError } from '../errors/app-error';

export function validatePasswordStrength(
  password: string,
  minLength = 10,
  field = 'newPassword',
): void {
  const errors: string[] = [];
  if (password.length < minLength) {
    errors.push(`at least ${minLength} characters`);
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('at least one uppercase letter');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('at least one lowercase letter');
  }
  if (!/\d/.test(password)) {
    errors.push('at least one digit');
  }

  if (errors.length > 0) {
    const message = `Password must contain ${errors.join(', ')}`;
    throw AppError.validation(message, [{ field, message }]);
  }
}
