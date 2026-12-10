import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOK_FLIP_SEQUENCE,
  DOUBLE_TAP_WINDOW_MS,
  canOpenSignIn,
  getNextBookColor,
  isAdminEmail,
  isDoubleTap,
  isRedPage,
  validateVerificationForm,
} from './bookGate';

test('book flip sequence cycles cleanly on each tap', () => {
  assert.deepEqual(BOOK_FLIP_SEQUENCE, ['blue', 'green', 'orange', 'red']);
  assert.equal(getNextBookColor('neutral'), 'blue');
  assert.equal(getNextBookColor('blue'), 'green');
  assert.equal(getNextBookColor('green'), 'orange');
  assert.equal(getNextBookColor('orange'), 'red');
  assert.equal(getNextBookColor('red'), 'blue');
});

test('double tap detection triggers within window and allows sign-in', () => {
  assert.equal(DOUBLE_TAP_WINDOW_MS, 320);
  assert.equal(isDoubleTap(0, 1000), false);
  assert.equal(isDoubleTap(1000, 1200), true);
  assert.equal(isDoubleTap(1000, 1320), true);
  assert.equal(isDoubleTap(1000, 1321), false);
  assert.equal(isRedPage('red'), true);
  assert.equal(canOpenSignIn('blue'), true);
  assert.equal(canOpenSignIn('red'), true);
});

test('admin email check requires authorized admin email and verified status', () => {
  assert.equal(isAdminEmail('blankdweb@gmail.com', true), true);
  assert.equal(isAdminEmail('vhtyttuggg@gmail.com', true), true);
  assert.equal(isAdminEmail('Vhtyttuggg@gmail.com', true), true);
  assert.equal(isAdminEmail('blankdweb@gmail.com', false), false);
  assert.equal(isAdminEmail('vhtyttuggg@gmail.com', false), false);
  assert.equal(isAdminEmail('blankdweb@gmail.com', undefined), false);
  assert.equal(isAdminEmail('other@gmail.com', true), false);
  assert.equal(isAdminEmail(null, true), false);
});

test('verification form enforces camera access or fallback media plus name and info', () => {
  assert.equal(
    validateVerificationForm({
      name: 'Alice',
      info: 'Team member',
      hasCameraAccess: false,
      hasPhoto: false,
      hasRecording: false,
    }).valid,
    false,
  );

  assert.equal(
    validateVerificationForm({
      name: '   ',
      info: 'Team member',
      hasCameraAccess: true,
      hasPhoto: false,
      hasRecording: false,
    }).valid,
    false,
  );

  assert.equal(
    validateVerificationForm({
      name: 'Alice',
      info: '   ',
      hasCameraAccess: true,
      hasPhoto: false,
      hasRecording: false,
    }).valid,
    false,
  );

  assert.equal(
    validateVerificationForm({
      name: 'Alice',
      info: 'Team member',
      hasCameraAccess: false,
      isFallbackMode: true,
      hasPhoto: true,
      hasRecording: false,
    }).valid,
    false,
  );

  assert.deepEqual(
    validateVerificationForm({
      name: 'Alice',
      info: 'Requesting reader access',
      hasCameraAccess: true,
      hasPhoto: false,
      hasRecording: false,
    }),
    { valid: true, error: null },
  );

  assert.deepEqual(
    validateVerificationForm({
      name: 'Alice',
      info: 'Requesting reader access',
      hasCameraAccess: false,
      isFallbackMode: true,
      hasPhoto: true,
      hasRecording: true,
    }),
    { valid: true, error: null },
  );
});
