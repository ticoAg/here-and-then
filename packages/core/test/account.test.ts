import { describe, expect, it } from 'vitest';
import {
  isPlausibleInviteCode,
  isValidDisplayName,
  isValidEmail,
  isValidOtp,
  normalizeDisplayName,
  normalizeEmail,
  normalizeInviteCode,
  normalizeOtp,
  OTP_LENGTH,
} from '../src';

describe('email', () => {
  it('normalizes to lower case without surrounding spaces', () => {
    expect(normalizeEmail('  Foo@Example.COM ')).toBe('foo@example.com');
  });

  it('accepts ordinary addresses and rejects obvious mistakes', () => {
    for (const ok of ['a@b.co', 'first.last+tag@sub.example.com', ' x@y.jp ']) {
      expect(isValidEmail(ok)).toBe(true);
    }
    for (const bad of [
      '',
      'a',
      'a@b',
      'a@@b.co',
      'a b@c.co',
      '@b.co',
      'a@.co',
      'a@b..co',
      'a@b.',
    ]) {
      expect(isValidEmail(bad)).toBe(false);
    }
    expect(isValidEmail(`${'a'.repeat(250)}@b.co`)).toBe(false);
  });
});

describe('invite code', () => {
  it('ignores case, spaces, dashes and underscores', () => {
    expect(normalizeInviteCode(' ab12 cd-34_ef ')).toBe('AB12CD34EF');
  });

  it('is plausible when 4 to 64 letters or digits remain', () => {
    expect(isPlausibleInviteCode('abc')).toBe(false);
    expect(isPlausibleInviteCode('ab-cd')).toBe(true);
    expect(isPlausibleInviteCode('ab!cd')).toBe(false);
    expect(isPlausibleInviteCode('a'.repeat(65))).toBe(false);
  });
});

describe('one-time code', () => {
  it('is exactly OTP_LENGTH digits, spaces allowed', () => {
    expect(OTP_LENGTH).toBe(6);
    expect(isValidOtp('123456')).toBe(true);
    expect(isValidOtp('123 456')).toBe(true);
    expect(normalizeOtp(' 123 456 ')).toBe('123456');
    expect(isValidOtp('12345')).toBe(false);
    expect(isValidOtp('1234567')).toBe(false);
    expect(isValidOtp('12345a')).toBe(false);
  });
});

describe('display name', () => {
  it('collapses spaces and needs 1 to 40 characters', () => {
    expect(normalizeDisplayName('  Ana   Li ')).toBe('Ana Li');
    expect(isValidDisplayName('  ')).toBe(false);
    expect(isValidDisplayName('旅人')).toBe(true);
    expect(isValidDisplayName('a'.repeat(41))).toBe(false);
  });
});
