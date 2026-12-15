import { apiFetch, formatLocal, escapeHtml } from "/js/auth.js";

export async function renderAnalyticsDashboard(containerEl) {
  if (!containerEl) return;
  const res = await apiFetch("/api/dashboard/summary");
  if (!res.ok) {
    containerEl.innerHTML = `<div class="muted small">Could not load dashboard metrics.</div>`;
    return;
  }

  const data = await res.json();
  const c = data.counts;

  containerEl.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px; flex-wrap:wrap; gap:8px;">
      <span class="badge badge-info">Scope: ${escapeHtml(data.scope)}</span>
      <span class="muted small">Note: Browser monitoring events are best-effort review signals.</span>
    </div>

    <div class="grid-4" style="margin-bottom:16px;">
      <div class="card">
        <div class="muted small">Students / Examiners</div>
        <div style="font-size:1.55rem; font-weight:700;">${c.totalStudents} / ${c.totalExaminers}</div>
      </div>
      <div class="card">
        <div class="muted small">Examinations (Up / Active / Done)</div>
        <div style="font-size:1.55rem; font-weight:700;">${c.totalExaminations} <span class="small muted">(${c.upcomingExaminations}/${c.activeExaminations}/${c.completedExaminations})</span></div>
      </div>
      <div class="card">
        <div class="muted small">Tab Switch / Fullscreen Exit</div>
        <div style="font-size:1.55rem; font-weight:700; color:var(--warning);">${c.tabSwitchCount} / ${c.fullscreenExitCount}</div>
      </div>
      <div class="card">
        <div class="muted small">Copy/Paste Attempts</div>
        <div style="font-size:1.55rem; font-weight:700; color:var(--danger);">${c.copyPasteCount}</div>
      </div>
    </div>

    <div class="grid-2" style="align-items:start;">
      <div class="card">
        <h3 style="margin:0 0 12px;">Exam-Wise Participation &amp; Pass/Fail Summary</h3>
        <div class="feed-list">
          ${
            data.examParticipation.length === 0
              ? `<div class="muted small">No examinations in scope.</div>`
              : data.examParticipation
                  .map(
                    (e) => `
                <div class="feed-item" style="flex-direction:column; gap:6px;">
                  <div style="display:flex; justify-content:space-between; width:100%; align-items:center;">
                    <strong>${escapeHtml(e.title)}</strong>
                    <span class="badge ${e.scheduleState === "Active" ? "badge-success" : e.scheduleState === "Upcoming" ? "badge-warning" : "badge-muted"}">${escapeHtml(e.scheduleState)}</span>
                  </div>
                  <div class="small muted">
                    Attempts: <strong>${e.totalAttempts}</strong> (${e.completedAttempts} completed, ${e.inProgressAttempts} active) •
                    Pass: <strong style="color:var(--success);">${e.passedCount}</strong> / Fail: <strong style="color:var(--danger);">${e.failedCount}</strong> •
                    Avg: <strong>${e.averagePercentage}%</strong>
                  </div>
                  <div class="small muted">
                    Browser Signals — Tab Switch: <strong>${e.tabSwitchCount}</strong> • Fullscreen Exit: <strong>${e.fullscreenExitCount}</strong> • Copy/Paste: <strong>${e.copyPasteCount}</strong>
                  </div>
                </div>
              `
                  )
                  .join("")
          }
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">Student-Wise Activity &amp; Signal Counts</h3>
        <div class="feed-list">
          ${
            data.studentActivity.length === 0
              ? `<div class="muted small">No student attempts recorded yet.</div>`
              : data.studentActivity
                  .map(
                    (s) => `
                <div class="feed-item" style="justify-content:space-between; align-items:center; flex-wrap:wrap;">
                  <div>
                    <strong>${escapeHtml(s.studentName)}</strong> (${escapeHtml(s.rollNo)}) — <span class="muted small">${escapeHtml(s.examTitle)}</span>
                    <div class="small muted">
                      Status: <strong>${escapeHtml(s.status)}</strong> •
                      Score: <strong>${s.marksObtained ?? "--"}/${s.totalMarks ?? "--"}</strong> •
                      Trust: <strong>${s.trustScore}/100</strong>
                    </div>
                    <div class="small muted">
                      Tab: <strong>${s.tabSwitchCount}</strong> • FS Exit: <strong>${s.fullscreenExitCount}</strong> • Copy/Paste: <strong>${s.copyPasteCount}</strong> • Other: <strong>${s.otherSignalsCount}</strong>
                    </div>
                  </div>
                  <a class="btn btn-secondary btn-sm" href="/report.html?attemptId=${s.attemptId}">Logs &rarr;</a>
                </div>
              `
                  )
                  .join("")
          }
        </div>
      </div>
    </div>
  `;
}
