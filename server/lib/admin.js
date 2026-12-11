// Admins are configured, not stored: ADMIN_EMAILS (comma separated) on the server. No route can make someone admin.
export function adminEmails(value = process.env.ADMIN_EMAILS) {
  return new Set(String(value ?? '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
}

export const isAdminEmail = email => adminEmails().has(String(email ?? '').toLowerCase());
