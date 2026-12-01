(() => {
  const canvas = document.getElementById('droneCanvas');
  const ctx = canvas.getContext('2d');

  const stageLabel = document.getElementById('stageLabel');
  const replayBtn = document.getElementById('replayBtn');
  const toggleFormationBtn = document.getElementById('toggleFormationBtn');
  const fireworkBtn = document.getElementById('fireworkBtn');
  const musicBtn = document.getElementById('musicBtn');
  const fullscreenBtn = document.getElementById('fullscreenBtn');
  const musicInput = document.getElementById('musicInput');
  const hintToast = document.getElementById('hintToast');

  let W = window.innerWidth;
  let H = window.innerHeight;
  let DPR = Math.min(window.devicePixelRatio || 1, 2);

  // Timeline stages (seconds)
  const T_SWARM_END = 2.0;
  const T_SPHERE_END = 5.6;
  const T_MORPH_END = 8.4;

  let elapsed = 0;
  let lastTime = performance.now();
  let manualMode = null; // null = auto timeline, 'sphere', or 'portrait'

  // Pointer 3D tilt state
  let targetTiltX = 0;
  let targetTiltY = 0;
  let tiltX = 0;
  let tiltY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;

  // Audio state
  let audio = null;
  let isMusicPlaying = false;

  function seededRandom(seed) {
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  // Build crisp, balanced dot-matrix coordinates for text underneath portrait
  function buildTextDots(text) {
    const off = document.createElement('canvas');
    off.width = 760;
    off.height = 150;
    const octx = off.getContext('2d');
    octx.fillStyle = '#000';
    octx.fillRect(0, 0, off.width, off.height);
    octx.fillStyle = '#fff';
    octx.font = '600 92px "Segoe UI", Arial, sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';

    // Balanced letter spacing so every letter (B, H, A, B, H, I) reads cleanly as one word
    const chars = text.split('');
    const slotW = 104;
    const totalW = (chars.length - 1) * slotW;
    const startX = off.width / 2 - totalW / 2;
    chars.forEach((ch, idx) => {
      octx.fillText(ch, startX + idx * slotW, off.height / 2);
    });

    const data = octx.getImageData(0, 0, off.width, off.height).data;
    const dots = [];
    const step = 7;
    for (let row = 0, y = 4; y < off.height - 4; y += step, row++) {
      const shift = (row % 2) * (step * 0.5);
      for (let x = 4 + shift; x < off.width - 4; x += step) {
        const ix = Math.floor(x);
        const idx = (y * off.width + ix) * 4;
        if (data[idx] > 120) {
          dots.push([
            (x - off.width / 2) / (off.width / 2),
            (y - off.height / 2) / (off.height / 2),
            0.96
          ]);
        }
      }
    }
    return dots;
  }

  const portraitRaw = Array.isArray(window.PORTRAIT_DOTS) ? window.PORTRAIT_DOTS : [];
  const labelText = window.DRONE_TEXT || 'BHABHI';
  const textRaw = buildTextDots(labelText);

  const AMBIENT_COUNT = 75;
  const TOTAL_DRONES = portraitRaw.length + textRaw.length + AMBIENT_COUNT;

  const rand = seededRandom(20261201);
  const drones = [];

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < TOTAL_DRONES; i++) {
    // 1) 3D Sphere target
    const sy = 1 - (i / Math.max(1, TOTAL_DRONES - 1)) * 2;
    const rSlice = Math.sqrt(Math.max(0, 1 - sy * sy));
    const theta = goldenAngle * i;
    const sx = Math.cos(theta) * rSlice;
    const sz = Math.sin(theta) * rSlice;

    // 2) Horizon takeoff start
    const angleStart = rand() * Math.PI * 2;
    const spreadR = 0.2 + rand() * 0.9;
    const startX = Math.cos(angleStart) * spreadR;
    const startY = 0.72 + rand() * 0.45;
    const startZ = (rand() - 0.5) * 1.4;

    // 3) Portrait + BHABHI text target (cleanly separated vertically)
    let targetX = 0;
    let targetY = 0;
    let targetZ = (rand() - 0.5) * 0.04;
    let brightness = 0.85;
    let kind = 'portrait';

    if (i < portraitRaw.length) {
      const [px, py, pb] = portraitRaw[i];
      targetX = px * 0.96;
      targetY = py * 0.86 - 0.16;
      targetZ = (pb - 0.5) * 0.07;
      brightness = pb;
      kind = 'portrait';
    } else if (i < portraitRaw.length + textRaw.length) {
      const [tx, ty, tb] = textRaw[i - portraitRaw.length];
      targetX = tx * 0.92;
      targetY = ty * 0.14 + 0.92;
      targetZ = 0.03;
      brightness = tb;
      kind = 'text';
    } else {
      const a = rand() * Math.PI * 2;
      const rr = 0.78 + rand() * 0.55;
      targetX = Math.cos(a) * rr;
      targetY = Math.sin(a) * rr * 0.82 - 0.04;
      targetZ = (rand() - 0.5) * 0.5;
      brightness = 0.25 + rand() * 0.3;
      kind = 'ambient';
    }

    drones.push({
      x: startX * 360,
      y: startY * 320,
      z: startZ * 280,
      startX,
      startY,
      startZ,
      sx,
      sy,
      sz,
      tx: targetX,
      ty: targetY,
      tz: targetZ,
      brightness,
      kind,
      phase: rand() * Math.PI * 2,
      speed: 0.8 + rand() * 0.6,
      delay: rand() * 0.35,
      swirlSign: rand() > 0.5 ? 1 : -1,
      hueShift: (rand() - 0.5) * 14
    });
  }

  let stars = [];
  let buildings = [];

  function initEnvironment() {
    const sRand = seededRandom(9911);
    stars = [];
    for (let i = 0; i < 190; i++) {
      stars.push({
        x: sRand() * W,
        y: sRand() * (H * 0.86),
        r: 0.4 + sRand() * 1.15,
        baseA: 0.15 + sRand() * 0.55,
        phase: sRand() * Math.PI * 2,
        speed: 0.8 + sRand() * 1.8
      });
    }

    buildings = [];
    let bx = -10;
    while (bx < W + 40) {
      const bw = Math.max(20, W * (0.025 + sRand() * 0.038));
      const bh = Math.max(38, H * (0.06 + sRand() * 0.12));
      const windows = [];
      const cols = Math.floor((bw - 8) / 8);
      const rows = Math.floor((bh - 14) / 11);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (sRand() < 0.22) {
            windows.push({
              rx: 5 + c * 8,
              ry: 8 + r * 11,
              warm: sRand() < 0.72,
              alpha: 0.22 + sRand() * 0.42
            });
          }
        }
      }
      buildings.push({ x: bx, w: bw, h: bh, windows });
      bx += bw + 1 + sRand() * 4;
    }
  }

  // Fireworks system with radial light trails
  const fireworks = [];
  const FIREWORK_HUES = [18, 36, 332, 285, 195, 48];

  function spawnFirework(customX, customY) {
    const sideLeft = Math.random() < 0.5;
    const isNarrow = W < H;
    const cx = customX !== undefined
      ? customX
      : sideLeft
        ? W * (isNarrow ? 0.14 + Math.random() * 0.16 : 0.08 + Math.random() * 0.17)
        : W * (isNarrow ? 0.70 + Math.random() * 0.16 : 0.75 + Math.random() * 0.17);
    const cy = customY !== undefined
      ? customY
      : H * (0.14 + Math.random() * 0.34);

    const hue = FIREWORK_HUES[Math.floor(Math.random() * FIREWORK_HUES.length)];
    const count = 42 + Math.floor(Math.random() * 22);
    const burstScale = Math.max(W, H) * 0.075;
    const sparks = [];

    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.08;
      const spd = burstScale * (0.55 + Math.random() * 0.65);
      sparks.push({
        x: cx,
        y: cy,
        px: cx,
        py: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0,
        maxLife: 1.35 + Math.random() * 0.75,
        hue: hue + (Math.random() - 0.5) * 24,
        size: 1.1 + Math.random() * 1.3
      });
    }
    fireworks.push({ sparks });
  }

  let nextFireworkAt = 1.5;

  function resize() {
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(W * DPR);
    canvas.height = Math.floor(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    initEnvironment();
  }

  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resize).observe(canvas);
  }
  resize();

  function getLayoutScales() {
    const isPortraitScreen = W < H;
    if (isPortraitScreen) {
      // Fill ~92% of mobile screen width & generous vertical span
      const portraitScaleX = Math.min(W * 0.47, H * 0.33);
      const portraitScaleY = portraitScaleX * 1.08;
      return {
        sphereR: Math.min(W * 0.38, H * 0.28),
        portraitScaleX,
        portraitScaleY,
        centerX: W * 0.5,
        centerY: H * 0.42
      };
    }
    const portraitScaleY = H * 0.35;
    const portraitScaleX = Math.min(W * 0.36, portraitScaleY * 0.94);
    return {
      sphereR: Math.min(W, H) * 0.27,
      portraitScaleX,
      portraitScaleY,
      centerX: W * 0.5,
      centerY: H * 0.43
    };
  }

  // Deep-link preview support (?stage=sphere or ?stage=portrait)
  const params = new URLSearchParams(window.location.search);
  const qStage = params.get('stage');
  if (qStage === 'sphere' || qStage === 'portrait') {
    manualMode = qStage;
    elapsed = qStage === 'sphere' ? 3.5 : 10.5;
    const sc = getLayoutScales();
    for (const d of drones) {
      if (qStage === 'sphere') {
        d.x = d.sx * sc.sphereR;
        d.y = d.sy * sc.sphereR;
        d.z = d.sz * sc.sphereR;
      } else {
        d.x = d.tx * sc.portraitScaleX;
        d.y = d.ty * sc.portraitScaleY;
        d.z = d.tz * sc.portraitScaleX;
      }
    }
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function updateStageUI() {
    if (manualMode === 'sphere') {
      stageLabel.textContent = '3D Drone Sphere';
      toggleFormationBtn.textContent = '✦ Portrait';
      return;
    }
    if (manualMode === 'portrait') {
      stageLabel.textContent = `${labelText} • Drone Portrait`;
      toggleFormationBtn.textContent = '✦ Sphere';
      return;
    }

    if (elapsed < T_SWARM_END) {
      stageLabel.textContent = 'Drones Launching...';
      toggleFormationBtn.textContent = '✦ Portrait';
    } else if (elapsed < T_SPHERE_END) {
      stageLabel.textContent = '3D Drone Sphere';
      toggleFormationBtn.textContent = '✦ Portrait';
    } else if (elapsed < T_MORPH_END) {
      stageLabel.textContent = 'Forming Portrait...';
      toggleFormationBtn.textContent = '✦ Sphere';
    } else {
      stageLabel.textContent = `${labelText} • Live Drone Show`;
      toggleFormationBtn.textContent = '✦ Sphere';
    }
  }

  replayBtn.addEventListener('click', () => {
    manualMode = null;
    elapsed = 0;
    nextFireworkAt = 1.4;
    for (const d of drones) {
      d.x = d.startX * W * 0.45;
      d.y = d.startY * H * 0.48;
      d.z = d.startZ * 320;
    }
    updateStageUI();
  });

  toggleFormationBtn.addEventListener('click', () => {
    if (manualMode === 'sphere' || (!manualMode && elapsed < T_SPHERE_END)) {
      manualMode = 'portrait';
    } else {
      manualMode = 'sphere';
    }
    updateStageUI();
  });

  fireworkBtn.addEventListener('click', () => {
    spawnFirework();
    setTimeout(() => spawnFirework(), 180);
  });

  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
      fullscreenBtn.textContent = '⛶ Exit';
    } else {
      document.exitFullscreen?.().catch(() => {});
      fullscreenBtn.textContent = '⛶ Full';
    }
  });

  document.addEventListener('fullscreenchange', () => {
    fullscreenBtn.textContent = document.fullscreenElement ? '⛶ Exit' : '⛶ Full';
  });

  function setupAudio(srcUrl) {
    if (audio) {
      audio.pause();
    }
    audio = new Audio(srcUrl);
    audio.loop = true;
    audio.play().then(() => {
      isMusicPlaying = true;
      musicBtn.textContent = '♪ On';
      musicBtn.classList.add('active');
    }).catch(() => {
      isMusicPlaying = false;
      musicBtn.textContent = '♪ Music';
      musicBtn.classList.remove('active');
    });
  }

  musicBtn.addEventListener('click', () => {
    if (!audio) {
      const probe = new Audio('music.mp3');
      probe.addEventListener('canplaythrough', () => setupAudio('music.mp3'), { once: true });
      probe.addEventListener('error', () => musicInput.click(), { once: true });
      probe.load();
      return;
    }
    if (isMusicPlaying) {
      audio.pause();
      isMusicPlaying = false;
      musicBtn.textContent = '♪ Off';
      musicBtn.classList.remove('active');
    } else {
      audio.play();
      isMusicPlaying = true;
      musicBtn.textContent = '♪ On';
      musicBtn.classList.add('active');
    }
  });

  musicInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      setupAudio(URL.createObjectURL(file));
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) {
      targetTiltY = ((e.clientX / W) - 0.5) * 0.36;
      targetTiltX = ((e.clientY / H) - 0.5) * -0.24;
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
  });

  window.addEventListener('pointermove', (e) => {
    if (isDragging) {
      const dx = (e.clientX - dragStartX) / W;
      const dy = (e.clientY - dragStartY) / H;
      targetTiltY = Math.max(-0.75, Math.min(0.75, dx * 1.35));
      targetTiltX = Math.max(-0.45, Math.min(0.45, -dy * 1.0));
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (isDragging) {
      const moved = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
      if (moved < 8) {
        spawnFirework(e.clientX, e.clientY);
      }
    }
    isDragging = false;
  });

  setTimeout(() => {
    hintToast.style.opacity = '0';
  }, 8500);

  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (!manualMode) {
      elapsed += dt;
    } else {
      elapsed += dt * 0.5;
    }

    updateStageUI();

    tiltX += (targetTiltX - tiltX) * 0.08;
    tiltY += (targetTiltY - tiltY) * 0.08;

    // 1. Night Sky Background
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, '#020308');
    skyGrad.addColorStop(0.68, '#050611');
    skyGrad.addColorStop(1, '#120f24');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    const skyGlow = ctx.createRadialGradient(W * 0.5, H * 0.42, 20, W * 0.5, H * 0.42, Math.min(W, H) * 0.55);
    skyGlow.addColorStop(0, 'rgba(255, 196, 158, 0.065)');
    skyGlow.addColorStop(0.6, 'rgba(170, 125, 165, 0.02)');
    skyGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = skyGlow;
    ctx.fillRect(0, 0, W, H);

    // 2. Twinkling stars
    const tSec = now / 1000;
    for (const s of stars) {
      const tw = 0.55 + 0.45 * Math.sin(tSec * s.speed + s.phase);
      ctx.fillStyle = `rgba(232, 238, 255, ${(s.baseA * tw).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Fireworks update & render with crisp streaks
    if (elapsed > nextFireworkAt) {
      spawnFirework();
      if (Math.random() < 0.45) {
        setTimeout(spawnFirework, 260);
      }
      nextFireworkAt = elapsed + 2.2 + Math.random() * 2.4;
    }

    for (let i = fireworks.length - 1; i >= 0; i--) {
      const fw = fireworks[i];
      let alive = false;
      for (const sp of fw.sparks) {
        sp.life += dt;
        if (sp.life >= sp.maxLife) continue;
        alive = true;
        sp.px = sp.x;
        sp.py = sp.y;
        sp.vy += 26 * dt;
        sp.vx *= 0.985;
        sp.vy *= 0.985;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        const fade = 1 - sp.life / sp.maxLife;
        ctx.strokeStyle = `hsla(${sp.hue}, 95%, 72%, ${(fade * 0.75).toFixed(2)})`;
        ctx.lineWidth = sp.size * (0.45 + fade * 0.55);
        ctx.beginPath();
        ctx.moveTo(sp.px, sp.py);
        ctx.lineTo(sp.x, sp.y);
        ctx.stroke();
      }
      if (!alive) {
        fireworks.splice(i, 1);
      }
    }

    // 4. City skyline silhouette
    for (const b of buildings) {
      const by = H - b.h;
      ctx.fillStyle = '#070711';
      ctx.fillRect(b.x, by, b.w, b.h);
      ctx.strokeStyle = 'rgba(130, 120, 210, 0.11)';
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x + 0.5, by + 0.5, b.w - 1, b.h);
      for (const w of b.windows) {
        ctx.fillStyle = w.warm
          ? `rgba(255, 224, 165, ${w.alpha})`
          : `rgba(160, 205, 255, ${w.alpha * 0.78})`;
        ctx.fillRect(b.x + w.rx, by + w.ry, 2.5, 4.5);
      }
    }

    // 5. Drone positioning & 3D projection
    const { sphereR, portraitScaleX, portraitScaleY, centerX, centerY } = getLayoutScales();
    const fov = 820;

    // Proportional dot sizes so dots stay razor-sharp on BOTH mobile (390px) and desktop (1440px)
    const gridCellPx = (portraitScaleX * 2) / 128;
    const basePortraitDotR = Math.max(0.75, Math.min(1.65, gridCellPx * 0.34));
    const baseTextDotR = Math.max(0.85, Math.min(1.60, ((portraitScaleX * 1.84) / 120) * 0.36));

    let mode = 'portrait';
    let morphProgress = 1;
    let swirlFactor = 0;

    if (manualMode === 'sphere') {
      mode = 'sphere';
    } else if (manualMode === 'portrait') {
      mode = 'portrait';
      morphProgress = 1;
    } else {
      if (elapsed < T_SWARM_END) {
        mode = 'swarm';
      } else if (elapsed < T_SPHERE_END) {
        mode = 'sphere';
      } else if (elapsed < T_MORPH_END) {
        mode = 'morph';
        const raw = (elapsed - T_SPHERE_END) / (T_MORPH_END - T_SPHERE_END);
        morphProgress = easeInOutCubic(clamp01(raw));
        swirlFactor = Math.sin(clamp01(raw) * Math.PI);
      } else {
        mode = 'portrait';
        morphProgress = 1;
      }
    }

    const spinY = tSec * 0.52 + tiltY * 1.1;
    const spinX = 0.16 + tiltX * 0.8;
    const cosY = Math.cos(spinY);
    const sinY = Math.sin(spinY);
    const cosX = Math.cos(spinX);
    const sinX = Math.sin(spinX);

    const pCosY = Math.cos(tiltY * 0.6 + Math.sin(tSec * 0.45) * 0.03);
    const pSinY = Math.sin(tiltY * 0.6 + Math.sin(tSec * 0.45) * 0.03);
    const pCosX = Math.cos(tiltX * 0.5);
    const pSinX = Math.sin(tiltX * 0.5);

    const projected = [];

    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];

      const rx1 = d.sx * sphereR * cosY - d.sz * sphereR * sinY;
      const rz1 = d.sx * sphereR * sinY + d.sz * sphereR * cosY;
      const ry2 = d.sy * sphereR * cosX - rz1 * sinX;
      const rz2 = d.sy * sphereR * sinX + rz1 * cosX;

      const hoverAmt = d.kind === 'text' ? 0.45 : 1.05;
      const hoverX = Math.sin(tSec * d.speed + d.phase) * hoverAmt;
      const hoverY = Math.cos(tSec * d.speed * 0.9 + d.phase) * hoverAmt;
      const basePX = d.tx * portraitScaleX + hoverX;
      const basePY = d.ty * portraitScaleY + hoverY;
      const basePZ = d.tz * portraitScaleX;

      const px1 = basePX * pCosY - basePZ * pSinY;
      const pz1 = basePX * pSinY + basePZ * pCosY;
      const py2 = basePY * pCosX - pz1 * pSinX;
      const pz2 = basePY * pSinX + pz1 * pCosX;

      let goalX, goalY, goalZ;

      if (mode === 'swarm') {
        const p = clamp01(elapsed / T_SWARM_END);
        const ep = easeInOutCubic(p);
        const vortexAngle = (1 - ep) * 2.8 * d.swirlSign;
        const sx0 = d.startX * W * 0.36;
        const sy0 = d.startY * H * 0.42;
        const sz0 = d.startZ * 260;
        const vx = sx0 * Math.cos(vortexAngle) - sz0 * Math.sin(vortexAngle);
        const vz = sx0 * Math.sin(vortexAngle) + sz0 * Math.cos(vortexAngle);
        goalX = vx * (1 - ep) + rx1 * ep;
        goalY = sy0 * (1 - ep) + ry2 * ep;
        goalZ = vz * (1 - ep) + rz2 * ep;
      } else if (mode === 'sphere') {
        goalX = rx1;
        goalY = ry2;
        goalZ = rz2;
      } else if (mode === 'morph') {
        const localP = easeInOutCubic(clamp01((morphProgress - d.delay * 0.28) / 0.72));
        const swirlAng = swirlFactor * 1.75 * d.swirlSign;
        const mx = rx1 * (1 - localP) + px1 * localP;
        const my = ry2 * (1 - localP) + py2 * localP;
        const mz = rz2 * (1 - localP) + pz2 * localP;
        goalX = mx * Math.cos(swirlAng) - mz * Math.sin(swirlAng);
        goalY = my - swirlFactor * 24 * Math.sin(d.phase);
        goalZ = mx * Math.sin(swirlAng) + mz * Math.cos(swirlAng);
      } else {
        goalX = px1;
        goalY = py2;
        goalZ = pz2;
      }

      const stiffness = manualMode ? 0.16 : 0.12;
      d.x += (goalX - d.x) * stiffness;
      d.y += (goalY - d.y) * stiffness;
      d.z += (goalZ - d.z) * stiffness;

      const depth = fov + d.z;
      if (depth <= 20) continue;
      const scale = fov / depth;
      const screenX = centerX + d.x * scale;
      const screenY = centerY + d.y * scale;

      projected.push({
        x: screenX,
        y: screenY,
        z: d.z,
        scale,
        d
      });
    }

    projected.sort((a, b) => b.z - a.z);

    for (let i = 0; i < projected.length; i++) {
      const p = projected[i];
      const d = p.d;
      const twinkle = 0.86 + 0.14 * Math.sin(tSec * 2.4 + d.phase);
      const depthAlpha = clamp01(0.42 + (1 - d.z / 380) * 0.58);

      let alpha = depthAlpha * twinkle;
      let radius;

      if (mode === 'sphere' || mode === 'swarm') {
        alpha *= 0.88;
        radius = Math.max(0.85, Math.min(1.75, sphereR * 0.0085)) * p.scale;
      } else if (d.kind === 'text') {
        radius = baseTextDotR * p.scale;
        alpha = Math.min(1, alpha * 0.98);
      } else if (d.kind === 'ambient') {
        radius = basePortraitDotR * 0.8 * p.scale;
        alpha *= 0.34;
      } else {
        radius = basePortraitDotR * (0.72 + d.brightness * 0.38) * p.scale;
        alpha *= (0.58 + d.brightness * 0.42);
      }

      const r = 255;
      const g = Math.floor(206 + d.brightness * 38 + d.hueShift * 0.35);
      const b = Math.floor(176 + d.brightness * 60);

      // Subtle tight glow halo that never blurs neighboring dots
      if (alpha > 0.62 && d.kind !== 'ambient') {
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(alpha * 0.11).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * 1.85, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.6, radius), 0, Math.PI * 2);
      ctx.fill();
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
