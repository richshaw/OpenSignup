import { describe, expect, it } from 'vitest';
import { commitmentApiPath, printSheetPath, publicSignupPath } from './participant-paths';

describe('publicSignupPath', () => {
  it('is the signup page under /s', () => {
    expect(publicSignupPath('snack-duty-4k7qz')).toBe('/s/snack-duty-4k7qz');
  });
});

describe('printSheetPath', () => {
  it('is the signup page with /print after it', () => {
    expect(printSheetPath('snack-duty-4k7qz')).toBe('/s/snack-duty-4k7qz/print');
  });
});

describe('commitmentApiPath', () => {
  it('leaves an id and a base64url token as they are', () => {
    expect(commitmentApiPath('com_7Hq2Xk', 'aB-c_9')).toBe(
      '/api/commitments/com_7Hq2Xk?token=aB-c_9',
    );
  });

  it('encodes characters that would break the path or add a parameter', () => {
    expect(commitmentApiPath('com/1', 'a+b&c=d')).toBe(
      '/api/commitments/com%2F1?token=a%2Bb%26c%3Dd',
    );
  });
});
