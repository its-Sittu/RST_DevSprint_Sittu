import { requireRole, logout, apiFetch, formatLocal, escapeHtml } from "/js/auth.js";
import { ProctorMonitor } from "/js/monitor.js";

const auth = requireRole(["Student"]);
if (!auth) throw new Error("Redirecting");

const ACTIVE_ATTEMPT_KEY = "examsphere_active_attempt_id";

const els = {
  portalNavRight: document.getElementById("portalNavRight"),
  studentHeaderLabel: document.getElementById("studentHeaderLabel"),
  logoutBtn: document.getElementById("logoutBtn"),
  dashboardSection: document.getElementById("dashboardSection"),
  examSection: document.getElementById("examSection"),
  doneSection: document.getElementById("doneSection"),
  examHeaderStats: document.getElementById("examHeaderStats"),
  assignedExamsList: document.getElementById("assignedExamsList"),
  publishedResultsList: document.getElementById("publishedResultsList"),
  refreshAssignedBtn: document.getElementById("refreshAssignedBtn"),
  previewVideo: document.getElementById("previewVideo"),
  liveVideo: document.getElementById("liveVideo"),
  camStatusPill: document.getElementById("camStatusPill"),
  micStatusPill: document.getElementById("micStatusPill"),
  visionEnginePill: document.getElementById("visionEnginePill"),
  micLevelBar: document.getElementById("micLevelBar"),
  micPctLabel: document.getElementById("micPctLabel"),
  liveMicBar: document.getElementById("liveMicBar"),
  liveMicLabel: document.getElementById("liveMicLabel"),
  examTitle: document.getElementById("examTitle"),
  studentMeta: document.getElementById("studentMeta"),
  answerProgressPill: document.getElementById("answerProgressPill"),
  browserWarningBanner: document.getElementById("browserWarningBanner"),
  browserWarningText: document.getElementById("browserWarningText"),
  dismissBrowserWarnBtn: document.getElementById("dismissBrowserWarnBtn"),
  questionNav: document.getElementById("questionNav"),
  questionContainer: document.getElementById("questionContainer"),
  prevBtn: document.getElementById("prevBtn"),
  nextBtn: document.getElementById("nextBtn"),
  timerBadge: document.getElementById("timerBadge"),
  trustBadge: document.getElementById("trustBadge"),
  saveStatusBadge: document.getElementById("saveStatusBadge"),
  signalRStatus: document.getElementById("signalRStatus"),
  facePill: document.getElementById("facePill"),
  gazePill: document.getElementById("gazePill"),
  localAlertCount: document.getElementById("localAlertCount"),
  localAlertsFeed: document.getElementById("localAlertsFeed"),
  fullscreenBtn: document.getElementById("fullscreenBtn"),
  submitExamBtn: document.getElementById("submitExamBtn"),
  warningOverlay: document.getElementById("warningOverlay"),
  warningMessageText: document.getElementById("warningMessageText"),
  ackWarningBtn: document.getElementById("ackWarningBtn"),
  freezeOverlay: document.getElementById("freezeOverlay"),
  freezeReasonText: document.getElementById("freezeReasonText"),
  doneStatusBadge: document.getElementById("doneStatusBadge"),
  doneHeading: document.getElementById("doneHeading"),
  doneMessage: document.getElementById("doneMessage"),
  doneScoreVal: document.getElementById("doneScoreVal"),
  doneTrustScore: document.getElementById("doneTrustScore"),
  backToDashboardBtn: document.getElementById("backToDashboardBtn"),
  roomTourModal: document.getElementById("roomTourModal"),
  roomTourVideo: document.getElementById("roomTourVideo"),
  roomTourInstruction: document.getElementById("roomTourInstruction"),
  roomTourSectorLabel: document.getElementById("roomTourSectorLabel"),
  roomTourPctLabel: document.getElementById("roomTourPctLabel"),
  roomTourProgressBar: document.getElementById("roomTourProgressBar"),
  roomTourVerifiedBanner: document.getElementById("roomTourVerifiedBanner"),
  captureSectorBtn: document.getElementById("captureSectorBtn"),
  proceedExamBtn: document.getElementById("proceedExamBtn"),
  cancelRoomTourBtn: document.getElementById("cancelRoomTourBtn"),
  voiceTestModal: document.getElementById("voiceTestModal"),
  readingPassageBox: document.getElementById("readingPassageBox"),
  voiceWordProgress: document.getElementById("voiceWordProgress"),
  voiceMicPctLabel: document.getElementById("voiceMicPctLabel"),
  voiceMicBar: document.getElementById("voiceMicBar"),
  voiceTranscriptBox: document.getElementById("voiceTranscriptBox"),
  voiceVerifiedBanner: document.getElementById("voiceVerifiedBanner"),
  startVoiceMicBtn: document.getElementById("startVoiceMicBtn"),
  proceedToTestBtn: document.getElementById("proceedToTestBtn"),
  cancelVoiceTestBtn: document.getElementById("cancelVoiceTestBtn")
};

els.studentHeaderLabel.textContent = `${auth.user.fullName} (${auth.user.rollOrEmployeeId || auth.user.email}) • ${auth.user.studentGroup || "No Group"}`;
els.logoutBtn.addEventListener("click", logout);

let monitor = null;
let hub = null;
let attemptId = null;
let exam = null;
let answers = {};
let currentIdx = 0;
let alertCount = 0;
let serverOffsetMs = 0;
let effectiveEndMs = 0;
let timerInterval = null;
let heartbeatInterval = null;
let autoSaveTimeout = null;
let isFinished = false;

async function init() {
  monitor = new ProctorMonitor({
    videoEl: els.previewVideo,
    onAlert: handleLocalAlert,
    onSensorStatus: updateSensorPills,
    onMicLevel: (pct) => {
      els.micLevelBar.style.width = `${pct}%`;
      els.micPctLabel.textContent = `${pct}%`;
      els.liveMicBar.style.width = `${pct}%`;
      els.liveMicLabel.textContent = `${pct}%`;
    },
    onFullscreenExit: async () => {
      if (!isFinished && attemptId) {
        await submitExam(true, "Examination was automatically submitted because you exited fullscreen mode.");
      }
    }
  });

  await monitor.initMedia();

  // Preserve state after page refresh / network interruption
  const savedAttemptId = sessionStorage.getItem(ACTIVE_ATTEMPT_KEY);
  if (savedAttemptId) {
    const res = await apiFetch(`/api/student/attempts/${savedAttemptId}`);
    if (res.ok) {
      const payload = await res.json();
      if (payload.status === "InProgress" || payload.status === "Frozen") {
        await enterExamWorkspace(payload);
        return;
      }
    }
    sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
  }

  await loadDashboard();
}

async function loadDashboard() {
  const [examsRes, resultsRes] = await Promise.all([
    apiFetch("/api/student/exams"),
    apiFetch("/api/student/results")
  ]);
  const examsData = await examsRes.json();
  const results = await resultsRes.json();

  serverOffsetMs = Date.parse(examsData.serverUtcNow) - Date.now();

  if (!examsData.exams.length) {
    els.assignedExamsList.innerHTML = `<div class="muted small">No examinations are currently assigned to you.</div>`;
  } else {
    els.assignedExamsList.innerHTML = examsData.exams
      .map((ex) => {
        const att = ex.attempt;
        const attDone = att && ["Submitted", "AutoSubmitted", "ForceSubmitted"].includes(att.status);
        const attActive = att && (att.status === "InProgress" || att.status === "Frozen");

        let windowBadge = `<span class="badge badge-success">Open Now</span>`;
        if (ex.windowState === "Upcoming") windowBadge = `<span class="badge badge-warning">Upcoming</span>`;
        if (ex.windowState === "Ended") windowBadge = `<span class="badge badge-muted">Window Ended</span>`;

        let actionHtml = "";
        if (attDone) {
          actionHtml = `<span class="badge badge-info">Completed (${escapeHtml(att.status)})</span>`;
        } else if (attActive) {
          actionHtml = `<button class="btn btn-warning btn-sm start-exam-btn" data-id="${ex.id}">Resume Active Attempt &rarr;</button>`;
        } else if (ex.windowState === "Open") {
          actionHtml = `<button class="btn btn-sm start-exam-btn" data-id="${ex.id}">Start Examination &rarr;</button>`;
        } else if (ex.windowState === "Upcoming") {
          actionHtml = `<button class="btn btn-secondary btn-sm" disabled>Opens ${formatLocal(ex.scheduledStartUtc)}</button>`;
        } else {
          actionHtml = `<button class="btn btn-secondary btn-sm" disabled>Window Closed</button>`;
        }

        return `
          <div class="feed-item" style="flex-direction:column; gap:8px;">
            <div style="display:flex; justify-content:space-between; width:100%; align-items:flex-start; gap:8px;">
              <div>
                <strong style="font-size:1.05rem;">${escapeHtml(ex.title)}</strong>
                <div class="muted small">${escapeHtml(ex.subjectCode)} — ${escapeHtml(ex.subjectName)} • ${ex.questionCount} Qs • ${ex.totalMarks} Marks (Pass: ${ex.passingMarks})</div>
              </div>
              ${windowBadge}
            </div>
            <div class="small muted">${escapeHtml(ex.instructions || ex.description || "")}</div>
            <div class="small muted">
              Window: <strong>${formatLocal(ex.scheduledStartUtc)}</strong> to <strong>${formatLocal(ex.scheduledEndUtc)}</strong>
              ${ex.durationMinutes ? ` • Duration: <strong>${ex.durationMinutes} min</strong>` : ""}
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; width:100%; margin-top:4px;">
              ${actionHtml}
            </div>
          </div>
        `;
      })
      .join("");

    els.assignedExamsList.querySelectorAll(".start-exam-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const examId = Number(btn.dataset.id);
        const isResume = btn.textContent.includes("Resume");
        if (isResume) {
          startOrResumeExam(examId, null);
        } else {
          openRoomTourModal(examId);
        }
      });
    });
  }

  if (!results.length) {
    els.publishedResultsList.innerHTML = `<div class="muted small">No published results available yet.</div>`;
  } else {
    els.publishedResultsList.innerHTML = results
      .map(
        (r) => `
      <div class="feed-item" style="justify-content:space-between; align-items:center;">
        <div>
          <strong>${escapeHtml(r.examTitle)}</strong>
          <div class="small muted">
            Score: <strong>${r.marksObtained}/${r.totalMarks}</strong> (${r.percentage}%) •
            Trust: <strong>${r.trustScore}/100</strong>
          </div>
        </div>
        <span class="badge ${r.passed ? "badge-success" : "badge-danger"}">${r.passed ? "PASSED" : "FAILED"}</span>
      </div>
    `
      )
      .join("");
  }
}

const SECTOR_NAMES = ["Front (0°)", "Right (90°)", "Back (180°)", "Left (270°)"];
let roomTourState = null;

function openRoomTourModal(examId) {
  stopRoomTourLoop();
  roomTourState = {
    examId,
    sectorIdx: 0,
    snapshots: [null, null, null, null],
    prevFrame: null,
    motionAccumulator: 0,
    lastCaptureAt: Date.now(),
    timer: null,
    collage: null
  };

  for (let i = 0; i < 4; i++) {
    const st = document.getElementById(`secStatus${i}`);
    const img = document.getElementById(`secImg${i}`);
    st.textContent = "Pending";
    st.className = "badge badge-muted";
    img.style.display = "none";
    img.src = "";
  }

  els.roomTourVerifiedBanner.classList.add("hidden");
  els.roomTourProgressBar.style.width = "0%";
  els.roomTourProgressBar.style.background = "var(--info)";
  els.roomTourPctLabel.textContent = "0%";
  els.roomTourSectorLabel.innerHTML = `Current: <strong>${SECTOR_NAMES[0]}</strong>`;
  els.proceedExamBtn.disabled = true;
  els.captureSectorBtn.disabled = false;
  els.roomTourModal.classList.remove("hidden");

  if (monitor?.stream) {
    els.roomTourVideo.srcObject = monitor.stream;
    els.roomTourVideo.play().catch(() => {});
    els.roomTourInstruction.innerHTML =
      'Slowly rotate your camera 360&deg; around your workspace. Panning motion automatically captures each sector, or click <strong>Capture Current Sector</strong>.';
    roomTourState.timer = setInterval(tickRoomTourMotion, 350);
  } else {
    els.roomTourInstruction.textContent =
      "No camera detected on this device. You may proceed without a 360° video scan (hardware unavailable will be noted).";
    els.captureSectorBtn.disabled = true;
    completeRoomTour(true);
  }
}

function stopRoomTourLoop() {
  if (roomTourState?.timer) {
    clearInterval(roomTourState.timer);
    roomTourState.timer = null;
  }
}

function tickRoomTourMotion() {
  if (!roomTourState || roomTourState.sectorIdx >= 4) return;
  if (!els.roomTourVideo || els.roomTourVideo.readyState < 2) return;

  const c = document.createElement("canvas");
  c.width = 80;
  c.height = 60;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(els.roomTourVideo, 0, 0, 80, 60);
  const curr = ctx.getImageData(0, 0, 80, 60).data;

  if (roomTourState.prevFrame) {
    let diff = 0;
    for (let i = 0; i < curr.length; i += 8) {
      diff += Math.abs(curr[i] - roomTourState.prevFrame[i]);
    }
    const avgDiff = diff / (curr.length / 8);
    if (avgDiff > 10) {
      roomTourState.motionAccumulator += avgDiff;
    }

    // Require ~1.8s+ since last sector and meaningful pan motion
    if (roomTourState.motionAccumulator > 95 && Date.now() - roomTourState.lastCaptureAt > 1800) {
      captureCurrentRoomSector();
    }
  }
  roomTourState.prevFrame = curr;
}

function captureCurrentRoomSector() {
  if (!roomTourState || roomTourState.sectorIdx >= 4) return;
  const idx = roomTourState.sectorIdx;

  let snap = null;
  if (els.roomTourVideo && els.roomTourVideo.readyState >= 2) {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    const ctx = c.getContext("2d");
    ctx.drawImage(els.roomTourVideo, 0, 0, 320, 240);
    snap = c.toDataURL("image/jpeg", 0.55);
  }

  roomTourState.snapshots[idx] = snap;
  roomTourState.motionAccumulator = 0;
  roomTourState.lastCaptureAt = Date.now();

  const st = document.getElementById(`secStatus${idx}`);
  const img = document.getElementById(`secImg${idx}`);
  st.textContent = "Verified";
  st.className = "badge badge-success";
  if (snap) {
    img.src = snap;
    img.style.display = "block";
  }

  roomTourState.sectorIdx += 1;
  const pct = Math.round((roomTourState.sectorIdx / 4) * 100);
  els.roomTourProgressBar.style.width = `${pct}%`;
  els.roomTourPctLabel.textContent = `${pct}%`;

  if (roomTourState.sectorIdx < 4) {
    els.roomTourSectorLabel.innerHTML = `Current: <strong>${SECTOR_NAMES[roomTourState.sectorIdx]}</strong>`;
  } else {
    completeRoomTour(false);
  }
}

async function completeRoomTour(noCamera) {
  stopRoomTourLoop();
  els.captureSectorBtn.disabled = true;
  els.roomTourProgressBar.style.width = "100%";
  els.roomTourProgressBar.style.background = "var(--success)";
  els.roomTourPctLabel.textContent = "100%";
  els.roomTourSectorLabel.innerHTML = `Status: <strong style="color:var(--success);">360&deg; Verified</strong>`;
  els.roomTourVerifiedBanner.classList.remove("hidden");
  els.proceedExamBtn.disabled = false;

  if (!noCamera) {
    roomTourState.collage = await buildRoomTourCollage(roomTourState.snapshots);
  }

  try {
    if ("speechSynthesis" in window) {
      const utter = new SpeechSynthesisUtterance("Room verification complete. Now you may proceed.");
      window.speechSynthesis.speak(utter);
    }
  } catch {
    // ignore speech synthesis errors
  }
}

async function buildRoomTourCollage(snapshots) {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#0b1020";
  ctx.fillRect(0, 0, 640, 480);

  const coords = [
    [0, 0, "0° Front"],
    [320, 0, "90° Right"],
    [0, 240, "180° Back"],
    [320, 240, "270° Left"]
  ];

  for (let i = 0; i < 4; i++) {
    const [x, y, label] = coords[i];
    if (snapshots[i]) {
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, x, y, 320, 240);
          resolve();
        };
        img.onerror = resolve;
        img.src = snapshots[i];
      });
    }
    ctx.fillStyle = "rgba(11, 16, 32, 0.72)";
    ctx.fillRect(x + 8, y + 8, 92, 24);
    ctx.fillStyle = "#6ee7b7";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText(label, x + 14, y + 25);
  }

  return canvas.toDataURL("image/jpeg", 0.55);
}

els.captureSectorBtn.addEventListener("click", captureCurrentRoomSector);

els.cancelRoomTourBtn.addEventListener("click", () => {
  stopRoomTourLoop();
  roomTourState = null;
  els.roomTourModal.classList.add("hidden");
});

els.proceedExamBtn.addEventListener("click", () => {
  if (!roomTourState) return;
  const { examId, collage } = roomTourState;
  stopRoomTourLoop();
  els.roomTourModal.classList.add("hidden");
  openVoiceTestModal(examId, collage);
});

const READING_PASSAGE =
  "I confirm that I am taking this online examination honestly and independently in a quiet environment without unauthorized assistance. I understand that my webcam, microphone, and browser activity including tab switching, window focus, fullscreen mode, and clipboard actions are monitored for academic integrity. I have completed the three hundred sixty degree room verification and confirmed that no prohibited notes, textbooks, mobile phones, or second screens are present on my desk. By reading this statement aloud, I verify that my microphone is functioning clearly and agree to abide by all examination rules and server enforced deadlines.";

let voiceTestState = null;

function openVoiceTestModal(examId, roomTourCollage) {
  stopVoiceTest();
  const words = READING_PASSAGE.split(/\s+/);
  els.readingPassageBox.innerHTML = words
    .map((w, idx) => `<span id="rw_${idx}" style="transition:color 0.15s;">${escapeHtml(w)}</span>`)
    .join(" ");

  voiceTestState = {
    examId,
    roomTourCollage,
    words,
    matchedIndices: new Set(),
    transcript: "",
    activeVoiceTicks: 0,
    peakMicPct: 0,
    verified: false,
    recognition: null,
    micTimer: null
  };

  els.voiceWordProgress.textContent = "0% verified";
  els.voiceWordProgress.className = "badge badge-muted";
  els.voiceMicBar.style.width = "0%";
  els.voiceMicPctLabel.textContent = "0%";
  els.voiceTranscriptBox.textContent = "Click 'Open Mic & Start Reading' and read the passage aloud...";
  els.voiceVerifiedBanner.classList.add("hidden");
  els.proceedToTestBtn.disabled = true;
  els.startVoiceMicBtn.disabled = false;
  els.startVoiceMicBtn.textContent = "Open Mic & Start Reading";
  els.voiceTestModal.classList.remove("hidden");

  const hasMic = Boolean(monitor?.stream && monitor.stream.getAudioTracks().length > 0);
  if (!hasMic) {
    els.voiceTranscriptBox.textContent =
      "No microphone detected on this device. You may proceed to test (audio hardware unavailable will be noted).";
    els.startVoiceMicBtn.disabled = true;
    markVoiceVerified("Microphone unavailable on device.");
  }
}

function stopVoiceTest() {
  if (voiceTestState?.micTimer) {
    clearInterval(voiceTestState.micTimer);
    voiceTestState.micTimer = null;
  }
  if (voiceTestState?.recognition) {
    try {
      voiceTestState.recognition.onend = null;
      voiceTestState.recognition.stop();
    } catch {
      // ignore
    }
    voiceTestState.recognition = null;
  }
}

els.startVoiceMicBtn.addEventListener("click", async () => {
  if (!voiceTestState) return;
  if (monitor?.audioCtx?.state === "suspended") {
    await monitor.audioCtx.resume().catch(() => {});
  }

  els.startVoiceMicBtn.disabled = true;
  els.startVoiceMicBtn.textContent = "Listening... Read Passage Aloud";
  els.voiceTranscriptBox.textContent = "Listening for your voice...";

  // 1. Live Web Audio API RMS mic meter + sustained voice energy fallback
  voiceTestState.micTimer = setInterval(() => {
    if (!voiceTestState || !monitor?.analyser || !monitor?.audioBuffer) return;
    monitor.analyser.getByteTimeDomainData(monitor.audioBuffer);
    let sumSq = 0;
    for (let i = 0; i < monitor.audioBuffer.length; i++) {
      const n = (monitor.audioBuffer[i] - 128) / 128;
      sumSq += n * n;
    }
    const rms = Math.sqrt(sumSq / monitor.audioBuffer.length);
    const pct = Math.min(100, Math.round(rms * 350));
    voiceTestState.peakMicPct = Math.max(voiceTestState.peakMicPct, pct);

    els.voiceMicBar.style.width = `${pct}%`;
    els.voiceMicPctLabel.textContent = `${pct}%`;

    if (rms > 0.03) {
      voiceTestState.activeVoiceTicks += 1;
      const pctVoice = Math.min(100, Math.round((voiceTestState.activeVoiceTicks / 16) * 100));
      if (!voiceTestState.verified && voiceTestState.matchedIndices.size === 0) {
        els.voiceWordProgress.textContent = `${pctVoice}% mic verified`;
      }
      if (!voiceTestState.verified && voiceTestState.activeVoiceTicks >= 16) {
        markVoiceVerified(`Sustained voice input detected (peak mic ${voiceTestState.peakMicPct}%).`);
      }
    }
  }, 200);

  // 2. Web Speech API live transcript & passage word matching (Chrome / Edge)
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      voiceTestState.recognition = rec;

      rec.onresult = (event) => {
        if (!voiceTestState) return;
        let combined = "";
        for (let i = 0; i < event.results.length; i++) {
          combined += " " + event.results[i][0].transcript;
        }
        voiceTestState.transcript = combined.trim();
        els.voiceTranscriptBox.textContent = `Heard: "${voiceTestState.transcript}"`;

        const spokenTokens = new Set(
          voiceTestState.transcript
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, "")
            .split(/\s+/)
            .filter((t) => t.length >= 3)
        );

        voiceTestState.words.forEach((w, idx) => {
          const clean = w.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (clean.length >= 3 && spokenTokens.has(clean)) {
            voiceTestState.matchedIndices.add(idx);
            const span = document.getElementById(`rw_${idx}`);
            if (span) span.style.color = "var(--success)";
          }
        });

        const matchCount = voiceTestState.matchedIndices.size;
        const pct = Math.min(100, Math.round((matchCount / 8) * 100));
        els.voiceWordProgress.textContent = `${pct}% verified (${matchCount} words)`;

        if (!voiceTestState.verified && matchCount >= 8) {
          markVoiceVerified(`Spoken passage verified (${matchCount} words matched, peak mic ${voiceTestState.peakMicPct}%).`);
        }
      };

      rec.onerror = () => {
        // RMS mic timer continues smoothly as fallback
      };

      rec.start();
    } catch {
      // RMS mic timer handles verification
    }
  }
});

function markVoiceVerified(summaryNote) {
  if (!voiceTestState || voiceTestState.verified) return;
  voiceTestState.verified = true;
  voiceTestState.summaryNote = summaryNote;
  els.voiceWordProgress.textContent = "100% Verified";
  els.voiceWordProgress.className = "badge badge-success";
  els.voiceVerifiedBanner.classList.remove("hidden");
  els.proceedToTestBtn.disabled = false;
  els.startVoiceMicBtn.textContent = "Mic & Voice Verified";

  try {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance("Microphone verified. Now you may proceed to test."));
    }
  } catch {
    // ignore
  }
}

els.cancelVoiceTestBtn.addEventListener("click", () => {
  stopVoiceTest();
  voiceTestState = null;
  els.voiceTestModal.classList.add("hidden");
});

els.proceedToTestBtn.addEventListener("click", async () => {
  if (!voiceTestState) return;
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    // checked below
  }
  if (!document.fullscreenElement) {
    alert("Fullscreen mode is mandatory! Please allow fullscreen to start the examination.");
    return;
  }

  const { examId, roomTourCollage, summaryNote } = voiceTestState;
  stopVoiceTest();
  els.voiceTestModal.classList.add("hidden");
  await startOrResumeExam(examId, roomTourCollage, true, summaryNote || "Mic & voice check verified.");
});

async function startOrResumeExam(examId, roomTourCollage = null, wasRoomTour = false, voiceSummary = null) {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    // checked below
  }
  if (!document.fullscreenElement) {
    alert("Fullscreen mode is mandatory! Please allow fullscreen to start or resume the examination.");
    return;
  }

  const res = await apiFetch(`/api/student/exams/${examId}/start`, { method: "POST" });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Cannot start examination.");
    await loadDashboard();
    return;
  }

  if (wasRoomTour) {
    await apiFetch(`/api/student/attempts/${data.attemptId}/events`, {
      method: "POST",
      body: JSON.stringify({
        eventType: "RoomScan360",
        description: roomTourCollage
          ? "360-degree room tour completed and verified before starting exam."
          : "Pre-exam room check completed (camera unavailable on device).",
        warningDisplayed: false,
        snapshotBase64: roomTourCollage
      })
    }).catch(() => {});

    await apiFetch(`/api/student/attempts/${data.attemptId}/events`, {
      method: "POST",
      body: JSON.stringify({
        eventType: "MicVoiceCheck",
        description: voiceSummary || "Pre-exam microphone and read-aloud check verified.",
        warningDisplayed: false
      })
    }).catch(() => {});
  }

  await enterExamWorkspace(data);
}

async function enterExamWorkspace(payload) {
  isFinished = false;
  attemptId = payload.attemptId;
  exam = payload.exam;
  currentIdx = 0;
  alertCount = 0;
  els.localAlertsFeed.innerHTML = `<div class="muted small">No integrity flags recorded yet.</div>`;
  els.localAlertCount.textContent = "0 flags";

  sessionStorage.setItem(ACTIVE_ATTEMPT_KEY, String(attemptId));

  // Merge server answers with any local backup
  const localRaw = localStorage.getItem(`examsphere_answers_${attemptId}`);
  const localParsed = localRaw ? JSON.parse(localRaw) : {};
  answers = { ...localParsed, ...(payload.answers || {}) };

  serverOffsetMs = Date.parse(payload.serverUtcNow) - Date.now();
  effectiveEndMs = Date.parse(payload.effectiveEndUtc);

  if (monitor.stream) {
    els.liveVideo.srcObject = monitor.stream;
    await els.liveVideo.play().catch(() => {});
    monitor.videoEl = els.liveVideo;
  }

  els.dashboardSection.classList.add("hidden");
  els.doneSection.classList.add("hidden");
  els.portalNavRight.classList.add("hidden");
  els.examSection.classList.remove("hidden");
  els.examHeaderStats.classList.remove("hidden");

  els.examTitle.textContent = exam.title;
  els.studentMeta.textContent = `${auth.user.fullName} (${auth.user.rollOrEmployeeId}) • Ends ${formatLocal(payload.effectiveEndUtc)}`;

  updateTrustBadge(payload.trustScore ?? 100);
  if (payload.status === "Frozen") {
    els.freezeReasonText.textContent = "Your attempt is currently paused by the proctor.";
    els.freezeOverlay.classList.remove("hidden");
  }

  await connectSignalR();
  monitor.start();
  startServerSyncedTimer();
  renderQuestion();
}

function updateSensorPills(status) {
  if (status.camera !== undefined) {
    const ok = status.camera !== "unavailable";
    els.camStatusPill.textContent = ok ? "Camera: Active" : "Camera: Unavailable";
    els.camStatusPill.className = `badge ${ok ? "badge-success" : "badge-danger"}`;
    els.visionEnginePill.textContent = `Vision: ${status.camera}`;
    els.visionEnginePill.className = `badge ${status.camera === "mediapipe" ? "badge-success" : "badge-warning"}`;
  }
  if (status.mic !== undefined) {
    const ok = status.mic === "active";
    els.micStatusPill.textContent = ok ? "Mic: Active" : "Mic: Unavailable";
    els.micStatusPill.className = `badge ${ok ? "badge-success" : "badge-warning"}`;
  }
  if (status.faceCount !== undefined) {
    els.facePill.textContent = `Faces: ${status.faceCount}`;
    els.facePill.className = `badge ${status.faceCount === 1 ? "badge-success" : "badge-danger"}`;
  }
  if (status.gaze !== undefined) {
    els.gazePill.textContent = `Gaze: ${status.gaze}`;
    els.gazePill.className = `badge ${status.gaze === "focused" || status.gaze === "fallback" ? "badge-success" : "badge-warning"}`;
  }
}

async function handleLocalAlert({ eventType, description, snapshotBase64 }) {
  if (isFinished || !attemptId) return;

  alertCount += 1;
  els.localAlertCount.textContent = `${alertCount} flag${alertCount === 1 ? "" : "s"}`;
  els.localAlertCount.className = "badge badge-warning";
  if (alertCount === 1) els.localAlertsFeed.innerHTML = "";

  // Feature 6: Display immediate warning banner to student
  els.browserWarningText.textContent = `Monitoring Alert (${eventType}): ${description} This activity has been logged for examiner review.`;
  els.browserWarningBanner.classList.remove("hidden");

  const item = document.createElement("div");
  item.className = "feed-item";
  item.innerHTML = `
    <div style="flex:1;">
      <div style="display:flex; justify-content:space-between; gap:8px;">
        <strong class="small">${escapeHtml(eventType)}</strong>
        <span class="muted small mono">${new Date().toLocaleTimeString()}</span>
      </div>
      <div class="muted small">${escapeHtml(description)}</div>
    </div>
  `;
  els.localAlertsFeed.prepend(item);

  if (hub && hub.state === signalR.HubConnectionState.Connected) {
    await hub.invoke("SendTelemetryEvent", {
      attemptId,
      eventType,
      description,
      snapshotBase64
    }).catch(() => {});
  } else {
    // REST fallback ensures browser events are always logged even if SignalR is offline
    await apiFetch(`/api/student/attempts/${attemptId}/events`, {
      method: "POST",
      body: JSON.stringify({ eventType, description, warningDisplayed: true, snapshotBase64 })
    }).catch(() => {});
  }
}

async function connectSignalR() {
  hub = new signalR.HubConnectionBuilder()
    .withUrl("/hubs/proctor", {
      accessTokenFactory: () => auth.token
    })
    .withAutomaticReconnect()
    .build();

  hub.on("ReceiveScoreUpdate", (_risk, trust, status) => {
    updateTrustBadge(trust);
    if (status === "Frozen") els.freezeOverlay.classList.remove("hidden");
  });

  hub.on("ReceiveWarning", (message) => {
    els.warningMessageText.textContent = message;
    els.warningOverlay.classList.remove("hidden");
    playBeep();
  });

  hub.on("ReceiveFreezeState", (freeze, reason) => {
    if (freeze) {
      els.freezeReasonText.textContent = reason;
      els.freezeOverlay.classList.remove("hidden");
    } else {
      els.freezeOverlay.classList.add("hidden");
    }
  });

  hub.on("ReceiveForceSubmit", async (reason) => {
    await finalizeScreen("ForceSubmitted", reason);
  });

  hub.on("ReceiveAutoSubmitted", async (reason) => {
    await finalizeScreen("AutoSubmitted", reason);
  });

  hub.onreconnected(async () => {
    els.signalRStatus.textContent = "Live Connected";
    els.signalRStatus.className = "badge badge-success";
    await hub.invoke("JoinAsStudent", attemptId);
  });

  try {
    await hub.start();
    els.signalRStatus.textContent = "Live Connected";
    els.signalRStatus.className = "badge badge-success";
    await hub.invoke("JoinAsStudent", attemptId);
  } catch {
    els.signalRStatus.textContent = "Offline Mode";
    els.signalRStatus.className = "badge badge-danger";
  }

  clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(async () => {
    if (isFinished || !hub || hub.state !== signalR.HubConnectionState.Connected) return;
    const thumb = monitor.captureSnapshot();
    await hub.invoke("SendHeartbeat", attemptId, thumb).catch(() => {});
  }, 5000);
}

function updateTrustBadge(trust) {
  els.trustBadge.textContent = `Trust: ${trust}/100`;
  if (trust >= 80) els.trustBadge.className = "badge badge-success";
  else if (trust >= 50) els.trustBadge.className = "badge badge-warning";
  else els.trustBadge.className = "badge badge-danger";
}

function startServerSyncedTimer() {
  clearInterval(timerInterval);
  const tick = async () => {
    if (isFinished) return;
    const nowServerMs = Date.now() + serverOffsetMs;
    const remainingSec = Math.max(0, Math.floor((effectiveEndMs - nowServerMs) / 1000));
    const mins = String(Math.floor(remainingSec / 60)).padStart(2, "0");
    const secs = String(remainingSec % 60).padStart(2, "0");
    els.timerBadge.textContent = `${mins}:${secs}`;
    els.timerBadge.className = remainingSec <= 120 ? "badge badge-danger mono" : "badge badge-info mono";

    if (remainingSec <= 0) {
      clearInterval(timerInterval);
      await submitExam(true);
    }
  };
  tick();
  timerInterval = setInterval(tick, 1000);
}

function renderQuestion() {
  const q = exam.questions[currentIdx];
  const answeredCount = exam.questions.filter((item) => Boolean(answers[item.id])).length;
  const unansweredCount = exam.questions.length - answeredCount;
  els.answerProgressPill.textContent = `Answered: ${answeredCount} / ${exam.questions.length} • Unanswered: ${unansweredCount}`;

  els.questionNav.innerHTML = exam.questions
    .map((item, idx) => {
      const answered = Boolean(answers[item.id]);
      const active = idx === currentIdx;
      const cls = active ? "btn btn-sm" : answered ? "btn btn-success btn-sm" : "btn btn-secondary btn-sm";
      return `<button type="button" class="${cls}" data-idx="${idx}">Q${idx + 1}</button>`;
    })
    .join("");

  els.questionNav.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentIdx = Number(btn.dataset.idx);
      renderQuestion();
    });
  });

  const savedVal = answers[q.id] || "";
  const options = [
    ["A", q.optionA],
    ["B", q.optionB],
    ["C", q.optionC],
    ["D", q.optionD]
  ];

  els.questionContainer.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
      <span class="muted small">Question ${currentIdx + 1} of ${exam.questions.length}</span>
      <span class="badge badge-muted">${q.marks} Marks • ${escapeHtml(q.difficulty)}</span>
    </div>
    <h3 style="margin:0 0 18px;">${escapeHtml(q.prompt)}</h3>
    <div>
      ${options
        .map(
          ([letter, text]) => `
        <label class="option-card ${savedVal === letter ? "selected" : ""}">
          <input type="radio" name="q_${q.id}" value="${letter}" ${savedVal === letter ? "checked" : ""} />
          <span><strong>${letter}.</strong> ${escapeHtml(text)}</span>
        </label>
      `
        )
        .join("")}
    </div>
  `;

  els.questionContainer.querySelectorAll(`input[name="q_${q.id}"]`).forEach((radio) => {
    radio.addEventListener("change", () => {
      answers[q.id] = radio.value;
      localStorage.setItem(`examsphere_answers_${attemptId}`, JSON.stringify(answers));
      scheduleAutoSave();
      renderQuestion();
    });
  });

  els.prevBtn.disabled = currentIdx === 0;
  els.nextBtn.textContent = currentIdx === exam.questions.length - 1 ? "Submit Examination" : "Next Question";
}

function scheduleAutoSave() {
  els.saveStatusBadge.textContent = "Saving...";
  els.saveStatusBadge.className = "badge badge-warning";
  clearTimeout(autoSaveTimeout);
  autoSaveTimeout = setTimeout(async () => {
    try {
      const res = await apiFetch(`/api/student/attempts/${attemptId}/answers`, {
        method: "POST",
        body: JSON.stringify({ answers })
      });
      if (res.ok) {
        els.saveStatusBadge.textContent = `Saved ${new Date().toLocaleTimeString()}`;
        els.saveStatusBadge.className = "badge badge-success";
      } else {
        const d = await res.json().catch(() => ({}));
        if (res.status === 409) {
          await finalizeScreen("AutoSubmitted", d.error || "Time expired.");
        }
      }
    } catch {
      els.saveStatusBadge.textContent = "Saved locally (offline)";
      els.saveStatusBadge.className = "badge badge-danger";
    }
  }, 400);
}

els.prevBtn.addEventListener("click", () => {
  if (currentIdx > 0) {
    currentIdx -= 1;
    renderQuestion();
  }
});

els.nextBtn.addEventListener("click", () => {
  if (currentIdx < exam.questions.length - 1) {
    currentIdx += 1;
    renderQuestion();
  } else if (confirm("Submit your examination now? You cannot re-attempt after submission.")) {
    submitExam(false);
  }
});

els.fullscreenBtn.addEventListener("click", () => {
  document.documentElement.requestFullscreen?.().catch(() => {});
});

els.submitExamBtn.addEventListener("click", () => {
  if (confirm("Are you sure you want to submit your examination now?")) {
    submitExam(false);
  }
});

els.ackWarningBtn.addEventListener("click", () => {
  els.warningOverlay.classList.add("hidden");
  document.documentElement.requestFullscreen?.().catch(() => {});
});

els.dismissBrowserWarnBtn.addEventListener("click", () => {
  els.browserWarningBanner.classList.add("hidden");
});

async function submitExam(isAuto = false, customMessage = null) {
  if (isFinished) return;
  const res = await apiFetch(`/api/student/attempts/${attemptId}/submit`, {
    method: "POST",
    body: JSON.stringify({ answers })
  });
  const data = await res.json();
  await finalizeScreen(
    data.status || (isAuto ? "AutoSubmitted" : "Submitted"),
    customMessage || (isAuto ? "Time expired — your answers were automatically finalized by the server." : "Your answers have been evaluated and recorded."),
    data
  );
}

async function finalizeScreen(status, message, summaryData = null) {
  if (isFinished) return;
  isFinished = true;
  clearInterval(timerInterval);
  clearInterval(heartbeatInterval);
  monitor?.stop();
  sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
  localStorage.removeItem(`examsphere_answers_${attemptId}`);

  els.freezeOverlay.classList.add("hidden");
  els.warningOverlay.classList.add("hidden");
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }

  els.examSection.classList.add("hidden");
  els.examHeaderStats.classList.add("hidden");
  els.portalNavRight.classList.remove("hidden");
  els.doneSection.classList.remove("hidden");

  els.doneStatusBadge.textContent = status;
  els.doneStatusBadge.className = `badge ${status === "Submitted" ? "badge-success" : "badge-warning"}`;
  els.doneHeading.textContent =
    status === "ForceSubmitted"
      ? "Exam Terminated by Proctor"
      : status === "AutoSubmitted"
      ? "Exam Auto-Submitted on Deadline"
      : "Examination Submitted";
  els.doneMessage.textContent = message;

  if (summaryData?.resultsPublished) {
    els.doneScoreVal.textContent = `${summaryData.marksObtained} / ${summaryData.totalMarks} (${summaryData.percentage}% — ${summaryData.passed ? "PASS" : "FAIL"})`;
  } else {
    els.doneScoreVal.textContent = "Will appear once Examiner publishes results";
  }
  els.doneTrustScore.textContent = summaryData?.trustScore != null ? `${summaryData.trustScore} / 100` : "--";
}

els.backToDashboardBtn.addEventListener("click", async () => {
  els.doneSection.classList.add("hidden");
  els.dashboardSection.classList.remove("hidden");
  await monitor.initMedia();
  await loadDashboard();
});

els.refreshAssignedBtn.addEventListener("click", loadDashboard);

function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // ignore
  }
}

init();
