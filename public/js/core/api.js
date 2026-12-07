// Thin JSON client for the same-origin API. The session lives in an httpOnly cookie, so no token is handled here.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

async function request(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, payload);
  return payload;
}

export const api = {
  register: ({ name, email, password }) => request('POST', '/auth/register', { name, email, password }),
  login: ({ email, password }) => request('POST', '/auth/login', { email, password }),
  logout: () => request('POST', '/auth/logout'),
  me: () => request('GET', '/auth/me'),
  forgotPassword: email => request('POST', '/auth/forgot', { email }),
  resetPassword: (token, password) => request('POST', '/auth/reset', { token, password }),
  changePassword: (currentPassword, newPassword) => request('POST', '/auth/password', { currentPassword, newPassword }),
  exportAccount: () => request('GET', '/account/export'),
  deleteAccount: password => request('DELETE', '/account', { password }),
  reportError: report => request('POST', '/client-errors', report),
  getData: () => request('GET', '/data'),
  putData: (data, baseRevision) => request('PUT', '/data', { data, baseRevision }),
};
