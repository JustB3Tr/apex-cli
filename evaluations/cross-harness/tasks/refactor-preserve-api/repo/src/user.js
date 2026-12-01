const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function validateUser(input) {
  if (typeof input?.name !== 'string' || input.name.trim().length < 2) return { ok: false, reason: 'name' };
  if (!EMAIL.test(input.email || '')) return { ok: false, reason: 'email' };
  return { ok: true };
}
