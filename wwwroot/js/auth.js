const AUTH_KEY = "examsphere_auth";

export function getAuth() {
  try {
    const raw = sessionStorage.getItem(AUTH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setAuth(token, user) {
  sessionStorage.setItem(AUTH_KEY, JSON.stringify({ token, user }));
}

export function clearAuth() {
  sessionStorage.removeItem(AUTH_KEY);
}

export function logout() {
  clearAuth();
  window.location.href = "/index.html";
}

export function redirectForRole(role) {
  if (role === "Administrator") window.location.href = "/admin.html";
  else if (role === "Examiner") window.location.href = "/examiner.html";
  else window.location.href = "/student.html";
}

export function requireRole(allowedRoles) {
  const auth = getAuth();
  if (!auth?.token || !auth?.user) {
    window.location.href = "/index.html";
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(auth.user.role)) {
    redirectForRole(auth.user.role);
    return null;
  }
  return auth;
}

export async function apiFetch(url, options = {}) {
  const auth = getAuth();
  const headers = new Headers(options.headers || {});
  if (auth?.token) {
    headers.set("Authorization", `Bearer ${auth.token}`);
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    clearAuth();
    window.location.href = "/index.html";
    throw new Error("Unauthorized");
  }
  return res;
}

export function formatLocal(utcIso) {
  if (!utcIso) return "--";
  return new Date(utcIso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

export function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
