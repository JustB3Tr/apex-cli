const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function validateOrder(input) {
  if (!Number.isInteger(input?.quantity) || input.quantity < 1) return { ok: false, reason: 'quantity' };
  if (!EMAIL.test(input.email || '')) return { ok: false, reason: 'email' };
  return { ok: true };
}
