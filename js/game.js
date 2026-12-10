import * as THREE from 'three';

const LANE_SPACING = 2.7;
const TRACK_WIDTH = 9.2;
const GRAVITY = -40;
const JUMP_VELOCITY = 14.8;
const SLIDE_DURATION = 0.78;
const BASE_SPEED = 16.5;
const MAX_SPEED = 39;
const SPEED_ACCEL = 0.38; // units/sec gained per second

const HIGH_SCORE_KEY = 'neon_strider_high_score_v1';

/**
 * 3D Endless Runner built with Three.js.
 * Supports lane switching (-1, 0, +1), jumping, sliding, obstacles,
 * collectible energy orbs, progressive speed scaling, and particle effects.
 */
export class EndlessRunnerGame {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.status = 'menu'; // 'menu' | 'playing' | 'paused' | 'gameover'
    this.score = 0;
    this.distance = 0;
    this.orbs = 0;
    this.highScore = this._loadHighScore();
    this.speed = BASE_SPEED;
    this.nextMilestone = 500;

    // Player physics & state
    this.targetLane = 0;
    this.playerX = 0;
    this.playerY = 0;
    this.playerVY = 0;
    this.isGrounded = true;
    this.isSliding = false;
    this.slideTimer = 0;
    this.runPhase = 0;

    // Entity pools/lists
    this.trackSegments = [];
    this.obstacles = [];
    this.collectibles = [];
    this.particles = [];
    this.spawnTimer = 0;
    this.elapsedTime = 0;
    this.lastFrameTime = performance.now();

    this._initScene();
    this._initEnvironment();
    this._initPlayer();
    this._initTrack();
    this._bindResize();
    this._animate();
  }

  _loadHighScore() {
    try {
      const saved = localStorage.getItem(HIGH_SCORE_KEY);
      return saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
    } catch {
      return 0;
    }
  }

  _saveHighScore(value) {
    try {
      localStorage.setItem(HIGH_SCORE_KEY, String(Math.floor(value)));
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060711);
    this.scene.fog = new THREE.FogExp2(0x090b1e, 0.0155);

    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 180);
    this.camera.position.set(0, 4.6, 8.2);
    this.camera.lookAt(0, 1.4, -12);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = false;
  }

  _initEnvironment() {
    // Ambient & hemisphere lighting
    const hemiLight = new THREE.HemisphereLight(0x7c3aed, 0x090b1a, 0.95);
    this.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    dirLight.position.set(6, 18, 10);
    this.scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0xd946ef, 0.9);
    rimLight.position.set(-8, 8, -14);
    this.scene.add(rimLight);

    // Player dynamic glow light
    this.playerLight = new THREE.PointLight(0x22d3ee, 2.2, 11);
    this.playerLight.position.set(0, 2.0, 0.5);
    this.scene.add(this.playerLight);

    // Distant synthwave horizon sun halo
    const sunGroup = new THREE.Group();
    const sunGeo = new THREE.CircleGeometry(18, 48);
    const sunMat = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.22,
      fog: false,
    });
    const sunMesh = new THREE.Mesh(sunGeo, sunMat);
    sunMesh.position.set(0, 12, -135);
    sunGroup.add(sunMesh);

    const ringGeo = new THREE.RingGeometry(19.2, 20.4, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      fog: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.set(0, 12, -134.8);
    sunGroup.add(ringMesh);
    this.scene.add(sunGroup);

    // Starfield backdrop
    const starCount = 420;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 180;
      positions[i * 3 + 1] = Math.random() * 65 + 4;
      positions[i * 3 + 2] = -Math.random() * 160 - 10;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xc4b5fd,
      size: 0.38,
      transparent: true,
      opacity: 0.85,
      fog: false,
    });
    this.starfield = new THREE.Points(starGeo, starMat);
    this.scene.add(this.starfield);
  }

  _initPlayer() {
    this.playerGroup = new THREE.Group();

    const armorMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.35,
      metalness: 0.65,
    });
    const cyanGlowMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    const purpleGlowMat = new THREE.MeshStandardMaterial({
      color: 0xa855f7,
      emissive: 0xa855f7,
      emissiveIntensity: 1.35,
      roughness: 0.25,
    });

    // Body rig container (scales/rotates for jump & slide)
    this.playerRig = new THREE.Group();
    this.playerGroup.add(this.playerRig);

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.78, 0.38), armorMat);
    torso.position.y = 1.15;
    this.playerRig.add(torso);

    // Glowing chest core
    const chestCore = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.41), cyanGlowMat);
    chestCore.position.y = 1.22;
    this.playerRig.add(chestCore);

    // Head + neon visor
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), armorMat);
    head.position.y = 1.82;
    this.playerRig.add(head);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.46), cyanGlowMat);
    visor.position.set(0, 1.84, -0.02);
    this.playerRig.add(visor);

    // Left & Right Arms (pivoted at shoulder)
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-0.46, 1.46, 0);
    const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.2), armorMat);
    leftArm.position.y = -0.26;
    const leftBand = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.22), purpleGlowMat);
    leftBand.position.y = -0.45;
    this.leftArmPivot.add(leftArm, leftBand);
    this.playerRig.add(this.leftArmPivot);

    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(0.46, 1.46, 0);
    const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.2), armorMat);
    rightArm.position.y = -0.26;
    const rightBand = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.22), purpleGlowMat);
    rightBand.position.y = -0.45;
    this.rightArmPivot.add(rightArm, rightBand);
    this.playerRig.add(this.rightArmPivot);

    // Left & Right Legs (pivoted at hip)
    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(-0.18, 0.78, 0);
    const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.74, 0.24), armorMat);
    leftLeg.position.y = -0.37;
    const leftBoot = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.34), cyanGlowMat);
    leftBoot.position.set(0, -0.71, -0.04);
    this.leftLegPivot.add(leftLeg, leftBoot);
    this.playerRig.add(this.leftLegPivot);

    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(0.18, 0.78, 0);
    const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.74, 0.24), armorMat);
    rightLeg.position.y = -0.37;
    const rightBoot = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.34), cyanGlowMat);
    rightBoot.position.set(0, -0.71, -0.04);
    this.rightLegPivot.add(rightLeg, rightBoot);
    this.playerRig.add(this.rightLegPivot);

    // Ground shadow / neon hover ring
    const shadowGeo = new THREE.RingGeometry(0.32, 0.55, 24);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });
    this.playerShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.playerShadow.rotation.x = -Math.PI / 2;
    this.playerShadow.position.y = 0.03;
    this.playerGroup.add(this.playerShadow);

    this.scene.add(this.playerGroup);
  }

  _initTrack() {
    this.segmentLength = 20;
    const segmentCount = 8;

    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1026,
      roughness: 0.75,
      metalness: 0.25,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xa855f7,
      emissive: 0x9333ea,
      emissiveIntensity: 1.4,
    });
    const laneLineMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.55,
    });
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x111834,
      roughness: 0.5,
      metalness: 0.5,
    });
    const stripMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
    });

    for (let i = 0; i < segmentCount; i++) {
      const seg = new THREE.Group();

      // Main deck
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(TRACK_WIDTH, 0.4, this.segmentLength),
        floorMat
      );
      deck.position.y = -0.2;
      seg.add(deck);

      // Left & right neon rails
      const leftRail = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.22, this.segmentLength),
        railMat
      );
      leftRail.position.set(-TRACK_WIDTH / 2 + 0.09, 0.08, 0);
      seg.add(leftRail);

      const rightRail = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.22, this.segmentLength),
        railMat
      );
      rightRail.position.set(TRACK_WIDTH / 2 - 0.09, 0.08, 0);
      seg.add(rightRail);

      // Dashed lane dividers between Left/Center and Center/Right
      for (const dividerX of [-LANE_SPACING / 2, LANE_SPACING / 2]) {
        for (let d = -8; d <= 8; d += 4) {
          const dash = new THREE.Mesh(
            new THREE.PlaneGeometry(0.1, 1.9),
            laneLineMat
          );
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(dividerX, 0.015, d);
          seg.add(dash);
        }
      }

      // Cross grid strips for high-speed depth perception
      for (let z = -this.segmentLength / 2 + 2.5; z < this.segmentLength / 2; z += 5) {
        const cross = new THREE.Mesh(
          new THREE.PlaneGeometry(TRACK_WIDTH - 0.4, 0.08),
          new THREE.MeshBasicMaterial({
            color: 0x7c3aed,
            transparent: true,
            opacity: 0.35,
          })
        );
        cross.rotation.x = -Math.PI / 2;
        cross.position.set(0, 0.012, z);
        seg.add(cross);
      }

      // Flanking cyber towers on each segment
      for (const side of [-1, 1]) {
        const pillar = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 7.5, 1.1),
          pillarMat
        );
        pillar.position.set(side * (TRACK_WIDTH / 2 + 2.6), 3.4, 0);
        seg.add(pillar);

        const strip = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 6.2, 0.16),
          stripMat
        );
        strip.position.set(side * (TRACK_WIDTH / 2 + 2.02), 3.4, 0);
        seg.add(strip);
      }

      seg.position.z = -i * this.segmentLength + 10;
      this.scene.add(seg);
      this.trackSegments.push(seg);
    }
  }

  _bindResize() {
    this._onResize = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height);
    };
    window.addEventListener('resize', this._onResize);
  }

  // =========================================================================
  // Public Game Controls
  // =========================================================================

  startNewRun() {
    this._clearEntities();
    this.score = 0;
    this.distance = 0;
    this.orbs = 0;
    this.speed = BASE_SPEED;
    this.nextMilestone = 500;

    this.targetLane = 0;
    this.playerX = 0;
    this.playerY = 0;
    this.playerVY = 0;
    this.isGrounded = true;
    this.isSliding = false;
    this.slideTimer = 0;
    this.spawnTimer = 1.1; // Grace delay at start

    this.status = 'playing';
    this.lastFrameTime = performance.now();
    this._emitScore();
  }

  pause() {
    if (this.status === 'playing') {
      this.status = 'paused';
    }
  }

  resume() {
    if (this.status === 'paused') {
      this.status = 'playing';
      this.lastFrameTime = performance.now();
    }
  }

  resetToMenu() {
    this._clearEntities();
    this.targetLane = 0;
    this.playerX = 0;
    this.playerY = 0;
    this.playerVY = 0;
    this.isGrounded = true;
    this.isSliding = false;
    this.slideTimer = 0;
    this.speed = BASE_SPEED;
    this.status = 'menu';
  }

  setLane(laneIndex) {
    if (this.status !== 'playing') return;
    const clamped = Math.max(-1, Math.min(1, laneIndex));
    if (clamped !== this.targetLane) {
      this.targetLane = clamped;
      this.callbacks.onLaneChange?.(clamped);
    }
  }

  moveLeft() {
    this.setLane(this.targetLane - 1);
  }

  moveRight() {
    this.setLane(this.targetLane + 1);
  }

  jump() {
    if (this.status !== 'playing') return;
    if (this.isGrounded || this.playerY < 0.25) {
      this.isGrounded = false;
      this.isSliding = false;
      this.slideTimer = 0;
      this.playerVY = JUMP_VELOCITY;
      this._spawnParticles(
        new THREE.Vector3(this.playerX, 0.15, 0),
        0x22d3ee,
        10
      );
      this.callbacks.onJump?.();
    }
  }

  slide() {
    if (this.status !== 'playing') return;
    if (!this.isGrounded) {
      // Fast-fall straight into a slide for responsive dodging
      this.playerVY = Math.min(this.playerVY, -20);
    }
    if (!this.isSliding) {
      this.isSliding = true;
      this.slideTimer = SLIDE_DURATION;
      this.callbacks.onSlide?.();
    } else {
      this.slideTimer = Math.max(this.slideTimer, SLIDE_DURATION * 0.65);
    }
  }

  getState() {
    return {
      status: this.status,
      score: Math.floor(this.score),
      highScore: Math.floor(this.highScore),
      orbs: this.orbs,
      speedMultiplier: +(this.speed / BASE_SPEED).toFixed(2),
    };
  }

  // =========================================================================
  // Spawning & Clearing Obstacles / Orbs
  // =========================================================================

  _clearEntities() {
    for (const obs of this.obstacles) {
      this.scene.remove(obs.mesh);
    }
    for (const orb of this.collectibles) {
      this.scene.remove(orb.mesh);
    }
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
    }
    this.obstacles = [];
    this.collectibles = [];
    this.particles = [];
  }

  _spawnRow() {
    const spawnZ = -115;
    const lanes = [-1, 0, 1];
    // Shuffle lanes
    for (let i = lanes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
    }

    // Determine how many obstacles in this wave (1 or 2, never all 3 blocked)
    const speedFactor = (this.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED);
    const obstacleCount = Math.random() < 0.28 + speedFactor * 0.35 ? 2 : 1;

    for (let i = 0; i < obstacleCount; i++) {
      const lane = lanes[i];
      const roll = Math.random();
      let type = 'low-barrier';
      if (roll < 0.34) {
        type = 'low-barrier';
      } else if (roll < 0.67) {
        type = 'tall-pillar';
      } else {
        type = 'overhead-gate';
      }
      this._createObstacle(type, lane, spawnZ);

      // Occasionally place a reward orb above a low barrier to encourage jumping
      if (type === 'low-barrier' && Math.random() < 0.45) {
        this._createOrb(lane, 2.25, spawnZ);
      }
    }

    // Place a collectible orb in one of the free lanes
    const freeLane = lanes[obstacleCount];
    if (freeLane !== undefined && Math.random() < 0.72) {
      this._createOrb(freeLane, 0.95, spawnZ);
    }
  }

  _createObstacle(type, lane, zPos) {
    const group = new THREE.Group();
    const x = lane * LANE_SPACING;
    let bounds;

    if (type === 'low-barrier') {
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(2.15, 0.95, 0.65),
        new THREE.MeshStandardMaterial({
          color: 0x9f1239,
          emissive: 0xf43f5e,
          emissiveIntensity: 0.95,
          roughness: 0.3,
        })
      );
      body.position.y = 0.48;
      group.add(body);

      const topStrip = new THREE.Mesh(
        new THREE.BoxGeometry(2.22, 0.14, 0.7),
        new THREE.MeshBasicMaterial({ color: 0xfb7185 })
      );
      topStrip.position.y = 0.96;
      group.add(topStrip);

      bounds = { halfW: 0.95, minY: 0, maxY: 1.02, halfD: 0.36 };
    } else if (type === 'tall-pillar') {
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(1.75, 2.9, 1.0),
        new THREE.MeshStandardMaterial({
          color: 0x3b0764,
          emissive: 0xe11d48,
          emissiveIntensity: 0.75,
          roughness: 0.25,
          metalness: 0.5,
        })
      );
      pillar.position.y = 1.45;
      group.add(pillar);

      const core = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 2.7, 1.06),
        new THREE.MeshBasicMaterial({ color: 0xf43f5e })
      );
      core.position.y = 1.45;
      group.add(core);

      bounds = { halfW: 0.82, minY: 0, maxY: 2.9, halfD: 0.52 };
    } else {
      // Overhead laser gate (must slide underneath or dodge lane)
      const postMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        metalness: 0.7,
        roughness: 0.3,
      });
      const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.8, 0.3), postMat);
      leftPost.position.set(-1.05, 1.4, 0);
      const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.8, 0.3), postMat);
      rightPost.position.set(1.05, 1.4, 0);

      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(2.25, 1.15, 0.45),
        new THREE.MeshStandardMaterial({
          color: 0xc026d3,
          emissive: 0xe879f9,
          emissiveIntensity: 1.15,
        })
      );
      beam.position.y = 1.85; // bottom edge is at y = 1.275 (safe when sliding!)

      const laserEdge = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.12, 0.5),
        new THREE.MeshBasicMaterial({ color: 0x22d3ee })
      );
      laserEdge.position.y = 1.28;

      group.add(leftPost, rightPost, beam, laserEdge);
      bounds = { halfW: 0.96, minY: 1.26, maxY: 2.55, halfD: 0.35 };
    }

    group.position.set(x, 0, zPos);
    this.scene.add(group);
    this.obstacles.push({
      type,
      lane,
      mesh: group,
      bounds,
    });
  }

  _createOrb(lane, yPos, zPos) {
    const orbMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.6,
      roughness: 0.15,
      metalness: 0.3,
    });
    const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), orbMat);
    mesh.position.set(lane * LANE_SPACING, yPos, zPos);
    this.scene.add(mesh);

    this.collectibles.push({
      mesh,
      baseY: yPos,
      collected: false,
    });
  }

  _spawnParticles(origin, colorHex, count = 14) {
    const geo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 8,
        vy: Math.random() * 6 + 1.5,
        vz: (Math.random() - 0.5) * 6,
        life: 0.55 + Math.random() * 0.25,
      });
    }
  }

  // =========================================================================
  // Frame Update & Collision Detection
  // =========================================================================

  _animate = () => {
    requestAnimationFrame(this._animate);
    const now = performance.now();
    const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
    this.lastFrameTime = now;
    this.elapsedTime += dt;

    if (this.status === 'playing') {
      this._updatePlaying(dt);
    } else if (this.status === 'menu') {
      this._updateMenuIdle(dt);
    }

    this._updateParticles(dt);
    this.renderer.render(this.scene, this.camera);
  };

  _updateMenuIdle(dt) {
    // Gentle scenic track scroll on the start screen
    const idleSpeed = 10;
    for (const seg of this.trackSegments) {
      seg.position.z += idleSpeed * dt;
      if (seg.position.z > this.segmentLength * 1.5) {
        seg.position.z -= this.segmentLength * this.trackSegments.length;
      }
    }
    this.runPhase += dt * 7;
    this._animateCharacterPose(dt);
  }

  _updatePlaying(dt) {
    // Ramp speed smoothly
    this.speed = Math.min(MAX_SPEED, this.speed + SPEED_ACCEL * dt);

    // Distance & score accumulation
    this.distance += this.speed * dt;
    this.score += this.speed * dt * 1.6;

    if (this.score >= this.nextMilestone) {
      this.callbacks.onMilestone?.(this.nextMilestone);
      this.nextMilestone += 500;
    }

    if (this.score > this.highScore) {
      this.highScore = Math.floor(this.score);
    }
    this._emitScore();

    // Scroll track segments seamlessly
    const totalTrackLen = this.segmentLength * this.trackSegments.length;
    for (const seg of this.trackSegments) {
      seg.position.z += this.speed * dt;
      if (seg.position.z > this.segmentLength * 1.5) {
        seg.position.z -= totalTrackLen;
      }
    }

    // Horizontal lane interpolation with subtle turn banking
    const targetX = this.targetLane * LANE_SPACING;
    const dx = targetX - this.playerX;
    this.playerX += dx * Math.min(1, dt * 14);
    this.playerGroup.position.x = this.playerX;
    this.playerRig.rotation.z = THREE.MathUtils.clamp(-dx * 0.14, -0.28, 0.28);

    // Vertical jump physics
    if (!this.isGrounded) {
      this.playerVY += GRAVITY * dt;
      this.playerY += this.playerVY * dt;
      if (this.playerY <= 0) {
        this.playerY = 0;
        this.playerVY = 0;
        this.isGrounded = true;
      }
    }
    this.playerGroup.position.y = this.playerY;

    // Shadow shrinks slightly when high in the air
    const shadowScale = Math.max(0.45, 1 - this.playerY * 0.18);
    this.playerShadow.scale.setScalar(shadowScale);
    this.playerShadow.position.y = -this.playerY + 0.03;

    // Slide timer
    if (this.isSliding) {
      this.slideTimer -= dt;
      if (this.slideTimer <= 0) {
        this.isSliding = false;
      }
    }

    // Animate runner limbs & camera follow
    this.runPhase += dt * (this.speed * 0.65);
    this._animateCharacterPose(dt);

    this.camera.position.x += (this.playerX * 0.42 - this.camera.position.x) * Math.min(1, dt * 6);
    this.playerLight.position.set(this.playerX, this.playerY + 2.0, 0.5);

    // Spawn waves dynamically based on current speed
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this._spawnRow();
      const baseInterval = 22 / this.speed;
      this.spawnTimer = baseInterval * (0.85 + Math.random() * 0.45);
    }

    // Player collision box (forgiving padding for fair gameplay)
    const playerHalfW = 0.36;
    const playerHalfD = 0.3;
    const playerMinY = this.playerY;
    const playerMaxY = this.playerY + (this.isSliding ? 0.92 : 1.95);

    // Move & check obstacles
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];
      obs.mesh.position.z += this.speed * dt;
      const oz = obs.mesh.position.z;
      const ox = obs.mesh.position.x;

      if (Math.abs(oz) < playerHalfD + obs.bounds.halfD) {
        const overlapX = Math.abs(this.playerX - ox) < playerHalfW + obs.bounds.halfW;
        const overlapY =
          playerMaxY > obs.bounds.minY + 0.06 &&
          playerMinY < obs.bounds.maxY - 0.06;

        if (overlapX && overlapY) {
          this._handleCrash();
          return;
        }
      }

      if (oz > 12) {
        this.scene.remove(obs.mesh);
        this.obstacles.splice(i, 1);
      }
    }

    // Move & check collectible orbs
    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const orb = this.collectibles[i];
      orb.mesh.position.z += this.speed * dt;
      orb.mesh.rotation.y += dt * 3.5;
      orb.mesh.position.y = orb.baseY + Math.sin(this.elapsedTime * 5 + i) * 0.14;

      if (!orb.collected) {
        const dz = Math.abs(orb.mesh.position.z);
        const dxOrb = Math.abs(orb.mesh.position.x - this.playerX);
        const orbY = orb.mesh.position.y;
        const hitY = orbY >= playerMinY - 0.3 && orbY <= playerMaxY + 0.4;

        if (dz < 0.95 && dxOrb < 0.95 && hitY) {
          orb.collected = true;
          this.orbs += 1;
          this.score += 50;
          this._spawnParticles(orb.mesh.position.clone(), 0x22d3ee, 14);
          this.scene.remove(orb.mesh);
          this.collectibles.splice(i, 1);
          this.callbacks.onCollect?.(this.orbs);
          continue;
        }
      }

      if (orb.mesh.position.z > 12) {
        this.scene.remove(orb.mesh);
        this.collectibles.splice(i, 1);
      }
    }
  }

  _animateCharacterPose(dt) {
    const targetScaleY = this.isSliding ? 0.54 : 1.0;
    const targetTiltX = this.isSliding ? 0.55 : 0;

    this.playerRig.scale.y += (targetScaleY - this.playerRig.scale.y) * Math.min(1, dt * 18);
    this.playerRig.rotation.x += (targetTiltX - this.playerRig.rotation.x) * Math.min(1, dt * 16);

    if (!this.isGrounded) {
      // Mid-air jump pose
      this.leftLegPivot.rotation.x = 0.45;
      this.rightLegPivot.rotation.x = -0.35;
      this.leftArmPivot.rotation.x = -0.7;
      this.rightArmPivot.rotation.x = -0.7;
    } else if (this.isSliding) {
      this.leftLegPivot.rotation.x = -0.6;
      this.rightLegPivot.rotation.x = -0.2;
      this.leftArmPivot.rotation.x = 0.6;
      this.rightArmPivot.rotation.x = 0.6;
    } else {
      // Dynamic sprint stride
      const swing = Math.sin(this.runPhase) * 0.85;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.8;
      this.rightArmPivot.rotation.x = swing * 0.8;
    }
  }

  _updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vy -= 14 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(Math.max(0.01, p.life * 1.5));

      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }
  }

  _handleCrash() {
    this.status = 'gameover';
    this._spawnParticles(
      new THREE.Vector3(this.playerX, this.playerY + 1.0, 0),
      0xf43f5e,
      26
    );
    const prevHigh = this._loadHighScore();
    const finalScore = Math.floor(this.score);
    const isNewRecord = finalScore > prevHigh;
    if (isNewRecord) {
      this.highScore = finalScore;
      this._saveHighScore(finalScore);
    }
    this.callbacks.onGameOver?.({
      score: finalScore,
      highScore: Math.floor(this.highScore),
      orbs: this.orbs,
      isNewRecord,
    });
  }

  _emitScore() {
    this.callbacks.onScoreChange?.({
      score: Math.floor(this.score),
      highScore: Math.floor(this.highScore),
      orbs: this.orbs,
      speedMultiplier: (this.speed / BASE_SPEED).toFixed(1),
    });
  }
}
