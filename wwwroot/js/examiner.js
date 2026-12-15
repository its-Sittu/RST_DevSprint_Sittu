import { requireRole, logout, apiFetch, formatLocal, toLocalInputValue, escapeHtml } from "/js/auth.js";
import { renderAnalyticsDashboard } from "/js/dashboardWidget.js";

const auth = requireRole(["Administrator", "Examiner"]);
if (!auth) throw new Error("Redirecting");

document.getElementById("examinerUserLabel").textContent = `${auth.user.fullName} (${auth.user.role})`;
if (auth.user.role === "Administrator") {
  document.getElementById("adminBackBtn").classList.remove("hidden");
}
document.getElementById("logoutBtn").addEventListener("click", logout);

const tabBtns = document.querySelectorAll(".tab-btn");
const tabs = ["analyticsTab", "examsTab", "createExamTab", "questionsTab", "subjectsTab"];
tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    tabs.forEach((id) => document.getElementById(id).classList.add("hidden"));
    document.getElementById(btn.dataset.tab).classList.remove("hidden");
    tabBtns.forEach((b) => (b.className = "btn btn-secondary tab-btn"));
    btn.className = "btn tab-btn";
  });
});

let subjects = [];
let questions = [];
let assignable = { students: [], groups: [] };

async function init() {
  const now = new Date();
  const end = new Date(now.getTime() + 60 * 60 * 1000);
  document.getElementById("exStartLocal").value = toLocalInputValue(now);
  document.getElementById("exEndLocal").value = toLocalInputValue(end);

  await Promise.all([
    renderAnalyticsDashboard(document.getElementById("analyticsTab")),
    loadSubjects(),
    loadQuestions(),
    loadAssignable(),
    loadManagedExams()
  ]);
}

async function loadSubjects() {
  const res = await apiFetch("/api/subjects");
  subjects = await res.json();

  const opts = subjects.map((s) => `<option value="${s.id}">${escapeHtml(s.code)} — ${escapeHtml(s.name)}</option>`).join("");
  document.getElementById("qSubject").innerHTML = opts;
  document.getElementById("exSubject").innerHTML = opts;
  document.getElementById("qFilterSubject").innerHTML = `<option value="">All Subjects</option>${opts}`;

  document.getElementById("subjectsList").innerHTML = subjects
    .map(
      (s) => `
    <div class="feed-item" style="justify-content:space-between; align-items:center;">
      <div>
        <strong>${escapeHtml(s.code)} — ${escapeHtml(s.name)}</strong>
        <div class="muted small">${escapeHtml(s.description || "")} • ${s.questionCount} question(s)</div>
      </div>
      <button class="btn btn-danger btn-sm del-subj" data-id="${s.id}">Delete</button>
    </div>
  `
    )
    .join("");

  document.querySelectorAll(".del-subj").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const r = await apiFetch(`/api/subjects/${btn.dataset.id}`, { method: "DELETE" });
      if (!r.ok) {
        const d = await r.json();
        alert(d.error || "Cannot delete subject.");
      }
      await loadSubjects();
    });
  });
}

async function loadQuestions() {
  const subjFilter = document.getElementById("qFilterSubject").value;
  const url = subjFilter ? `/api/questions?subjectId=${subjFilter}` : "/api/questions";
  const res = await apiFetch(url);
  questions = await res.json();

  document.getElementById("questionsList").innerHTML = questions
    .map(
      (q) => `
    <div class="feed-item" style="flex-direction:column; gap:6px;">
      <div style="display:flex; justify-content:space-between; width:100%; align-items:center; gap:8px;">
        <div>
          <span class="badge badge-info">${escapeHtml(q.subjectCode)}</span>
          <span class="badge ${q.difficulty === "Hard" ? "badge-danger" : q.difficulty === "Medium" ? "badge-warning" : "badge-success"}">${escapeHtml(q.difficulty)}</span>
          <span class="badge badge-muted">${q.marks} Marks • Ans: ${escapeHtml(q.correctOption)}</span>
        </div>
        <div style="display:flex; gap:6px;">
          <button class="btn btn-secondary btn-sm edit-q" data-id="${q.id}">Edit</button>
          <button class="btn btn-danger btn-sm del-q" data-id="${q.id}">Delete</button>
        </div>
      </div>
      <div class="small"><strong>${escapeHtml(q.prompt)}</strong></div>
      <div class="muted small">A: ${escapeHtml(q.optionA)} | B: ${escapeHtml(q.optionB)} | C: ${escapeHtml(q.optionC)} | D: ${escapeHtml(q.optionD)}</div>
    </div>
  `
    )
    .join("");

  document.querySelectorAll(".edit-q").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = questions.find((x) => x.id === Number(btn.dataset.id));
      if (!q) return;
      document.getElementById("qFormTitle").textContent = `Edit Question #${q.id}`;
      document.getElementById("editQuestionId").value = q.id;
      document.getElementById("qSubject").value = q.subjectId;
      document.getElementById("qMarks").value = q.marks;
      document.getElementById("qDifficulty").value = q.difficulty;
      document.getElementById("qPrompt").value = q.prompt;
      document.getElementById("qOptA").value = q.optionA;
      document.getElementById("qOptB").value = q.optionB;
      document.getElementById("qOptC").value = q.optionC;
      document.getElementById("qOptD").value = q.optionD;
      document.getElementById("qCorrect").value = q.correctOption;
    });
  });

  document.querySelectorAll(".del-q").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiFetch(`/api/questions/${btn.dataset.id}`, { method: "DELETE" });
      await loadQuestions();
    });
  });

  renderExamQuestionPicker();
}

function renderExamQuestionPicker() {
  const picker = document.getElementById("examQuestionPicker");
  picker.innerHTML = questions
    .map(
      (q) => `
    <label class="feed-item" style="cursor:pointer; margin:0; align-items:center;">
      <input type="checkbox" class="exam-q-chk" value="${q.id}" data-marks="${q.marks}" checked />
      <span class="small" style="flex:1;">
        <strong>[${escapeHtml(q.subjectCode)} • ${q.marks}m • ${escapeHtml(q.difficulty)}]</strong> ${escapeHtml(q.prompt)}
      </span>
    </label>
  `
    )
    .join("");

  const recalc = () => {
    let total = 0;
    picker.querySelectorAll(".exam-q-chk:checked").forEach((c) => {
      total += Number(c.dataset.marks || 0);
    });
    document.getElementById("selectedTotalMarksBadge").textContent = `Total Marks: ${total}`;
  };
  picker.querySelectorAll(".exam-q-chk").forEach((c) => c.addEventListener("change", recalc));
  recalc();
}

async function loadAssignable() {
  const res = await apiFetch("/api/manage/students");
  assignable = await res.json();

  document.getElementById("groupPicker").innerHTML = assignable.groups
    .map(
      (g) => `
    <label style="display:inline-flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
      <input type="checkbox" class="exam-grp-chk" value="${escapeHtml(g)}" checked /> Group ${escapeHtml(g)}
    </label>
  `
    )
    .join("");

  document.getElementById("studentPicker").innerHTML = assignable.students
    .map(
      (s) => `
    <label class="feed-item" style="cursor:pointer; margin:0; align-items:center;">
      <input type="checkbox" class="exam-stu-chk" value="${s.id}" />
      <span class="small">${escapeHtml(s.fullName)} (${escapeHtml(s.rollOrEmployeeId)}) • ${escapeHtml(s.studentGroup || "No Group")}</span>
    </label>
  `
    )
    .join("");
}

async function loadManagedExams() {
  const res = await apiFetch("/api/manage/exams");
  const exams = await res.json();

  document.getElementById("examsList").innerHTML = exams
    .map(
      (e) => `
    <div class="feed-item" style="flex-direction:column; gap:8px;">
      <div style="display:flex; justify-content:space-between; width:100%; align-items:flex-start; gap:8px;">
        <div>
          <strong>${escapeHtml(e.title)}</strong>
          <div class="muted small">${escapeHtml(e.subjectName)} • ${e.totalMarks} Marks (Pass: ${e.passingMarks}) • ${e.questionIds.length} Qs</div>
        </div>
        <div style="display:flex; gap:6px;">
          <span class="badge ${e.isPublished ? "badge-success" : "badge-muted"}">${e.isPublished ? "Published" : "Draft"}</span>
          <span class="badge ${e.resultsPublished ? "badge-info" : "badge-muted"}">${e.resultsPublished ? "Results Live" : "Results Hidden"}</span>
        </div>
      </div>
      <div class="small muted">
        Window: ${formatLocal(e.scheduledStartUtc)} &rarr; ${formatLocal(e.scheduledEndUtc)}
        ${e.durationMinutes ? ` • Duration: ${e.durationMinutes}m` : ""}
      </div>
      <div class="small muted">Assigned Groups: ${e.assignedGroups.join(", ") || "None"} • Attempts: ${e.attemptCount}</div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-secondary btn-sm toggle-pub" data-id="${e.id}" data-pub="${!e.isPublished}" data-res="${e.resultsPublished}">
          ${e.isPublished ? "Unpublish Exam" : "Publish Exam"}
        </button>
        <button class="btn btn-warning btn-sm toggle-res" data-id="${e.id}" data-pub="${e.isPublished}" data-res="${!e.resultsPublished}">
          ${e.resultsPublished ? "Hide Results" : "Publish Results"}
        </button>
        <button class="btn btn-sm view-results" data-id="${e.id}" data-title="${escapeHtml(e.title)}">View Results</button>
      </div>
    </div>
  `
    )
    .join("");

  document.querySelectorAll(".toggle-pub, .toggle-res").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiFetch(`/api/manage/exams/${btn.dataset.id}/publish`, {
        method: "PATCH",
        body: JSON.stringify({
          isPublished: btn.dataset.pub === "true",
          resultsPublished: btn.dataset.res === "true"
        })
      });
      await loadManagedExams();
    });
  });

  document.querySelectorAll(".view-results").forEach((btn) => {
    btn.addEventListener("click", () => loadExamResults(Number(btn.dataset.id), btn.dataset.title));
  });
}

async function loadExamResults(examId, title) {
  document.getElementById("resultsPanelTitle").textContent = `Results: ${title}`;
  const res = await apiFetch(`/api/manage/exams/${examId}/results`);
  const data = await res.json();
  const container = document.getElementById("examResultsList");

  if (!data.attempts.length) {
    container.innerHTML = `<div class="muted small">No student attempts for this exam yet.</div>`;
    return;
  }

  container.innerHTML = data.attempts
    .map(
      (a) => `
    <div class="feed-item" style="justify-content:space-between; align-items:center; flex-wrap:wrap;">
      <div>
        <strong>${escapeHtml(a.studentName)}</strong> (${escapeHtml(a.rollNo)})
        <div class="small muted">
          Status: <strong>${escapeHtml(a.status)}</strong> •
          Score: <strong>${a.marksObtained ?? "--"}/${a.totalMarks ?? "--"}</strong> (${a.percentage ?? "--"}%) •
          ${a.passed === true ? `<span style="color:var(--success);">PASS</span>` : a.passed === false ? `<span style="color:var(--danger);">FAIL</span>` : "--"} •
          Trust: <strong>${a.trustScore}/100</strong> (${a.flagCount} flags)
        </div>
      </div>
      <a class="btn btn-secondary btn-sm" href="/report.html?attemptId=${a.id}">Report &rarr;</a>
    </div>
  `
    )
    .join("");
}

document.getElementById("subjectForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await apiFetch("/api/subjects", {
    method: "POST",
    body: JSON.stringify({
      name: document.getElementById("sName").value.trim(),
      code: document.getElementById("sCode").value.trim(),
      description: document.getElementById("sDesc").value.trim()
    })
  });
  if (!res.ok) {
    const d = await res.json();
    alert(d.error || "Could not create subject.");
    return;
  }
  e.target.reset();
  await loadSubjects();
});

document.getElementById("qFilterSubject").addEventListener("change", loadQuestions);
document.getElementById("resetQBtn").addEventListener("click", () => {
  document.getElementById("qFormTitle").textContent = "Add MCQ Question";
  document.getElementById("editQuestionId").value = "";
  document.getElementById("questionForm").reset();
});

document.getElementById("questionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const editId = document.getElementById("editQuestionId").value;
  const payload = {
    subjectId: Number(document.getElementById("qSubject").value),
    prompt: document.getElementById("qPrompt").value.trim(),
    optionA: document.getElementById("qOptA").value.trim(),
    optionB: document.getElementById("qOptB").value.trim(),
    optionC: document.getElementById("qOptC").value.trim(),
    optionD: document.getElementById("qOptD").value.trim(),
    correctOption: document.getElementById("qCorrect").value,
    marks: Number(document.getElementById("qMarks").value),
    difficulty: document.getElementById("qDifficulty").value
  };

  const res = editId
    ? await apiFetch(`/api/questions/${editId}`, { method: "PUT", body: JSON.stringify(payload) })
    : await apiFetch("/api/questions", { method: "POST", body: JSON.stringify(payload) });

  if (!res.ok) {
    const d = await res.json();
    alert(d.error || "Failed to save question.");
    return;
  }
  document.getElementById("resetQBtn").click();
  await loadQuestions();
});

document.getElementById("examForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const qIds = Array.from(document.querySelectorAll(".exam-q-chk:checked")).map((c) => Number(c.value));
  const groups = Array.from(document.querySelectorAll(".exam-grp-chk:checked")).map((c) => c.value);
  const stuIds = Array.from(document.querySelectorAll(".exam-stu-chk:checked")).map((c) => Number(c.value));

  const startUtc = new Date(document.getElementById("exStartLocal").value).toISOString();
  const endUtc = new Date(document.getElementById("exEndLocal").value).toISOString();
  const durRaw = document.getElementById("exDuration").value;

  const res = await apiFetch("/api/manage/exams", {
    method: "POST",
    body: JSON.stringify({
      title: document.getElementById("exTitle").value.trim(),
      description: document.getElementById("exDesc").value.trim(),
      instructions: document.getElementById("exInstr").value.trim(),
      subjectId: Number(document.getElementById("exSubject").value),
      questionIds: qIds,
      passingMarks: Number(document.getElementById("exPassing").value),
      unansweredMarks: Number(document.getElementById("exUnanswered").value || 0),
      scheduledStartUtc: startUtc,
      scheduledEndUtc: endUtc,
      durationMinutes: durRaw ? Number(durRaw) : null,
      assignedStudentIds: stuIds,
      assignedGroups: groups,
      isPublished: document.getElementById("exPublished").checked,
      resultsPublished: document.getElementById("exResultsPublished").checked
    })
  });

  const data = await res.json();
  const msgEl = document.getElementById("examMsg");
  if (!res.ok) {
    msgEl.textContent = data.error || "Could not schedule exam.";
    msgEl.className = "badge badge-danger";
    msgEl.classList.remove("hidden");
    return;
  }

  msgEl.textContent = `Exam '${data.title}' scheduled (${data.totalMarks} marks).`;
  msgEl.className = "badge badge-success";
  msgEl.classList.remove("hidden");
  await loadManagedExams();
});

document.getElementById("refreshExamsBtn").addEventListener("click", loadManagedExams);

init();
