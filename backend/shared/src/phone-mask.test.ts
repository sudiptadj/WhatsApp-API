import { maskMiddleFourDigits } from './phone-mask';
import assert from 'node:assert/strict';
import test from 'node:test';

test('masks middle 4 digits of 10-digit local number', () => {
  assert.equal(maskMiddleFourDigits('9876543210'), '987****210');
});

test('masks middle 4 digits of E.164 +91 number', () => {
  assert.equal(maskMiddleFourDigits('+919876543210'), '+9198****3210');
});

test('masks middle 4 digits of formatted phone preserving punctuation', () => {
  assert.equal(maskMiddleFourDigits('+91 9876-543210'), '+91 98**-**3210');
});

test('handles short and empty numbers safely', () => {
  assert.equal(maskMiddleFourDigits(''), '');
  assert.equal(maskMiddleFourDigits(null), '');
  assert.equal(maskMiddleFourDigits('1234'), '****');
});
