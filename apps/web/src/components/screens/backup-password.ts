export const BACKUP_PASSWORD_MIN_LENGTH = 8;
export const BACKUP_PASSWORD_MAX_BYTES = 256;

export interface BackupPasswordStrength {
  score: 0 | 1 | 2 | 3;
  label: 'Too short' | 'Weak' | 'Fair' | 'Strong';
}

export function backupPasswordByteLength(password: string): number {
  return new TextEncoder().encode(password).length;
}

export function validateBackupPasswordFields(
  password: string,
  confirmPassword: string,
): string | null {
  if (!password) return 'Enter a backup password.';
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${BACKUP_PASSWORD_MIN_LENGTH} characters.`;
  }
  if (backupPasswordByteLength(password) > BACKUP_PASSWORD_MAX_BYTES) {
    return `Password must be at most ${BACKUP_PASSWORD_MAX_BYTES} UTF-8 bytes.`;
  }
  if (password !== confirmPassword) return 'Passwords do not match.';
  return null;
}

export function backupPasswordStrength(password: string): BackupPasswordStrength {
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) {
    return { score: 0, label: 'Too short' };
  }
  const classes =
    Number(/[a-z]/.test(password)) +
    Number(/[A-Z]/.test(password)) +
    Number(/[0-9]/.test(password)) +
    Number(/[^A-Za-z0-9]/.test(password));
  let score: 0 | 1 | 2 | 3 = 1;
  if ((classes >= 2 && password.length >= 10) || classes >= 3) score = 2;
  if (
    (classes >= 3 && password.length >= 12) ||
    classes >= 4 ||
    (classes >= 2 && password.length >= 16)
  ) {
    score = 3;
  }
  if (score >= 3) return { score: 3, label: 'Strong' };
  if (score === 2) return { score: 2, label: 'Fair' };
  return { score: 1, label: 'Weak' };
}
