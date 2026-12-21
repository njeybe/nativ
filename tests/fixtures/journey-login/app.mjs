// A tiny login page. Five wrong passwords lock the account unless NO_LOCKOUT=1.
import http from 'node:http';

const PORT = Number(process.env.PORT);
if (!PORT) throw new Error('PORT is required');
const LIMIT = 5;
const lockout = process.env.NO_LOCKOUT !== '1';
const failures = new Map();

const page = (message) => `<!doctype html><html><body><h1>Log in</h1>
<p id="message">${message}</p>
<form method="post" action="/login">
<input name="email" type="email" aria-label="Email">
<input name="password" type="password" aria-label="Password">
<button type="submit">Log in</button>
</form></body></html>`;

function attempt(body) {
  const form = new URLSearchParams(body);
  const email = form.get('email') ?? '';
  const count = (failures.get(email) ?? 0) + 1;
  failures.set(email, count);
  if (lockout && count >= LIMIT) return 'Your account is locked';
  return 'Wrong email or password';
}

http.createServer((req, res) => {
  if (req.url === '/health') return res.end('ok');
  if (req.url !== '/login') return res.writeHead(404).end('not found');
  res.setHeader('content-type', 'text/html');
  if (req.method !== 'POST') return res.end(page(''));
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => res.end(page(attempt(body))));
}).listen(PORT, '127.0.0.1');
