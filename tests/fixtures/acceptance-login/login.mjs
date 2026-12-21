// A tiny login module: five wrong passwords in a row lock the account.
export const MAX_FAILURES = 5;

export function createAuth(users) {
  const failures = new Map();
  const sessions = new Map();

  function login(name, password) {
    if ((failures.get(name) ?? 0) >= MAX_FAILURES) return { ok: false, reason: 'locked' };
    if (users[name] !== password) {
      failures.set(name, (failures.get(name) ?? 0) + 1);
      return { ok: false, reason: 'invalid' };
    }
    failures.set(name, 0);
    const session = `session-${name}-${sessions.size + 1}`;
    sessions.set(session, name);
    return { ok: true, session };
  }

  return { login, hasSession: (session) => sessions.has(session) };
}
