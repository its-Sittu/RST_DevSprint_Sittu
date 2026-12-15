import { requireRole, logout, apiFetch, formatLocal, escapeHtml } from "/js/auth.js";

const auth = requireRole(["Administrator", "Examiner"]);
if (!auth) throw new Error("Redirecting");

document.getElementById("logoutBtn").addEventListener("click", logout);

const els = {
  attemptPicker: document.getElementById("attemptPicker"),
  printReportBtn: document.getElementById("printReportBtn"),
  emptyState: document.getElementById("emptyState"),
  reportContent: document.getElementById("reportContent"),
  verdictBadge: document.getElementById("verdictBadge"),
  studentTitle: document.getElementById("studentTitle"),
  verdictSummary: document.getElementById("verdictSummary"),
  trustScoreVal: document.getElementById("trustScoreVal"),
  examScoreVal: document.getElementById("examScoreVal"),
  flagCountVal: document.getElementById("flagCountVal"),
  categoryBreakdown: document.getElementById("categoryBreakdown"),
  answersList: document.getElementById("answersList"),
  timelineList: document.getElementById("timelineList")
};

async function init() {
  const params = new URLSearchParams(window.location.search);
  let targetId = Number(params.get("attemptId"));

  const res = await apiFetch("/api/proctoring/attempts");
  const attempts = await res.json();

  if (!attempts.length) {
    els.emptyState.classList.remove("hidden");
    return;
  }

  if (!targetId) targetId = attempts[0].id;

  els.attemptPicker.innerHTML = attempts
    .map(
      (a) =>
        `<option value="${a.id}" ${a.id === targetId ? "selected" : ""}>#${a.id} ${escapeHtml(a.studentName)} (${escapeHtml(a.studentRollNo)}) — Trust ${a.trustScore}</option>`
    )
    .join("");

  els.attemptPicker.addEventListener("change", () => {
    const id = Number(els.attemptPicker.value);
    window.history.replaceState({}, "", `/report.html?attemptId=${id}`);
    loadReport(id);
  });

  els.printReportBtn.addEventListener("click", () => window.print());
  await loadReport(targetId);
}

async function loadReport(attemptId) {
  const res = await apiFetch(`/api/proctoring/attempts/${attemptId}/report`);
  if (!res.ok) {
    els.emptyState.classList.remove("hidden");
    els.reportContent.classList.add("hidden");
    return;
  }

  const report = await res.json();
  const s = report.attempt;

  els.emptyState.classList.add("hidden");
  els.reportContent.classList.remove("hidden");

  els.verdictBadge.textContent = report.verdict;
  els.verdictBadge.className = `badge ${
    report.verdict === "Verified Clean"
      ? "badge-success"
      : report.verdict === "Review Recommended"
      ? "badge-warning"
      : "badge-danger"
  }`;

  els.studentTitle.textContent = `${s.studentName} (${s.studentRollNo}) — ${s.examTitle}`;
  els.verdictSummary.textContent = `${report.verdictSummary} Status: ${s.status}.`;
  els.trustScoreVal.textContent = `${s.trustScore}/100`;
  els.trustScoreVal.style.color =
    s.trustScore >= 80 ? "var(--success)" : s.trustScore >= 50 ? "var(--warning)" : "var(--danger)";
  els.examScoreVal.textContent =
    s.totalMarks != null ? `${s.marksObtained}/${s.totalMarks} (${s.percentage}%)` : "In Progress";
  els.flagCountVal.textContent = s.alertCount;

  if (!report.categoryBreakdown.length) {
    els.categoryBreakdown.innerHTML = `<div class="muted small">Zero anomalies detected across Vision, Audio, Browser Lock, and Behavioral signals.</div>`;
  } else {
    els.categoryBreakdown.innerHTML = report.categoryBreakdown
      .map((c) => {
        const width = Math.min(100, c.totalRiskAdded);
        return `
          <div>
            <div style="display:flex; justify-content:space-between; font-size:0.9rem; margin-bottom:4px;">
              <strong>${escapeHtml(c.category)}</strong>
              <span class="muted">${c.eventCount} event(s) • +${c.totalRiskAdded} Risk</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${width}%; background:var(--warning);"></div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  els.answersList.innerHTML = report.answers
    .map((a) => {
      const badge = a.isCorrect
        ? `<span class="badge badge-success">Correct (+${a.marks})</span>`
        : `<span class="badge badge-danger">Incorrect / Unanswered</span>`;

      return `
        <div class="feed-item" style="flex-direction:column; gap:6px;">
          <div style="display:flex; justify-content:space-between; width:100%; align-items:center;">
            <strong class="small">Q${a.orderIndex}</strong>
            ${badge}
          </div>
          <div class="small">${escapeHtml(a.prompt)}</div>
          <div class="small muted">
            Student: <strong style="color:var(--text);">${escapeHtml(a.studentOption || "None")}</strong> •
            Key: <strong>${escapeHtml(a.correctOption)}</strong>
          </div>
        </div>
      `;
    })
    .join("");

  if (!report.timeline.length) {
    els.timelineList.innerHTML = `<div class="muted small">Clean session — no integrity events or proctor interventions logged.</div>`;
  } else {
    els.timelineList.innerHTML = report.timeline
      .map((ev) => {
        const sevClass =
          ev.severity === "High"
            ? "badge-danger"
            : ev.severity === "Medium"
            ? "badge-warning"
            : ev.severity === "Action"
            ? "badge-info"
            : "badge-muted";
        return `
          <div class="feed-item">
            ${ev.snapshotBase64 ? `<img src="${ev.snapshotBase64}" class="snapshot-mini" alt="Snapshot" />` : ""}
            <div style="flex:1;">
              <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                <div>
                  <span class="badge ${sevClass}">${escapeHtml(ev.eventType)}</span>
                  <span class="muted small" style="margin-left:6px;">${escapeHtml(ev.category)}</span>
                </div>
                <span class="muted small mono">${formatLocal(ev.timestampUtc)} • ${
                  ev.riskDelta > 0 ? `+${ev.riskDelta} Risk` : "Proctor Action"
                } • Trust ${ev.newTrustScore}/100</span>
              </div>
              <div class="small" style="margin-top:6px;">${escapeHtml(ev.description)}</div>
            </div>
          </div>
        `;
      })
      .join("");
  }
}

init();
