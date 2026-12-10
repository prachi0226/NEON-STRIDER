import { EndlessRunnerGame } from './game.js';
import { GestureController } from './gestures.js';
import { SoundEngine } from './audio.js';

/**
 * Main application coordinator linking UI overlays, HUD,
 * 3D Three.js runner engine, MediaPipe gesture controller, and Web Audio SFX.
 */
class AppController {
  constructor() {
    this._cacheElements();
    this.sound = new SoundEngine();
    this.previousOverlayBeforeGuide = 'start';
    this.toastTimer = null;
    this.cameraReady = false;

    this.game = new EndlessRunnerGame(this.el.gameCanvas, {
      onScoreChange: (stats) => this._updateHudStats(stats),
      onCollect: () => this.sound.playCollect(),
      onJump: () => this.sound.playJump(),
      onSlide: () => this.sound.playSlide(),
      onLaneChange: () => this.sound.playLaneSwitch(),
      onMilestone: (pts) => {
        this.sound.playMilestone();
        this._showToast(`SPEED UP! ${pts} PTS`);
      },
      onGameOver: (summary) => this._handleGameOver(summary),
    });

    this.gestures = new GestureController(
      {
        videoEl: this.el.webcamVideo,
        canvasEl: this.el.landmarkCanvas,
      },
      {
        onCameraReady: () => this._onCameraReady(),
        onCameraError: (title, msg) => this._onCameraError(title, msg),
        onHandStatusChange: (detected) => this._onHandStatusChange(detected),
        onGestureDetected: (label, tone) => this._updateGestureBadge(label, tone),
        onPauseHoldProgress: (progress) => this._updatePauseHoldBar(progress),
        onLaneGesture: (lane) => this.game.setLane(lane),
        onJumpGesture: () => this.game.jump(),
        onSlideGesture: () => this.game.slide(),
        onPauseGesture: () => this._handlePauseGesture(),
      }
    );

    this._bindEvents();
    this._syncMuteUI();
    this._syncInitialHighScore();
  }

  _cacheElements() {
    const byId = (id) => document.getElementById(id);
    this.el = {
      gameCanvas: byId('game-canvas'),
      hud: byId('hud'),
      hudScore: byId('hud-score'),
      hudHighscore: byId('hud-highscore'),
      hudOrbs: byId('hud-orbs'),
      hudSpeed: byId('hud-speed'),
      startHighscore: byId('start-highscore'),

      // Screens
      startScreen: byId('start-screen'),
      instructionsScreen: byId('instructions-screen'),
      pauseScreen: byId('pause-screen'),
      gameoverScreen: byId('gameover-screen'),

      // Webcam panel
      webcamVideo: byId('webcam-video'),
      landmarkCanvas: byId('landmark-canvas'),
      camStatusDot: byId('cam-status-dot'),
      gestureBadge: byId('gesture-badge'),
      noHandOverlay: byId('no-hand-overlay'),
      pauseHoldOverlay: byId('pause-hold-overlay'),
      pauseHoldBar: byId('pause-hold-bar'),
      camOfflineOverlay: byId('cam-offline-overlay'),

      // Camera permission / error UI
      cameraSetupCard: byId('camera-setup-card'),
      camSetupTitle: byId('cam-setup-title'),
      camSetupDesc: byId('cam-setup-desc'),
      cameraErrorBanner: byId('camera-error-banner'),
      cameraErrorTitle: byId('camera-error-title'),
      cameraErrorMsg: byId('camera-error-msg'),

      // Pause & Game over summary
      pauseScore: byId('pause-score'),
      pauseOrbs: byId('pause-orbs'),
      pauseReasonText: byId('pause-reason-text'),
      gameoverScore: byId('gameover-score'),
      gameoverHighscore: byId('gameover-highscore'),
      gameoverOrbs: byId('gameover-orbs'),
      newRecordBadge: byId('new-record-badge'),

      // Buttons
      btnRequestCamera: byId('btn-request-camera'),
      btnRetryCamera: byId('btn-retry-camera'),
      btnEnableCamMini: byId('btn-enable-cam-mini'),
      btnStartGame: byId('btn-start-game'),
      btnInstructions: byId('btn-instructions'),
      btnStartMute: byId('btn-start-mute'),
      btnCloseInstructions: byId('btn-close-instructions'),
      btnGuideBack: byId('btn-guide-back'),
      btnHudInstructions: byId('btn-hud-instructions'),
      btnMute: byId('btn-mute'),
      muteIcon: byId('mute-icon'),
      muteLabel: byId('mute-label'),
      btnPause: byId('btn-pause'),
      btnResume: byId('btn-resume'),
      btnPauseRestart: byId('btn-pause-restart'),
      btnPauseInstructions: byId('btn-pause-instructions'),
      btnPauseMenu: byId('btn-pause-menu'),
      btnRestart: byId('btn-restart'),
      btnGameoverMenu: byId('btn-gameover-menu'),
      toast: byId('toast'),
    };
  }

  _bindEvents() {
    this.el.btnRequestCamera.addEventListener('click', () => this.requestWebcam());
    this.el.btnRetryCamera.addEventListener('click', () => this.requestWebcam());
    this.el.btnEnableCamMini.addEventListener('click', () => this.requestWebcam());

    this.el.btnStartGame.addEventListener('click', () => this.startGame());
    this.el.btnInstructions.addEventListener('click', () => this.openInstructions('start'));
    this.el.btnHudInstructions.addEventListener('click', () => {
      if (this.game.status === 'playing') {
        this.pauseGame('Paused while viewing Gesture Guide.');
      }
      this.openInstructions('pause');
    });
    this.el.btnPauseInstructions.addEventListener('click', () =>
      this.openInstructions('pause')
    );

    this.el.btnCloseInstructions.addEventListener('click', () => this.closeInstructions());
    this.el.btnGuideBack.addEventListener('click', () => this.closeInstructions());

    this.el.btnMute.addEventListener('click', () => this._toggleMute());
    this.el.btnStartMute.addEventListener('click', () => this._toggleMute());

    this.el.btnPause.addEventListener('click', () => {
      if (this.game.status === 'playing') {
        this.pauseGame('Game paused.');
      } else if (this.game.status === 'paused') {
        this.resumeGame();
      }
    });

    this.el.btnResume.addEventListener('click', () => this.resumeGame());
    this.el.btnPauseRestart.addEventListener('click', () => this.startGame());
    this.el.btnRestart.addEventListener('click', () => this.startGame());

    this.el.btnPauseMenu.addEventListener('click', () => this.returnToMenu());
    this.el.btnGameoverMenu.addEventListener('click', () => this.returnToMenu());

    // Keyboard fallback controls for accessibility & testing
    window.addEventListener('keydown', (e) => {
      if (this.game.status === 'playing') {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
          this.game.moveLeft();
        } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
          this.game.moveRight();
        } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') {
          e.preventDefault();
          this.game.jump();
        } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
          e.preventDefault();
          this.game.slide();
        } else if (e.code === 'KeyP' || e.code === 'Escape') {
          this.pauseGame('Game paused.');
        }
      } else if (this.game.status === 'paused') {
        if (e.code === 'KeyP' || e.code === 'Escape') {
          this.resumeGame();
        }
      }
    });
  }

  _syncInitialHighScore() {
    const state = this.game.getState();
    this.el.startHighscore.textContent = String(state.highScore);
    this.el.hudHighscore.textContent = String(state.highScore);
  }

  async requestWebcam() {
    this.el.btnRequestCamera.disabled = true;
    this.el.btnRequestCamera.textContent = 'Requesting...';
    const result = await this.gestures.startCamera();
    if (!result.ok) {
      this.el.btnRequestCamera.disabled = false;
      this.el.btnRequestCamera.textContent = 'Enable Webcam';
    }
    return result;
  }

  _onCameraReady() {
    this.cameraReady = true;
    this.el.cameraErrorBanner.classList.add('hidden');
    this.el.camOfflineOverlay.classList.add('hidden');
    this.el.camStatusDot.classList.remove('error');
    this.el.camStatusDot.classList.add('active');

    this.el.cameraSetupCard.classList.add('ready');
    this.el.camSetupTitle.textContent = 'Webcam & Hand Tracking Active';
    this.el.camSetupDesc.textContent =
      'Move your hand in front of the camera to verify tracking in the preview box.';
    this.el.btnRequestCamera.textContent = 'Camera Ready';
    this.el.btnRequestCamera.disabled = true;

    this.el.noHandOverlay.classList.remove('hidden');
  }

  _onCameraError(title, message) {
    this.cameraReady = false;
    this.el.camStatusDot.classList.remove('active');
    this.el.camStatusDot.classList.add('error');
    this.el.camOfflineOverlay.classList.remove('hidden');
    this.el.noHandOverlay.classList.add('hidden');

    this.el.cameraErrorTitle.textContent = title;
    this.el.cameraErrorMsg.textContent = message;
    this.el.cameraErrorBanner.classList.remove('hidden');
  }

  _onHandStatusChange(detected) {
    if (!this.cameraReady) return;
    if (detected) {
      this.el.noHandOverlay.classList.add('hidden');
    } else {
      this.el.noHandOverlay.classList.remove('hidden');
    }
  }

  _updateGestureBadge(label, tone) {
    this.el.gestureBadge.textContent = label;
    this.el.gestureBadge.className = `gesture-badge ${tone || 'idle'}`;
  }

  _updatePauseHoldBar(progress) {
    if (progress <= 0) {
      this.el.pauseHoldOverlay.classList.add('hidden');
      this.el.pauseHoldBar.style.width = '0%';
    } else {
      this.el.pauseHoldOverlay.classList.remove('hidden');
      this.el.pauseHoldBar.style.width = `${Math.round(progress * 100)}%`;
    }
  }

  async startGame() {
    // Request webcam automatically if user clicks Start Run directly
    if (!this.cameraReady) {
      await this.requestWebcam();
    }

    this._setActiveScreen(null);
    this.el.hud.classList.remove('hidden');
    this.game.startNewRun();
    this.sound.startMusic();
  }

  pauseGame(reason = 'Game paused.') {
    if (this.game.status !== 'playing') return;
    this.game.pause();
    this.sound.playPause();
    const state = this.game.getState();
    this.el.pauseScore.textContent = String(state.score);
    this.el.pauseOrbs.textContent = String(state.orbs);
    this.el.pauseReasonText.textContent = reason;
    this._setActiveScreen('pause');
  }

  resumeGame() {
    if (this.game.status !== 'paused') return;
    this._setActiveScreen(null);
    this.game.resume();
    this.sound.playPause();
  }

  _handlePauseGesture() {
    if (this.game.status === 'playing') {
      this.pauseGame('Paused via 2-second open palm gesture.');
    }
  }

  _handleGameOver(summary) {
    this.sound.stopMusic();
    this.sound.playGameOver();

    this.el.gameoverScore.textContent = String(summary.score);
    this.el.gameoverHighscore.textContent = String(summary.highScore);
    this.el.gameoverOrbs.textContent = String(summary.orbs);
    this.el.startHighscore.textContent = String(summary.highScore);

    if (summary.isNewRecord) {
      this.el.newRecordBadge.classList.remove('hidden');
    } else {
      this.el.newRecordBadge.classList.add('hidden');
    }

    this._setActiveScreen('gameover');
  }

  returnToMenu() {
    this.sound.stopMusic();
    this.game.resetToMenu();
    this.el.hud.classList.add('hidden');
    this._syncInitialHighScore();
    this._setActiveScreen('start');
  }

  openInstructions(fromScreen) {
    this.previousOverlayBeforeGuide = fromScreen;
    this._setActiveScreen('instructions');
  }

  closeInstructions() {
    if (this.previousOverlayBeforeGuide === 'pause' && this.game.status === 'paused') {
      this._setActiveScreen('pause');
    } else {
      this._setActiveScreen('start');
    }
  }

  _setActiveScreen(name) {
    this.el.startScreen.classList.toggle('active', name === 'start');
    this.el.instructionsScreen.classList.toggle('active', name === 'instructions');
    this.el.pauseScreen.classList.toggle('active', name === 'pause');
    this.el.gameoverScreen.classList.toggle('active', name === 'gameover');
  }

  _updateHudStats({ score, highScore, orbs, speedMultiplier }) {
    this.el.hudScore.textContent = String(score);
    this.el.hudHighscore.textContent = String(highScore);
    this.el.hudOrbs.textContent = String(orbs);
    this.el.hudSpeed.textContent = `${speedMultiplier}x`;
  }

  _toggleMute() {
    const muted = this.sound.toggleMute();
    this._syncMuteUI();
    this._showToast(muted ? 'SOUND MUTED' : 'SOUND ENABLED');
  }

  _syncMuteUI() {
    const muted = this.sound.isMuted();
    this.el.muteIcon.textContent = muted ? '🔇' : '🔊';
    this.el.muteLabel.textContent = muted ? 'Muted' : 'Sound On';
    this.el.btnStartMute.textContent = muted ? '🔇 Sound: Off' : '🔊 Sound: On';
  }

  _showToast(message) {
    this.el.toast.textContent = message;
    this.el.toast.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.el.toast.classList.add('hidden');
    }, 2000);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new AppController();
});
