import { requireRole, logout, formatLocal, escapeHtml } from "/js/auth.js";

const auth = requireRole(["Administrator", "Examiner"]);
if (!auth) throw new Error("Redirecting");

document.getElementById("logoutBtn").addEventListener("click", logout);

const els = {
  hubBadge: document.getElementById("hubBadge"),
  kpiActive: document.getElementById("kpiActive"),
  kpiHighRisk: document.getElementById("kpiHighRisk"),
  kpiAvgTrust: document.getElementById("kpiAvgTrust"),
  kpiFlags: document.getElementById("kpiFlags"),
  statusFilter: document.getElementById("statusFilter"),
  sessionsGrid: document.getElementById("sessionsGrid"),
  alertsFeed: document.getElementById("alertsFeed"),
  warnModal: document.getElementById("warnModal"),
  warnTargetLabel: document.getElementById("warnTargetLabel"),
  warnInput: document.getElementById("warnInput"),
  cancelWarnBtn: document.getElementById("cancelWarnBtn"),
  sendWarnConfirmBtn: document.getElementById("sendWarnConfirmBtn"),
  snapshotModal: document.getElementById("snapshotModal"),
  snapshotCaption: document.getElementById("snapshotCaption"),
  snapshotFullImg: document.getElementById("snapshotFullImg"),
  closeSnapshotBtn: document.getElementById("closeSnapshotBtn")
};

let hub = null;
const attemptsMap = new Map();
let alerts = [];
let warnTargetAttemptId = null;

async function init() {
  hub = new signalR.HubConnectionBuilder()
    .withUrl("/hubs/proctor", {
      accessTokenFactory: () => auth.token
    })
    .withAutomaticReconnect()
    .build();

  hub.on("InitialProctorState", (summaries, recentAlerts) => {
    attemptsMap.clear();
    summaries.forEach((s) => attemptsMap.set(s.id, s));
    alerts = recentAlerts || [];
    renderAll();
  });

  hub.on("ReceiveSessionUpdated", (summary) => {
    attemptsMap.set(summary.id, summary);
    renderSessions();
    renderKpis();
  });

  hub.on("ReceiveProctorAlert", (alert) => {
    alerts.unshift(alert);
    if (alerts.length > 60) alerts.pop();
    renderAlerts();
    renderKpis();
  });

  hub.onreconnected(async () => {
    els.hubBadge.textContent = "Live Connected";
    els.hubBadge.className = "badge badge-success";
    await hub.invoke("JoinAsProctor");
  });

  try {
    await hub.start();
    els.hubBadge.textContent = "Live Connected";
    els.hubBadge.className = "badge badge-success";
    await hub.invoke("JoinAsProctor");
  } catch {
    els.hubBadge.textContent = "Disconnected";
    els.hubBadge.className = "badge badge-danger";
  }
}

els.statusFilter.addEventListener("change", renderSessions);

function renderAll() {
  renderKpis();
  renderSessions();
  renderAlerts();
}

function renderKpis() {
  const all = Array.from(attemptsMap.values());
  const active = all.filter((s) => s.status === "InProgress" || s.status === "Frozen");
  const highRisk = all.filter((s) => s.trustScore < 50);
  const avgTrust = all.length ? Math.round(all.reduce((acc, s) => acc + s.trustScore, 0) / all.length) : 100;
  const totalFlags = all.reduce((acc, s) => acc + s.alertCount, 0);

  els.kpiActive.textContent = active.length;
  els.kpiHighRisk.textContent = highRisk.length;
  els.kpiAvgTrust.textContent = `${avgTrust}/100`;
  els.kpiFlags.textContent = totalFlags;
}

function renderSessions() {
  const filter = els.statusFilter.value;
  const list = Array.from(attemptsMap.values()).filter((s) => {
    if (filter === "ALL") return true;
    if (filter === "Submitted") return ["Submitted", "AutoSubmitted", "ForceSubmitted"].includes(s.status);
    return s.status === filter;
  });

  if (list.length === 0) {
    els.sessionsGrid.innerHTML = `<div class="card muted">No candidate attempts match this filter yet.</div>`;
    return;
  }

  els.sessionsGrid.innerHTML = list
    .map((s) => {
      const trustColor = s.trustScore >= 80 ? "var(--success)" : s.trustScore >= 50 ? "var(--warning)" : "var(--danger)";
      const isFinished = ["Submitted", "AutoSubmitted", "ForceSubmitted"].includes(s.status);
      const isFrozen = s.status === "Frozen";
      const statusBadge =
        s.status === "InProgress"
          ? "badge-info"
          : isFrozen
          ? "badge-danger"
          : s.status === "ForceSubmitted"
          ? "badge-warning"
          : "badge-success";

      return `
        <div class="card" style="display:flex; flex-direction:column; gap:12px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div>
              <strong style="font-size:1.05rem;">${escapeHtml(s.studentName)}</strong>
              <div class="muted small mono">${escapeHtml(s.studentRollNo)} • ${escapeHtml(s.examTitle)}</div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
              <span class="badge ${s.isConnected ? "badge-success" : "badge-muted"}">${s.isConnected ? "Online" : "Offline"}</span>
              <span class="badge ${statusBadge}">${escapeHtml(s.status)}</span>
            </div>
          </div>

          ${
            s.latestThumbnail
              ? `<img src="${s.latestThumbnail}" class="thumb-img" alt="Live camera preview" />`
              : `<div class="thumb-img" style="display:flex; align-items:center; justify-content:center; color:var(--muted); font-size:0.85rem;">No camera frame yet</div>`
          }

          <div>
            <div style="display:flex; justify-content:space-between; font-size:0.86rem; margin-bottom:4px;">
              <span>Trust Score: <strong style="color:${trustColor};">${s.trustScore}/100</strong></span>
              <span class="muted">Flags: <strong>${s.alertCount}</strong></span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${s.trustScore}%; background:${trustColor};"></div>
            </div>
          </div>

          <div class="small muted" style="min-height:36px;">
            ${s.latestAlert ? `Latest: ${escapeHtml(s.latestAlert)}` : "Clean attempt so far."}
          </div>

          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-warning btn-sm" data-action="warn" data-id="${s.id}" ${isFinished ? "disabled" : ""}>Warn</button>
            <button class="btn ${isFrozen ? "btn-success" : "btn-secondary"} btn-sm" data-action="freeze" data-id="${s.id}" data-freeze="${!isFrozen}" ${isFinished ? "disabled" : ""}>
              ${isFrozen ? "Resume" : "Freeze"}
            </button>
            <button class="btn btn-danger btn-sm" data-action="force" data-id="${s.id}" ${isFinished ? "disabled" : ""}>Force Submit</button>
            <a class="btn btn-secondary btn-sm" href="/report.html?attemptId=${s.id}">Report &rarr;</a>
          </div>
        </div>
      `;
    })
    .join("");

  els.sessionsGrid.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => handleAttemptAction(btn));
  });
}

async function handleAttemptAction(btn) {
  const id = Number(btn.dataset.id);
  const action = btn.dataset.action;
  const attempt = attemptsMap.get(id);
  if (!attempt || !hub) return;

  if (action === "warn") {
    warnTargetAttemptId = id;
    els.warnTargetLabel.textContent = `Target: ${attempt.studentName} (${attempt.studentRollNo})`;
    els.warnInput.value = "";
    els.warnModal.classList.remove("hidden");
  } else if (action === "freeze") {
    const freeze = btn.dataset.freeze === "true";
    await hub.invoke("ToggleFreeze", id, freeze, freeze ? "Paused by proctor for live inspection." : "Resumed by proctor.");
  } else if (action === "force") {
    if (confirm(`Force-submit examination for ${attempt.studentName}?`)) {
      await hub.invoke("ForceSubmit", id, "Exam terminated by proctor due to integrity violations.");
    }
  }
}

document.querySelectorAll(".preset-warn").forEach((btn) => {
  btn.addEventListener("click", () => {
    els.warnInput.value = btn.textContent;
  });
});

els.cancelWarnBtn.addEventListener("click", () => els.warnModal.classList.add("hidden"));

els.sendWarnConfirmBtn.addEventListener("click", async () => {
  if (!warnTargetAttemptId || !hub) return;
  const msg = els.warnInput.value.trim() || "Proctor Warning: Please stay focused on your exam.";
  await hub.invoke("SendWarning", warnTargetAttemptId, msg);
  els.warnModal.classList.add("hidden");
});

function renderAlerts() {
  if (alerts.length === 0) {
    els.alertsFeed.innerHTML = `<div class="muted small">No integrity events yet.</div>`;
    return;
  }

  els.alertsFeed.innerHTML = alerts
    .map((a) => {
      const sevClass =
        a.severity === "High"
          ? "badge-danger"
          : a.severity === "Medium"
          ? "badge-warning"
          : a.severity === "Action"
          ? "badge-info"
          : "badge-muted";
      const riskText = a.riskDelta > 0 ? `+${a.riskDelta} Risk` : "Action";

      return `
        <div class="feed-item">
          ${
            a.snapshotBase64
              ? `<img src="${a.snapshotBase64}" class="snapshot-mini" data-snap="${escapeHtml(a.studentName)} — ${escapeHtml(a.eventType)}" alt="Evidence" />`
              : ""
          }
          <div style="flex:1; min-width:0;">
            <div style="display:flex; justify-content:space-between; gap:6px; align-items:center; flex-wrap:wrap;">
              <strong class="small">${escapeHtml(a.studentName)}</strong>
              <span class="badge ${sevClass}">${escapeHtml(a.eventType)} • ${riskText}</span>
            </div>
            <div class="muted small" style="margin-top:4px;">${escapeHtml(a.description)}</div>
            <div class="muted small mono" style="margin-top:4px;">
              ${formatLocal(a.timestampUtc)} • Trust: ${a.newTrustScore}/100
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  els.alertsFeed.querySelectorAll(".snapshot-mini").forEach((img) => {
    img.addEventListener("click", () => {
      els.snapshotCaption.textContent = img.dataset.snap || "Evidence Snapshot";
      els.snapshotFullImg.src = img.src;
      els.snapshotModal.classList.remove("hidden");
    });
  });
}

els.closeSnapshotBtn.addEventListener("click", () => els.snapshotModal.classList.add("hidden"));

init();
