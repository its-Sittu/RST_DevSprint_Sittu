/**
 * Multi-Signal Client-Side Proctoring Engine
 * Combines:
 *  - Vision: MediaPipe FaceDetector (0 faces, 2+ faces, gaze away) with canvas brightness fallback
 *  - Audio: Web Audio API RMS spike detection
 *  - Browser Lock: Tab switch, Window blur, Fullscreen exit, Copy/Paste/ContextMenu, DevTools shortcuts
 *  - Behavioral: Typing burst anomaly
 */
export class ProctorMonitor {
  constructor({ videoEl, onAlert, onSensorStatus, onMicLevel, onFullscreenExit }) {
    this.videoEl = videoEl;
    this.onAlert = onAlert;
    this.onSensorStatus = onSensorStatus || (() => {});
    this.onMicLevel = onMicLevel || (() => {});
    this.onFullscreenExit = onFullscreenExit || null;

    this.active = false;
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.faceDetector = null;
    this.visionMode = "initializing";
    this.cooldowns = new Map();

    this.canvas = document.createElement("canvas");
    this.canvas.width = 320;
    this.canvas.height = 240;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });

    this.noFaceStreak = 0;
    this.multiFaceStreak = 0;
    this.gazeAwayStreak = 0;
    this.moveStreak = 0;
    this.prevNose = null;
    this.audioSpikeStreak = 0;
    this.lastBlurAt = 0;
    this.lastInputState = new Map();

    this.timers = [];
    this.boundHandlers = [];
  }

  async initMedia() {
    let cameraOk = false;
    let micOk = false;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: "user" },
        audio: true
      });
      this.videoEl.srcObject = this.stream;
      await this.videoEl.play().catch(() => {});
      cameraOk = this.stream.getVideoTracks().length > 0;
      micOk = this.stream.getAudioTracks().length > 0;
    } catch {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { width: 640, height: 480, facingMode: "user" },
          audio: false
        });
        this.videoEl.srcObject = this.stream;
        await this.videoEl.play().catch(() => {});
        cameraOk = true;
      } catch {
        cameraOk = false;
      }
    }

    if (micOk && this.stream) {
      this.setupAudioAnalyser(this.stream);
    }

    if (cameraOk) {
      await this.setupFaceDetector();
    } else {
      this.visionMode = "unavailable";
    }

    this.onSensorStatus({
      camera: cameraOk ? this.visionMode : "unavailable",
      mic: micOk ? "active" : "unavailable"
    });

    return { cameraOk, micOk };
  }

  setupAudioAnalyser(stream) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx();
      const source = this.audioCtx.createMediaStreamSource(stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      source.connect(this.analyser);
      this.audioBuffer = new Uint8Array(this.analyser.frequencyBinCount);
    } catch {
      this.analyser = null;
    }
  }

  async setupFaceDetector() {
    try {
      const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm");
      const fileset = await vision.FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
      );
      this.faceDetector = await vision.FaceDetector.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath:
            "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
        },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.55
      });
      this.visionMode = "mediapipe";
    } catch {
      // Fallback if CDN/WASM is unavailable in restricted networks
      this.faceDetector = null;
      this.visionMode = "brightness-fallback";
    }
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.bindBrowserGuards();

    this.timers.push(setInterval(() => this.runVisionCheck(), 600));
    this.timers.push(setInterval(() => this.runAudioCheck(), 250));
  }

  stop() {
    this.active = false;
    this.timers.forEach((id) => clearInterval(id));
    this.timers = [];
    this.boundHandlers.forEach(([target, evt, fn, opts]) => target.removeEventListener(evt, fn, opts));
    this.boundHandlers = [];
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }

  captureSnapshot() {
    if (!this.videoEl || this.videoEl.readyState < 2) return null;
    try {
      this.ctx.drawImage(this.videoEl, 0, 0, this.canvas.width, this.canvas.height);
      return this.canvas.toDataURL("image/jpeg", 0.55);
    } catch {
      return null;
    }
  }

  emitWithCooldown(eventType, description, cooldownMs = 10000, includeSnapshot = true) {
    if (!this.active) return;
    const now = Date.now();
    const last = this.cooldowns.get(eventType) || 0;
    if (now - last < cooldownMs) return;
    this.cooldowns.set(eventType, now);

    const snapshot = includeSnapshot ? this.captureSnapshot() : null;
    this.onAlert({ eventType, description, snapshotBase64: snapshot });
  }

  runVisionCheck() {
    if (!this.active || !this.videoEl || this.videoEl.readyState < 2) return;

    if (this.faceDetector) {
      try {
        const result = this.faceDetector.detectForVideo(this.videoEl, performance.now());
        const faces = result?.detections || [];

        if (faces.length === 0) {
          this.noFaceStreak += 1;
          this.multiFaceStreak = 0;
          this.gazeAwayStreak = 0;
          if (this.noFaceStreak >= 3) {
            this.noFaceStreak = 0;
            this.emitWithCooldown("NoFace", "No face visible in webcam frame for >3s.", 12000, true);
          }
          this.onSensorStatus({ faceCount: 0, gaze: "missing" });
          return;
        }

        this.noFaceStreak = 0;

        if (faces.length > 1) {
          this.multiFaceStreak += 1;
          if (this.multiFaceStreak >= 2) {
            this.multiFaceStreak = 0;
            this.emitWithCooldown(
              "MultipleFaces",
              `${faces.length} faces detected in camera frame.`,
              12000,
              true
            );
          }
          this.onSensorStatus({ faceCount: faces.length, gaze: "multiple" });
          return;
        }

        this.multiFaceStreak = 0;
        const det = faces[0];
        const kps = det.keypoints || [];
        // BlazeFace keypoints: 0=rightEye, 1=leftEye, 2=noseTip
        let lookingAway = false;
        if (kps.length >= 3) {
          const rightEyeX = kps[0].x;
          const leftEyeX = kps[1].x;
          const nose = kps[2];
          const eyeSpan = Math.max(Math.abs(leftEyeX - rightEyeX), 0.01);
          const midX = (leftEyeX + rightEyeX) / 2;
          const yawRatio = Math.abs(nose.x - midX) / eyeSpan;
          if (yawRatio > 0.30) {
            lookingAway = true;
          }

          if (this.prevNose) {
            const dist = Math.hypot(nose.x - this.prevNose.x, nose.y - this.prevNose.y);
            if (dist > 0.075) {
              this.moveStreak += 1;
              if (this.moveStreak >= 2) {
                this.moveStreak = 0;
                this.emitWithCooldown("FaceMovement", "Excessive face/head movement detected.", 8000, true);
              }
            } else {
              this.moveStreak = Math.max(0, this.moveStreak - 1);
            }
          }
          this.prevNose = { x: nose.x, y: nose.y };
        }

        if (lookingAway) {
          this.gazeAwayStreak += 1;
          if (this.gazeAwayStreak >= 2) {
            this.gazeAwayStreak = 0;
            this.emitWithCooldown("GazeAway", "Candidate head/gaze turned away from screen.", 10000, true);
          }
          this.onSensorStatus({ faceCount: 1, gaze: "away" });
        } else {
          this.gazeAwayStreak = 0;
          this.onSensorStatus({ faceCount: 1, gaze: "focused" });
        }
        return;
      } catch {
        // Fallback below
      }
    }

    // Fallback: detect covered/dark camera
    try {
      this.ctx.drawImage(this.videoEl, 0, 0, this.canvas.width, this.canvas.height);
      const frame = this.ctx.getImageData(0, 0, 80, 60).data;
      let sum = 0;
      for (let i = 0; i < frame.length; i += 4) {
        sum += (frame[i] + frame[i + 1] + frame[i + 2]) / 3;
      }
      const avg = sum / (frame.length / 4);
      if (avg < 12) {
        this.noFaceStreak += 1;
        if (this.noFaceStreak >= 3) {
          this.noFaceStreak = 0;
          this.emitWithCooldown("NoFace", "Webcam appears covered or dark.", 15000, true);
        }
      } else {
        this.noFaceStreak = 0;
      }
      this.onSensorStatus({ faceCount: avg < 12 ? 0 : 1, gaze: "fallback" });
    } catch {
      // ignore
    }
  }

  runAudioCheck() {
    if (!this.active || !this.analyser || !this.audioBuffer) return;
    this.analyser.getByteTimeDomainData(this.audioBuffer);

    let sumSquares = 0;
    for (let i = 0; i < this.audioBuffer.length; i++) {
      const normalized = (this.audioBuffer[i] - 128) / 128;
      sumSquares += normalized * normalized;
    }
    const rms = Math.sqrt(sumSquares / this.audioBuffer.length);
    const pct = Math.min(100, Math.round(rms * 350));
    this.onMicLevel(pct);

    if (rms > 0.095) {
      this.audioSpikeStreak += 1;
      if (this.audioSpikeStreak >= 5) {
        this.audioSpikeStreak = 0;
        this.emitWithCooldown("AudioSpike", "Sustained speech or background audio spike detected.", 14000, true);
      }
    } else {
      this.audioSpikeStreak = Math.max(0, this.audioSpikeStreak - 1);
    }
  }

  addGuard(target, evt, fn, opts) {
    target.addEventListener(evt, fn, opts);
    this.boundHandlers.push([target, evt, fn, opts]);
  }

  bindBrowserGuards() {
    this.addGuard(document, "visibilitychange", () => {
      if (document.hidden) {
        this.lastBlurAt = Date.now();
        this.emitWithCooldown("TabSwitch", "Candidate switched away from the exam tab.", 3000, true);
      }
    });

    this.addGuard(window, "blur", () => {
      if (Date.now() - this.lastBlurAt < 800) return;
      this.lastBlurAt = Date.now();
      this.emitWithCooldown("WindowBlur", "Exam window lost focus (Alt+Tab or external app clicked).", 4000, true);
    });

    this.addGuard(document, "fullscreenchange", () => {
      if (!document.fullscreenElement && this.active) {
        this.emitWithCooldown("FullscreenExit", "Candidate exited mandatory fullscreen — auto-submitting exam.", 1000, true);
        this.onFullscreenExit?.();
      }
    });

    ["copy", "cut", "paste"].forEach((evt) => {
      this.addGuard(document, evt, (e) => {
        e.preventDefault();
        this.emitWithCooldown("CopyPasteAttempt", `Blocked clipboard '${evt}' action inside exam.`, 4000, false);
      });
    });

    this.addGuard(document, "contextmenu", (e) => {
      e.preventDefault();
      this.emitWithCooldown("CopyPasteAttempt", "Blocked right-click context menu inside exam.", 5000, false);
    });

    this.addGuard(document, "keydown", (e) => {
      const key = (e.key || "").toUpperCase();
      const devTools =
        key === "F12" ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ["I", "J", "C"].includes(key)) ||
        ((e.ctrlKey || e.metaKey) && key === "U");

      if (devTools) {
        e.preventDefault();
        this.emitWithCooldown("DevToolsAttempt", `Blocked developer shortcut (${e.key}).`, 5000, true);
      }
    });
  }

  attachTypingMonitor(textareaEl, questionId) {
    if (!textareaEl || textareaEl.dataset.monitored === "1") return;
    textareaEl.dataset.monitored = "1";
    this.lastInputState.set(questionId, { len: textareaEl.value.length, time: Date.now() });

    textareaEl.addEventListener("input", () => {
      const prev = this.lastInputState.get(questionId) || { len: 0, time: Date.now() };
      const now = Date.now();
      const lenDiff = textareaEl.value.length - prev.len;
      const dt = now - prev.time;
      this.lastInputState.set(questionId, { len: textareaEl.value.length, time: now });

      if (lenDiff >= 35 && dt < 450) {
        this.emitWithCooldown(
          "TypingAnomaly",
          `Sudden text burst detected (+${lenDiff} chars in ${dt}ms) on Question #${questionId}.`,
          10000,
          true
        );
      }
    });
  }
}
