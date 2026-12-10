/**
 * Real-time Webcam & MediaPipe Hands Gesture Controller.
 *
 * Gestures supported:
 *  - Move LEFT  : Hand positioned in left zone of mirrored frame
 *  - Move RIGHT : Hand positioned in right zone of mirrored frame
 *  - JUMP       : Raise open palm upward (top zone or brisk upward lift)
 *  - SLIDE      : Closed fist gesture
 *  - PAUSE      : Steady open palm held for 2 seconds
 */
export class GestureController {
  constructor(elements, callbacks = {}) {
    this.videoEl = elements.videoEl;
    this.canvasEl = elements.canvasEl;
    this.ctx = this.canvasEl.getContext('2d');
    this.callbacks = callbacks;

    this.stream = null;
    this.hands = null;
    this.isRunning = false;
    this.isProcessingFrame = false;
    this.rafId = null;
    this.lastInferenceTime = 0;
    this.minInferenceIntervalMs = 33; // ~30 FPS inference to keep 3D rendering at 60 FPS

    // Smoothed hand tracking state
    this.handDetected = false;
    this.smoothX = 0.5;
    this.smoothY = 0.5;
    this.prevSmoothY = 0.5;
    this.hasPrevPos = false;
    this.currentLane = 0; // -1 (left), 0 (center), +1 (right)
    this.activeGestureLabel = 'IDLE';

    // Gesture smoothing & cooldown timers
    this.fistFrames = 0;
    this.openPalmFrames = 0;
    this.lastLaneTime = 0;
    this.lastJumpTime = 0;
    this.lastSlideTime = 0;
    this.lastPauseTime = 0;

    // 2-second open-palm hold tracking
    this.pauseHoldStart = 0;
    this.pauseHoldDurationMs = 2000;
  }

  /**
   * Requests webcam permission via WebRTC getUserMedia and initializes MediaPipe Hands.
   */
  async startCamera() {
    if (this.isRunning && this.stream) {
      return { ok: true };
    }

    if (!window.isSecureContext) {
      const msg =
        'Webcam access requires HTTPS (or http://localhost). Open this game using its https:// URL.';
      this.callbacks.onCameraError?.('HTTPS Required for Camera', msg);
      return { ok: false, error: msg };
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg =
        'Your browser does not support WebRTC camera access (getUserMedia). Try Chrome, Edge, or Firefox over https:// or http://localhost.';
      this.callbacks.onCameraError?.('Unsupported Browser', msg);
      return { ok: false, error: msg };
    }

    if (typeof window.Hands !== 'function') {
      const msg =
        'MediaPipe Hands library failed to load. Check your internet connection and reload the page.';
      this.callbacks.onCameraError?.('Tracking Library Unavailable', msg);
      return { ok: false, error: msg };
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
        audio: false,
      });

      this.videoEl.srcObject = this.stream;
      await this.videoEl.play();

      await this._initMediaPipe();

      this.isRunning = true;
      this.callbacks.onCameraReady?.();
      this._scheduleNextFrame();
      return { ok: true };
    } catch (err) {
      const { title, message } = this._formatCameraError(err);
      this.callbacks.onCameraError?.(title, message);
      return { ok: false, error: message };
    }
  }

  stopCamera() {
    this.isRunning = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.videoEl.srcObject = null;
    this.handDetected = false;
    this.pauseHoldStart = 0;
    this.callbacks.onPauseHoldProgress?.(0);
  }

  async _initMediaPipe() {
    if (this.hands) return;

    this.hands = new window.Hands({
      locateFile: (file) =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
    });

    this.hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.65,
      minTrackingConfidence: 0.6,
    });

    this.hands.onResults((results) => this._onResults(results));
  }

  _scheduleNextFrame() {
    if (!this.isRunning) return;

    this.rafId = requestAnimationFrame(async (now) => {
      if (!this.isRunning) return;

      if (
        !this.isProcessingFrame &&
        this.videoEl.readyState >= 2 &&
        now - this.lastInferenceTime >= this.minInferenceIntervalMs
      ) {
        this.isProcessingFrame = true;
        this.lastInferenceTime = now;
        try {
          await this.hands.send({ image: this.videoEl });
        } catch {
          // Ignore transient frame errors during camera teardown
        } finally {
          this.isProcessingFrame = false;
        }
      }

      this._scheduleNextFrame();
    });
  }

  _onResults(results) {
    const width = this.canvasEl.width;
    const height = this.canvasEl.height;
    const ctx = this.ctx;

    ctx.save();
    ctx.clearRect(0, 0, width, height);

    // Draw mirrored camera feed so left/right matches player intuition
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    if (results.image) {
      ctx.drawImage(results.image, 0, 0, width, height);
    }

    const landmarks = results.multiHandLandmarks?.[0];
    if (landmarks) {
      if (typeof window.drawConnectors === 'function' && window.HAND_CONNECTIONS) {
        window.drawConnectors(ctx, landmarks, window.HAND_CONNECTIONS, {
          color: '#22d3ee',
          lineWidth: 2.5,
        });
      }
      if (typeof window.drawLandmarks === 'function') {
        window.drawLandmarks(ctx, landmarks, {
          color: '#d946ef',
          lineWidth: 1,
          radius: 3.2,
        });
      }
    }
    ctx.restore();

    // Draw subtle HUD zone guides (non-mirrored overlay)
    this._drawZoneGuides(ctx, width, height);

    if (!landmarks) {
      this._handleNoHand();
      return;
    }

    this._processLandmarks(landmarks, width, height);
  }

  _drawZoneGuides(ctx, width, height) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    // Left / Center / Right lane thresholds (0.37 and 0.63)
    const leftX = width * 0.37;
    const rightX = width * 0.63;
    const jumpY = height * 0.36;

    ctx.beginPath();
    ctx.moveTo(leftX, 0);
    ctx.lineTo(leftX, height);
    ctx.moveTo(rightX, 0);
    ctx.lineTo(rightX, height);
    ctx.stroke();

    // Top Jump threshold line
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, jumpY);
    ctx.lineTo(width, jumpY);
    ctx.stroke();

    ctx.fillStyle = 'rgba(52, 211, 153, 0.65)';
    ctx.font = '600 9px Orbitron, sans-serif';
    ctx.fillText('JUMP ZONE', 8, jumpY - 5);
    ctx.restore();
  }

  _handleNoHand() {
    if (this.handDetected) {
      this.handDetected = false;
      this.hasPrevPos = false;
      this.fistFrames = 0;
      this.openPalmFrames = 0;
      this.pauseHoldStart = 0;
      this.callbacks.onPauseHoldProgress?.(0);
      this.callbacks.onHandStatusChange?.(false);
      this.callbacks.onGestureDetected?.('NONE', 'idle');
    }
  }

  _processLandmarks(landmarks, width, height) {
    const now = performance.now();

    if (!this.handDetected) {
      this.handDetected = true;
      this.callbacks.onHandStatusChange?.(true);
    }

    // Palm center computed from wrist + 4 finger MCP joints for stability
    const palmIndices = [0, 5, 9, 13, 17];
    let sumX = 0;
    let sumY = 0;
    for (const idx of palmIndices) {
      sumX += landmarks[idx].x;
      sumY += landmarks[idx].y;
    }
    const rawPalmX = sumX / palmIndices.length;
    const rawPalmY = sumY / palmIndices.length;

    // Mirror X coordinate so moving hand left -> mirroredX decreases toward 0
    const mirroredX = 1 - rawPalmX;

    // Exponential Moving Average smoothing to eliminate landmark jitter
    const alpha = 0.45;
    if (!this.hasPrevPos) {
      this.smoothX = mirroredX;
      this.smoothY = rawPalmY;
      this.prevSmoothY = rawPalmY;
      this.hasPrevPos = true;
    } else {
      this.prevSmoothY = this.smoothY;
      this.smoothX = alpha * mirroredX + (1 - alpha) * this.smoothX;
      this.smoothY = alpha * rawPalmY + (1 - alpha) * this.smoothY;
    }

    const velocityY = this.smoothY - this.prevSmoothY;

    // Draw smoothed palm crosshair on preview canvas
    const px = this.smoothX * width;
    const py = this.smoothY * height;
    this.ctx.save();
    this.ctx.strokeStyle = '#ffffff';
    this.ctx.lineWidth = 2;
    this.ctx.beginPath();
    this.ctx.arc(px, py, 7, 0, Math.PI * 2);
    this.ctx.stroke();
    this.ctx.restore();

    // 1. Lane steering with hysteresis
    let nextLane = this.currentLane;
    if (this.currentLane === -1) {
      if (this.smoothX > 0.63) nextLane = 1;
      else if (this.smoothX > 0.42) nextLane = 0;
    } else if (this.currentLane === 1) {
      if (this.smoothX < 0.37) nextLane = -1;
      else if (this.smoothX < 0.58) nextLane = 0;
    } else {
      if (this.smoothX < 0.37) nextLane = -1;
      else if (this.smoothX > 0.63) nextLane = 1;
    }

    if (nextLane !== this.currentLane && now - this.lastLaneTime > 150) {
      this.currentLane = nextLane;
      this.lastLaneTime = now;
      this.callbacks.onLaneGesture?.(nextLane);
    }

    // 2. Finger posture classification (Open Palm vs Closed Fist)
    const posture = this._classifyHandPosture(landmarks);

    if (posture === 'FIST') {
      this.fistFrames++;
      this.openPalmFrames = 0;
    } else if (posture === 'OPEN_PALM') {
      this.openPalmFrames++;
      this.fistFrames = 0;
    } else {
      this.fistFrames = 0;
      this.openPalmFrames = 0;
    }

    let badgeText =
      this.currentLane === -1
        ? 'LEFT'
        : this.currentLane === 1
          ? 'RIGHT'
          : 'CENTER';
    let badgeTone =
      this.currentLane === -1
        ? 'left'
        : this.currentLane === 1
          ? 'right'
          : 'center';

    // 3. SLIDE: Closed fist held for >= 2 consecutive frames
    if (this.fistFrames >= 2) {
      this.pauseHoldStart = 0;
      this.callbacks.onPauseHoldProgress?.(0);
      badgeText = 'SLIDE (FIST)';
      badgeTone = 'slide';

      if (now - this.lastSlideTime > 750) {
        this.lastSlideTime = now;
        this.callbacks.onSlideGesture?.();
      }
    }
    // 4. Open palm gestures: JUMP (raised upward) vs PAUSE (held steady for 2 seconds)
    else if (this.openPalmFrames >= 2) {
      const raisedUpward = this.smoothY < 0.36 || velocityY < -0.028;

      if (raisedUpward) {
        // Cancel pause timer while jumping
        this.pauseHoldStart = 0;
        this.callbacks.onPauseHoldProgress?.(0);
        badgeText = 'JUMP (PALM UP)';
        badgeTone = 'jump';

        if (now - this.lastJumpTime > 650) {
          this.lastJumpTime = now;
          this.callbacks.onJumpGesture?.();
        }
      } else {
        // Steady open palm in middle/lower zone -> 2-second PAUSE hold
        if (now - this.lastPauseTime > 2500) {
          if (this.pauseHoldStart === 0) {
            this.pauseHoldStart = now;
          }
          const heldMs = now - this.pauseHoldStart;

          // Only show hold bar after 300ms so brief hand motions don't flash it
          if (heldMs > 300) {
            const progress = Math.min(
              1,
              (heldMs - 300) / (this.pauseHoldDurationMs - 300)
            );
            this.callbacks.onPauseHoldProgress?.(progress);
            badgeText = 'HOLD PALM...';
            badgeTone = 'pause';
          }

          if (heldMs >= this.pauseHoldDurationMs) {
            this.pauseHoldStart = 0;
            this.lastPauseTime = now;
            this.callbacks.onPauseHoldProgress?.(0);
            badgeText = 'PAUSE!';
            badgeTone = 'pause';
            this.callbacks.onPauseGesture?.();
          }
        }
      }
    } else {
      this.pauseHoldStart = 0;
      this.callbacks.onPauseHoldProgress?.(0);
    }

    this.callbacks.onGestureDetected?.(badgeText, badgeTone);
  }

  /**
   * Classifies hand posture using scale-invariant ratios from wrist (0) to PIP & TIP landmarks.
   */
  _classifyHandPosture(lm) {
    const wrist = lm[0];
    const fingerPairs = [
      [8, 6],   // Index tip / PIP
      [12, 10], // Middle tip / PIP
      [16, 14], // Ring tip / PIP
      [20, 18], // Pinky tip / PIP
    ];

    let extended = 0;
    let curled = 0;

    for (const [tipIdx, pipIdx] of fingerPairs) {
      const tipDist = this._dist2D(wrist, lm[tipIdx]);
      const pipDist = this._dist2D(wrist, lm[pipIdx]);

      if (tipDist > pipDist * 1.14) {
        extended++;
      } else if (tipDist < pipDist * 1.04) {
        curled++;
      }
    }

    if (extended >= 4) return 'OPEN_PALM';
    if (curled >= 4) return 'FIST';
    return 'NEUTRAL';
  }

  _dist2D(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.hypot(dx, dy);
  }

  _formatCameraError(err) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return {
        title: 'Camera Permission Denied',
        message:
          'Please allow webcam access in your browser address bar, then click Retry Camera. You can still test with keyboard controls.',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        title: 'No Webcam Found',
        message:
          'No camera device was detected. Connect a webcam and click Retry Camera, or use keyboard controls.',
      };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return {
        title: 'Camera In Use',
        message:
          'Another application may be using your webcam. Close it and click Retry Camera.',
      };
    }
    return {
      title: 'Camera Error',
      message: err?.message || 'Unable to access webcam. Check browser permissions.',
    };
  }
}
