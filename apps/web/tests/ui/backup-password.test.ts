import { describe, expect, test } from 'bun:test';
import {
  backupPasswordStrength,
  validateBackupPasswordFields,
} from '@/components/screens/backup-password';

describe('backup password validation', () => {
  test('rejects empty, short, too-long, and mismatched passwords', () => {
    expect(validateBackupPasswordFields('', '')).toContain('Enter a backup password');
    expect(validateBackupPasswordFields('short', 'short')).toContain('at least 8');
    expect(validateBackupPasswordFields('a'.repeat(257), 'a'.repeat(257))).toContain(
      'at most 256 UTF-8 bytes',
    );
    expect(validateBackupPasswordFields('correct horse', 'correct house')).toContain(
      'do not match',
    );
  });

  test('accepts valid matching passwords and counts UTF-8 bytes', () => {
    expect(validateBackupPasswordFields('correct-horse', 'correct-horse')).toBeNull();
    // 64 * 4 UTF-8 bytes = 256 bytes: allowed, but 65 characters exceeds the byte limit.
    expect(validateBackupPasswordFields('😀'.repeat(64), '😀'.repeat(64))).toBeNull();
    expect(validateBackupPasswordFields('😀'.repeat(65), '😀'.repeat(65))).toContain(
      'at most 256 UTF-8 bytes',
    );
  });

  test('reports password strength labels', () => {
    expect(backupPasswordStrength('short')).toEqual({ score: 0, label: 'Too short' });
    expect(backupPasswordStrength('abcdefgh').label).toBe('Weak');
    expect(backupPasswordStrength('abcdefgh1234').label).toBe('Fair');
    expect(backupPasswordStrength('Abcdefgh123!@#').label).toBe('Strong');
  });
});
