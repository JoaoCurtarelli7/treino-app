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
  getCoaching: () => request('GET', '/coaching'),
  joinCoaching: code => request('POST', '/coaching/join', { code }),
  leaveCoaching: () => request('DELETE', '/coaching'),
  getAnamnesis: () => request('GET', '/coaching/anamnesis'),
  saveAnamnesis: data => request('PUT', '/coaching/anamnesis', data),
  enableTrainer: () => request('POST', '/coach/enable'),
  getTrainerProfile: () => request('GET', '/coach/me'),
  rotateInviteCode: () => request('POST', '/coach/invite-code'),
  listStudents: () => request('GET', '/coach/students'),
  getStudent: studentId => request('GET', `/coach/students/${studentId}`),
  sendWorkout: (studentId, sourceId, workout) =>
    request('PUT', `/coach/students/${studentId}/workouts/${encodeURIComponent(sourceId)}`, workout),
  removeWorkout: (studentId, sourceId) => request('DELETE', `/coach/students/${studentId}/workouts/${encodeURIComponent(sourceId)}`),
  saveTrainerNote: (studentId, exerciseId, text) =>
    request('PUT', `/coach/students/${studentId}/notes/${encodeURIComponent(exerciseId)}`, { text }),
  endStudent: studentId => request('DELETE', `/coach/students/${studentId}`),
  billing: () => request('GET', '/billing'),
  checkout: (plan, method) => request('POST', '/billing/checkout', { plan, method }),
  paymentStatus: paymentId => request('GET', `/billing/payments/${encodeURIComponent(paymentId)}`),
  syncBilling: preapprovalId => request('POST', '/billing/sync', { preapprovalId }),
  cancelSubscription: product => request('POST', '/billing/cancel', { product }),
  aiCoach: (messages, currentPlan) => request('POST', '/ai/coach', currentPlan ? { messages, currentPlan } : { messages }),
  getData: () => request('GET', '/data'),
  putData: (data, baseRevision) => request('PUT', '/data', { data, baseRevision }),
};
