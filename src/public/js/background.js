// =============================================================
// Background Canvas — Tribal Dourado Fluente (Luxe Barber)
//
// Estética: curvas tribais douradas que nascem, fluem organicamente
// pela tela como tatuagens vivas de energia, e desaparecem com fade.
// Combina: linhas fluidas + nodes brilhantes + conexões suaves.
// Tema: Dark/Luxe Barber (preto + dourado/âmbar, glow real).
// =============================================================
"use strict";

(function () {
  const canvas = document.getElementById("bgCanvas");
  if (!canvas) return;

  const htmlOff = !!(document.body && document.body.dataset && document.body.dataset.bgCanvas === "off");
  const lsOff = (() => { try { return localStorage.getItem("bg_canvas_off") === "1"; } catch { return false; } })();
  if (htmlOff || lsOff) { canvas.style.display = "none"; return; }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Dimensões HiDPI
  let W = 0, H = 0, DPR = 1;
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.floor(W * DPR);
    canvas.height = Math.floor(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener("resize", resize, { passive: true });
  resize();

  // Cores tema Luxe Barber
  const COLORS = ["#d4af37", "#f5c451", "#e6b73d"];

  // Configuração — tribal fluente elegante
  const CONFIG = {
    maxStrands: 6,           // curvas tribais simultâneas
    spawnIntervalMs: 1400,   // nova curva a cada 1.4s
    nodeCount: 7,            // nodes por curva (pontos de controle)
    speed: 0.35,             // velocidade de fluxo
    width: 1.4,              // espessura
    opacity: 0.50,           // 50% visivel
    glow: 18,                // brilho
    lifeMs: 5000,            // vida media
    fadeMs: 800,             // fade in/out
    trailAlpha: 0.08,        // rastro longo (curvas deixam eco)
    nodeRadius: 2.5,         // nodes brilhantes nas pontas
    curlyness: 0.55          // quão "tribal/curly" (0=reto, 1=muito enrolado)
  };

  const strands = [];
  let lastSpawn = 0;
  let lastFrame = performance.now();

  function rand(min, max) { return min + Math.random() * (max - min); }

  // Cria uma curva tribal: path de nodes que se movem organicamente
  function spawnStrand() {
    if (strands.length >= CONFIG.maxStrands) return;

    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const startSide = Math.floor(Math.random() * 4);
    let sx, sy;
    switch (startSide) {
      case 0: sx = rand(0, W); sy = -40; break;
      case 1: sx = W + 40; sy = rand(0, H); break;
      case 2: sx = rand(0, W); sy = H + 40; break;
      default: sx = -40; sy = rand(0, H);
    }

    // Angulo apontando para dentro + variacao
    const cx = W / 2, cy = H / 2;
    let baseAngle = Math.atan2(cy - sy, cx - sx) + rand(-0.6, 0.6);

    // Gera nodes iniciais ao longo do path
    const nodes = [];
    let nx = sx, ny = sy, na = baseAngle;
    for (let i = 0; i < CONFIG.nodeCount; i++) {
      nodes.push({
        x: nx, y: ny, angle: na,
        offset: rand(-CONFIG.curlyness, CONFIG.curlyness), // variação individual
        phase: Math.random() * Math.PI * 2
      });
      na += rand(-0.8, 0.8) * CONFIG.curlyness;
      nx += Math.cos(na) * 50;
      ny += Math.sin(na) * 50;
    }

    strands.push({
      color: color,
      nodes: nodes,
      baseAngle: baseAngle,
      age: 0,
      life: CONFIG.lifeMs + rand(-800, 800),
      opacity: 0,
      width: CONFIG.width * rand(0.7, 1.2),
      glow: CONFIG.glow * rand(0.7, 1.3)
    });
  }

  function loop(now) {
    const dt = Math.min(now - lastFrame, 33);
    lastFrame = now;

    // Spawn
    if (now - lastSpawn > CONFIG.spawnIntervalMs) {
      spawnStrand();
      lastSpawn = now;
    }

    // Rastro suave (eco das curvas anteriores)
    ctx.fillStyle = "rgba(10, 10, 11, " + CONFIG.trailAlpha + ")";
    ctx.fillRect(0, 0, W, H);

    for (let i = strands.length - 1; i >= 0; i--) {
      const s = strands[i];
      s.age += dt;

      // Fade in/out
      if (s.age < CONFIG.fadeMs) {
        s.opacity = (s.age / CONFIG.fadeMs) * CONFIG.opacity;
      } else if (s.age > s.life - CONFIG.fadeMs) {
        s.opacity = Math.max(0, (s.life - s.age) / CONFIG.fadeMs) * CONFIG.opacity;
      } else {
        s.opacity = CONFIG.opacity;
      }

      // Mover nodes organicamente — cada node segue o anterior com curva
      const t = now * 0.001; // tempo em segundos
      for (let j = 0; j < s.nodes.length; j++) {
        const n = s.nodes[j];
        // Drift suave baseado em seno/cosseno (movimento orgânico)
        n.angle += Math.sin(t * 0.7 + n.phase) * 0.008 + n.offset * 0.002;
        n.x += Math.cos(n.angle) * CONFIG.speed * (dt / 16);
        n.y += Math.sin(n.angle) * CONFIG.speed * (dt / 16);
      }

      // Draw — curva tribal suave usando quadraticCurveThrough
      if (s.opacity > 0.01 && s.nodes.length >= 3) {
        ctx.save();
        ctx.globalAlpha = s.opacity;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = s.color;
        ctx.shadowBlur = s.glow;

        ctx.beginPath();
        ctx.moveTo(s.nodes[0].x, s.nodes[0].y);
        // Smooth curve through all nodes (Catmull-Rom-like via quadratic)
        for (let j = 1; j < s.nodes.length - 1; j++) {
          const cur = s.nodes[j];
          const nxt = s.nodes[j + 1];
          const mx = (cur.x + nxt.x) / 2;
          const my = (cur.y + nxt.y) / 2;
          ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
        }
        const last = s.nodes[s.nodes.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();

        // Nodes brilhantes nas pontas e ao longo (efeito tribal tatuagem)
        for (let j = 0; j < s.nodes.length; j++) {
          const n = s.nodes[j];
          const isEdge = (j === 0 || j === s.nodes.length - 1);
          const r = isEdge ? CONFIG.nodeRadius * 1.5 : CONFIG.nodeRadius * 0.6;
          ctx.beginPath();
          ctx.fillStyle = s.color;
          ctx.shadowBlur = s.glow * (isEdge ? 1.8 : 1.0);
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Remove mortos
      if (s.age >= s.life) strands.splice(i, 1);
    }

    requestAnimationFrame(loop);
  }

  // Init
  spawnStrand();
  spawnStrand();
  requestAnimationFrame(loop);

  console.log("[bgCanvas] tribal dourado iniciado");
})();
