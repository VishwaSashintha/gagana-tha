import { decryptSecret, encryptSecret, sha256Hex, timingSafeEqualStr } from './crypto';

describe('crypto utilities (AES-256-GCM)', () => {
  const key = Buffer.alloc(32, 7);

  it('encrypts with random IV and decrypts back to original plaintext', () => {
    const secret = JSON.stringify({ apiKey: 'rx_live_12345', merchantId: 'GT01' });
    const enc1 = encryptSecret(secret, key);
    const enc2 = encryptSecret(secret, key);

    expect(enc1).toMatch(/^v1:/);
    expect(enc1).not.toBe(enc2);
    expect(decryptSecret(enc1, key)).toBe(secret);
    expect(decryptSecret(enc2, key)).toBe(secret);
  });

  it('fails decryption on tampered ciphertext or wrong key', () => {
    const enc = encryptSecret('sensitive-bank-account', key);
    const parts = enc.split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => decryptSecret(parts.join(':'), key)).toThrow();

    const wrongKey = Buffer.alloc(32, 9);
    expect(() => decryptSecret(enc, wrongKey)).toThrow();
  });

  it('computes sha256 and timing-safe equality', () => {
    const h = sha256Hex('abc');
    expect(h).toHaveLength(64);
    expect(timingSafeEqualStr('token-1', 'token-1')).toBe(true);
    expect(timingSafeEqualStr('token-1', 'token-2')).toBe(false);
    expect(timingSafeEqualStr('short', 'longer')).toBe(false);
  });
});
