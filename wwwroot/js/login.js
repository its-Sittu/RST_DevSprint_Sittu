import { getAuth, setAuth, clearAuth, redirectForRole } from "/js/auth.js";

const loginForm = document.getElementById("loginForm");
const registerForm = document.getElementById("registerForm");
const showLoginTabBtn = document.getElementById("showLoginTabBtn");
const showRegisterTabBtn = document.getElementById("showRegisterTabBtn");
const emailInput = document.getElementById("emailInput");
const passwordInput = document.getElementById("passwordInput");
const loginError = document.getElementById("loginError");
const loginBtn = document.getElementById("loginBtn");
const registerBtn = document.getElementById("registerBtn");
const activeSessionBanner = document.getElementById("activeSessionBanner");
const activeSessionText = document.getElementById("activeSessionText");
const goToDashboardBtn = document.getElementById("goToDashboardBtn");
const switchAccountBtn = document.getElementById("switchAccountBtn");
const navLaunchBtn = document.getElementById("navLaunchBtn");
const authModal = document.getElementById("authModal");
const closeAuthModalBtn = document.getElementById("closeAuthModalBtn");

const existing = getAuth();

function openAuthModal() {
  if (!authModal) return;
  authModal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  setTimeout(() => emailInput?.focus(), 60);
}

function closeAuthModal() {
  if (!authModal) return;
  authModal.classList.add("hidden");
  document.body.style.overflow = "";
}

document.querySelectorAll(".open-auth-modal").forEach((el) => {
  el.addEventListener("click", (e) => {
    if (el === navLaunchBtn && existing?.token && existing?.user) return;
    e.preventDefault();
    openAuthModal();
  });
});

closeAuthModalBtn?.addEventListener("click", closeAuthModal);
authModal?.addEventListener("click", (e) => {
  if (e.target === authModal) closeAuthModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && authModal && !authModal.classList.contains("hidden")) {
    closeAuthModal();
  }
});
if (existing?.token && existing?.user) {
  if (activeSessionBanner && activeSessionText && goToDashboardBtn) {
    activeSessionText.textContent = `Signed in as ${existing.user.fullName} (${existing.user.role})`;
    activeSessionBanner.classList.remove("hidden");
    goToDashboardBtn.addEventListener("click", () => redirectForRole(existing.user.role));
  }
  if (navLaunchBtn) {
    navLaunchBtn.textContent = "My Dashboard →";
    navLaunchBtn.href = "#";
    navLaunchBtn.addEventListener("click", (e) => {
      e.preventDefault();
      redirectForRole(existing.user.role);
    });
  }
  if (switchAccountBtn) {
    switchAccountBtn.addEventListener("click", () => {
      clearAuth();
      window.location.reload();
    });
  }
}

function switchAuthTab(mode) {
  loginError.classList.add("hidden");
  if (mode === "login") {
    loginForm.classList.remove("hidden");
    registerForm.classList.add("hidden");
    showLoginTabBtn.className = "btn-neon";
    showRegisterTabBtn.className = "btn-outline";
  } else {
    loginForm.classList.add("hidden");
    registerForm.classList.remove("hidden");
    showLoginTabBtn.className = "btn-outline";
    showRegisterTabBtn.className = "btn-neon";
  }
}

showLoginTabBtn?.addEventListener("click", () => switchAuthTab("login"));
showRegisterTabBtn?.addEventListener("click", () => switchAuthTab("register"));

async function performLogin(email, password) {
  loginError.classList.add("hidden");
  loginBtn.disabled = true;
  loginBtn.textContent = "Signing in...";

  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) {
      loginError.textContent = data.error || "Login failed.";
      loginError.classList.remove("hidden");
      return;
    }

    setAuth(data.token, data.user);
    redirectForRole(data.user.role);
  } catch {
    loginError.textContent = "Network error while signing in.";
    loginError.classList.remove("hidden");
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "Sign In →";
  }
}

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  performLogin(emailInput.value.trim(), passwordInput.value);
});

registerForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.classList.add("hidden");
  registerBtn.disabled = true;
  registerBtn.textContent = "Creating account...";

  try {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: document.getElementById("regFullName").value.trim(),
        email: document.getElementById("regEmail").value.trim(),
        rollOrEmployeeId: document.getElementById("regRoll").value.trim(),
        studentGroup: document.getElementById("regGroup").value.trim() || "CS-A",
        password: document.getElementById("regPassword").value
      })
    });
    const data = await res.json();
    if (!res.ok) {
      loginError.textContent = data.error || "Registration failed.";
      loginError.classList.remove("hidden");
      return;
    }

    setAuth(data.token, data.user);
    redirectForRole(data.user.role);
  } catch {
    loginError.textContent = "Network error while creating account.";
    loginError.classList.remove("hidden");
  } finally {
    registerBtn.disabled = false;
    registerBtn.textContent = "Register & Enter Student Portal →";
  }
});

document.querySelectorAll(".demo-login").forEach((btn) => {
  btn.addEventListener("click", () => {
    switchAuthTab("login");
    emailInput.value = btn.dataset.email;
    passwordInput.value = btn.dataset.pass;
    performLogin(btn.dataset.email, btn.dataset.pass);
  });
});
