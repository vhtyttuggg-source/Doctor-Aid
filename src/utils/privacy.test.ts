import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isBlockedCaptureShortcut,
  isValidOtpCode,
  maskEmail,
  maskPersonName,
  OTP_CODE_LENGTH,
  sanitizeOtpInput,
} from './privacy.ts';

test('OTP helpers enforce 8-digit numeric codes', () => {
  assert.equal(OTP_CODE_LENGTH, 8);
  assert.equal(sanitizeOtpInput('12 34-ab567890'), '12345678');
  assert.equal(isValidOtpCode('123456'), false);
  assert.equal(isValidOtpCode('1234567'), false);
  assert.equal(isValidOtpCode('12345678'), true);
  assert.equal(isValidOtpCode('1234 5678'), true);
  assert.equal(isValidOtpCode('1234abcd'), false);
});

test('maskEmail and maskPersonName conceal personal user details cleanly', () => {
  assert.equal(maskEmail('vhtyttuggg@gmail.com'), 'vh***@g***.com');
  assert.equal(maskEmail('a@b.org'), 'a***@b***.org');
  assert.equal(maskEmail('invalid'), 'Protected Account');
  assert.equal(maskPersonName('Jane Doe'), 'J*** D***');
  assert.equal(maskPersonName(''), 'Verified Member');
});

test('isBlockedCaptureShortcut blocks screenshot, print, inspect, and non-editable copy shortcuts', () => {
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: 'PrintScreen', code: 'PrintScreen' }, false),
    { blocked: true, reason: 'screenshot' },
  );
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: '4', metaKey: true, shiftKey: true }, false),
    { blocked: true, reason: 'screenshot' },
  );
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: '5', metaKey: true, shiftKey: true }, false),
    { blocked: true, reason: 'screenshot' },
  );
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: 'p', ctrlKey: true }, false),
    { blocked: true, reason: 'print' },
  );
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: 'c', ctrlKey: true }, false),
    { blocked: true, reason: 'copy' },
  );
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: 'c', ctrlKey: true }, true),
    { blocked: false, reason: null },
  );
  assert.deepEqual(
    isBlockedCaptureShortcut({ key: 'F12' }, false),
    { blocked: true, reason: 'inspect' },
  );
});
