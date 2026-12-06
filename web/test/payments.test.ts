import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { isPaid, midtransSignatureOk } = await import('@/server/services/payments');
const { accountIdOf } = await import('@/server/auth/session');

describe('Midtrans', () => {
  const key = 'SB-Mid-server-TEST';
  const body = { order_id: 'ADS-1-abc', status_code: '200', gross_amount: '50000.00' };
  const sig = createHash('sha512').update(`${body.order_id}${body.status_code}${body.gross_amount}${key}`).digest('hex');

  it('menerima signature_key yang benar, menolak yang diubah', () => {
    expect(midtransSignatureOk({ ...body, signature_key: sig }, key)).toBe(true);
    expect(midtransSignatureOk({ ...body, gross_amount: '1.00', signature_key: sig }, key)).toBe(false);
    expect(midtransSignatureOk({ ...body, signature_key: sig }, 'other-key')).toBe(false);
  });

  it('hanya settlement / capture+accept yang dianggap lunas', () => {
    expect(isPaid({ transaction_status: 'settlement' })).toBe(true);
    expect(isPaid({ transaction_status: 'capture', fraud_status: 'accept' })).toBe(true);
    expect(isPaid({ transaction_status: 'capture', fraud_status: 'challenge' })).toBe(false);
    expect(isPaid({ transaction_status: 'pending' })).toBe(false);
    expect(isPaid({ transaction_status: 'expire' })).toBe(false);
  });
});

describe('accountIdOf', () => {
  it('deterministik, berformat address, beda per user', () => {
    const a = accountIdOf('2b1f6a2e-0000-4000-8000-000000000001');
    expect(a).toMatch(/^0x[0-9a-f]{40}$/);
    expect(accountIdOf('2b1f6a2e-0000-4000-8000-000000000001')).toBe(a);
    expect(accountIdOf('2b1f6a2e-0000-4000-8000-000000000002')).not.toBe(a);
  });
});
