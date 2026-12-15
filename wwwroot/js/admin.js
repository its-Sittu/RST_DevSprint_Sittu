import { requireRole, logout, apiFetch, formatLocal, escapeHtml } from "/js/auth.js";
import { renderAnalyticsDashboard } from "/js/dashboardWidget.js";

const auth = requireRole(["Administrator"]);
if (!auth) throw new Error("Redirecting");

document.getElementById("adminUserLabel").textContent = `${auth.user.fullName} (${auth.user.email})`;
document.getElementById("logoutBtn").addEventListener("click", logout);

const tabBtns = document.querySelectorAll(".tab-btn");
const tabs = ["analyticsTab", "usersTab", "resultsTab", "activityTab"];
tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    tabs.forEach((id) => document.getElementById(id).classList.add("hidden"));
    document.getElementById(btn.dataset.tab).classList.remove("hidden");
    tabBtns.forEach((b) => (b.className = "btn btn-secondary tab-btn"));
    btn.className = "btn tab-btn";
  });
});

let usersCache = [];

async function loadAll() {
  await Promise.all([
    renderAnalyticsDashboard(document.getElementById("analyticsTab")),
    loadUsers(),
    loadActivity(),
    loadResults()
  ]);
}

async function loadUsers() {
  const res = await apiFetch("/api/admin/users");
  usersCache = await res.json();
  const container = document.getElementById("usersList");

  container.innerHTML = usersCache
    .map(
      (u) => `
    <div class="feed-item" style="justify-content:space-between; align-items:center; flex-wrap:wrap;">
      <div>
        <strong>${escapeHtml(u.fullName)}</strong>
        <span class="badge ${u.role === "Administrator" ? "badge-danger" : u.role === "Examiner" ? "badge-warning" : "badge-info"}">${escapeHtml(u.role)}</span>
        <span class="badge ${u.isActive ? "badge-success" : "badge-muted"}">${u.isActive ? "Active" : "Deactivated"}</span>
        <div class="muted small">${escapeHtml(u.email)} • ${escapeHtml(u.rollOrEmployeeId || "--")} ${u.studentGroup ? `• Group: ${escapeHtml(u.studentGroup)}` : ""}</div>
      </div>
      <div style="display:flex; gap:6px;">
        <button class="btn btn-secondary btn-sm edit-user" data-id="${u.id}">Edit</button>
        <button class="btn ${u.isActive ? "btn-danger" : "btn-success"} btn-sm toggle-user" data-id="${u.id}" data-active="${!u.isActive}">
          ${u.isActive ? "Deactivate" : "Activate"}
        </button>
      </div>
    </div>
  `
    )
    .join("");

  container.querySelectorAll(".edit-user").forEach((btn) => {
    btn.addEventListener("click", () => populateUserForm(Number(btn.dataset.id)));
  });

  container.querySelectorAll(".toggle-user").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.id);
      const isActive = btn.dataset.active === "true";
      const r = await apiFetch(`/api/admin/users/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ isActive })
      });
      if (!r.ok) {
        const err = await r.json();
        alert(err.error || "Failed to update user status.");
      }
      await loadAll();
    });
  });
}

function populateUserForm(id) {
  const u = usersCache.find((x) => x.id === id);
  if (!u) return;
  document.getElementById("userFormTitle").textContent = `Edit User: ${u.email}`;
  document.getElementById("editUserId").value = u.id;
  document.getElementById("uFullName").value = u.fullName;
  document.getElementById("uEmail").value = u.email;
  document.getElementById("uEmail").disabled = true;
  document.getElementById("uRoll").value = u.rollOrEmployeeId || "";
  document.getElementById("uRole").value = u.role;
  document.getElementById("uGroup").value = u.studentGroup || "";
  document.getElementById("uPassword").value = "";
  document.getElementById("uPassLabel").textContent = "New Password (leave blank to keep)";
}

function resetUserForm() {
  document.getElementById("userFormTitle").textContent = "Create User Account";
  document.getElementById("editUserId").value = "";
  document.getElementById("userForm").reset();
  document.getElementById("uEmail").disabled = false;
  document.getElementById("uPassLabel").textContent = "Password";
}

document.getElementById("resetUserFormBtn").addEventListener("click", resetUserForm);

document.getElementById("userForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const editId = document.getElementById("editUserId").value;
  const msgEl = document.getElementById("userMsg");
  msgEl.classList.add("hidden");

  const payload = {
    fullName: document.getElementById("uFullName").value.trim(),
    email: document.getElementById("uEmail").value.trim(),
    rollOrEmployeeId: document.getElementById("uRoll").value.trim(),
    role: document.getElementById("uRole").value,
    studentGroup: document.getElementById("uGroup").value.trim() || null,
    password: document.getElementById("uPassword").value,
    newPassword: document.getElementById("uPassword").value || null,
    isActive: true
  };

  const res = editId
    ? await apiFetch(`/api/admin/users/${editId}`, { method: "PUT", body: JSON.stringify(payload) })
    : await apiFetch("/api/admin/users", { method: "POST", body: JSON.stringify(payload) });

  const data = await res.json();
  if (!res.ok) {
    msgEl.textContent = data.error || "Could not save user.";
    msgEl.className = "badge badge-danger";
    msgEl.classList.remove("hidden");
    return;
  }

  resetUserForm();
  msgEl.textContent = "User saved successfully.";
  msgEl.className = "badge badge-success";
  msgEl.classList.remove("hidden");
  await loadAll();
});

async function loadActivity() {
  const res = await apiFetch("/api/admin/activity");
  const { stats, logs } = await res.json();

  document.getElementById("statUsers").textContent = `${stats.activeUsers} / ${stats.totalUsers}`;
  document.getElementById("statBank").textContent = `${stats.subjects} subj • ${stats.questions} Qs`;
  document.getElementById("statExams").textContent = `${stats.exams} • ${stats.activeAttempts} live`;
  document.getElementById("statFlags").textContent = stats.proctorFlags;

  document.getElementById("activityList").innerHTML = logs
    .map(
      (l) => `
    <div class="feed-item" style="justify-content:space-between;">
      <div>
        <span class="badge badge-info">${escapeHtml(l.action)}</span>
        <strong class="small" style="margin-left:6px;">${escapeHtml(l.actorEmail)} (${escapeHtml(l.actorRole)})</strong>
        <div class="small muted" style="margin-top:4px;">${escapeHtml(l.details)}</div>
      </div>
      <span class="muted small mono">${formatLocal(l.timestampUtc)}</span>
    </div>
  `
    )
    .join("");
}

async function loadResults() {
  const res = await apiFetch("/api/admin/results");
  const list = await res.json();
  const el = document.getElementById("allResultsList");

  if (!list.length) {
    el.innerHTML = `<div class="muted small">No exam attempts recorded yet.</div>`;
    return;
  }

  el.innerHTML = list
    .map(
      (r) => `
    <div class="feed-item" style="justify-content:space-between; align-items:center; flex-wrap:wrap;">
      <div>
        <strong>${escapeHtml(r.studentName)}</strong> (${escapeHtml(r.rollNo)}) — <span class="muted">${escapeHtml(r.examTitle)}</span>
        <div class="small muted">
          Status: <strong>${escapeHtml(r.status)}</strong> •
          Score: <strong>${r.marksObtained ?? "--"}/${r.totalMarks ?? "--"}</strong> (${r.percentage ?? "--"}%) •
          ${r.passed === true ? `<span style="color:var(--success);">PASS</span>` : r.passed === false ? `<span style="color:var(--danger);">FAIL</span>` : "--"} •
          Trust: <strong>${r.trustScore}/100</strong>
        </div>
      </div>
      <a class="btn btn-secondary btn-sm" href="/report.html?attemptId=${r.id}">Integrity Report &rarr;</a>
    </div>
  `
    )
    .join("");
}

document.getElementById("refreshUsersBtn").addEventListener("click", loadUsers);
document.getElementById("refreshResultsBtn").addEventListener("click", loadResults);
document.getElementById("refreshActivityBtn").addEventListener("click", loadActivity);

loadAll();
