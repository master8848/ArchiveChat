import { describe, expect, test } from 'bun:test';
import {
  fitDimensions,
  isAllowedAvatarType,
  validateAvatarDataUrl,
  validateAvatarFile,
} from '@/components/screens/profile-image';

describe('profile avatar helpers', () => {
  test('accepts supported data URLs and rejects invalid or oversized ones', () => {
    const tinyPng = 'data:image/png;base64,iVBORw0KGgo=';
    expect(validateAvatarDataUrl(tinyPng)).toEqual({ ok: true });
    expect(validateAvatarDataUrl('')).toMatchObject({ ok: false });
    expect(validateAvatarDataUrl('https://example.com/a.png')).toMatchObject({ ok: false });
    expect(validateAvatarDataUrl('data:text/plain;base64,aGVsbG8=')).toMatchObject({
      ok: false,
    });
    const oversized = `data:image/png;base64,${'A'.repeat(300_001)}`;
    const result = validateAvatarDataUrl(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('too large');
  });

  test('validates avatar file type and size', () => {
    expect(isAllowedAvatarType('image/png')).toBe(true);
    expect(isAllowedAvatarType('image/gif')).toBe(true);
    expect(isAllowedAvatarType('image/svg+xml')).toBe(false);
    expect(validateAvatarFile({ type: 'image/png', size: 1000 })).toBeNull();
    expect(validateAvatarFile({ type: 'image/svg+xml', size: 1000 })).toContain(
      'Unsupported image type',
    );
    expect(validateAvatarFile({ type: 'image/jpeg', size: 20 * 1024 * 1024 })).toContain(
      'too large',
    );
  });

  test('fits images inside the max dimension while preserving aspect ratio', () => {
    expect(fitDimensions(100, 80, 160)).toEqual({ width: 100, height: 80 });
    expect(fitDimensions(400, 200, 160)).toEqual({ width: 160, height: 80 });
    expect(fitDimensions(200, 400, 160)).toEqual({ width: 80, height: 160 });
    expect(fitDimensions(1000, 1000, 160)).toEqual({ width: 160, height: 160 });
    expect(fitDimensions(0, 10, 160)).toEqual({ width: 1, height: 1 });
  });
});
