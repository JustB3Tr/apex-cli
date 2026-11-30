const form = document.getElementById('emailform');
const error = document.getElementById('autherror');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const mode = event.submitter?.dataset.mode || 'login';
  const data = new FormData(form);
  error.textContent = '';
  try {
    const response = await fetch('/auth/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: data.get('email'), password: data.get('password'), invite: data.get('invite') || undefined, mode }) });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Sign-in failed');
    location.href = '/app';
  } catch (e) { error.textContent = e.message; }
});
