import { api } from './api.js';

// Uncaught front-end errors go to the API, which logs them in Vercel. Capped per page load so a render loop
// that throws can't flood the endpoint, and deduplicated so one bug is one report.
const MAX_REPORTS_PER_LOAD = 5;
const reported = new Set();

function report(message, stack = '') {
  if (!message || reported.size >= MAX_REPORTS_PER_LOAD || reported.has(message)) return;
  reported.add(message);
  api.reportError({
    message: String(message).slice(0, 500),
    stack: String(stack).slice(0, 4000),
    url: location.pathname,
    userAgent: navigator.userAgent.slice(0, 300),
  }).catch(() => {});
}

export function installErrorReporting() {
  window.addEventListener('error', event => report(event.message, event.error?.stack));
  window.addEventListener('unhandledrejection', event => {
    const reason = event.reason;
    report(reason?.message || String(reason), reason?.stack);
  });
}
