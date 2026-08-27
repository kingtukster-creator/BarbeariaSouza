// =============================================================
// Background Canvas — Feixes de Energia Dourada (Luxe Barber)
//
// Efeito de fundo elegante para a tela de agendamento (index.html).
// Desenha feixes/ramificações douradas âmbar de baixa opacidade que
// nascem, viajam suavemente pela tela e morrem com fade-out.
//
// Estética:
//   - Cores: dourado (#d4af37) + âmbar (#f5c451), nunca azul/branco
//   - Opacidade baixa (10-22%) — nao atrapalha leitura do conteudo
//   - Movimento lento e orgânico (bezier/quadratic curves)
//   - Glow real via shadowBlur — parece energia luminosa, nao pixel
//   - Sem flicker/piscar agressivo (estilo arcade proibido)
//
// Performance:
//   - requestAnimationFrame (sincroniza com refresh do monitor)
//   - devicePixelRatio scaling p/ nitidez em Retina/4K sem peso extra
//   - Redimensionamento automatico no 'resize'
//   - Pausa quando aba esta ociosa (visibilitychange) — economiza CPU/bateria
//   - Maximo de ~7 feixes simultaneos (cap p/ nao saturar)
//   - Acessibilidade: respeita prefers-reduced-motion (nao anima)
//
// Desativar o efeito (se futuro cargo de performance):
//   - Comentar a tag <script src="/js/background.js"> no index.html, OU
//   - Setar <body data-bg-canvas="off"> no HTML, OU
//   - Adicionar ao localStorage: localStorage.setItem("bg_canvas_off","1")
// =============================================================
"use strict";

(function () {
  const canvas = document.getElementById("bgCanvas");
  if (!canvas) {
    console.warn("[bgCanvas] elemento #bgCanvas nao encontrado — efeito desativado");
    return;
  }

  // === GATES DE DESATIVACAO ===
  // 1. Acessibilidade: respeita prefers-reduced-motion do SO/browser
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // 2. HTML toggle: <body data-bg-canvas="off">
  const htmlOff = document.body && document.body.dataset && document.body.dataset.bgCanvas === "off";
  // 3. LocalStorage toggle (persistido pelo usuario/admin)
  const lsOff = (() => { try { return localStorage.getItem("bg_canvas_off") === "1"; } catch { return false; } })();

  if (prefersReduced || htmlOff || lsOff) {
    console.log("[bgCanvas] desativado (prefers-reduced-motion=" + prefersReduced + " | data-bg-canvas=" + htmlOff + " | localStorage=" + lsOff + ")");
    canvas.style.display = "none";
    return;
  }

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    console.warn("[bgCanvas] getContext('2d') falhou — efeito desativado");
    return;
  }

  // === CORES DO TEMA LUXE BARBER ===
  // Dourado e âmbar — nunca azul/branco-agressivo.
  const COLORS = ["#d4af37", "#f5c451", "#e6b73d", "#d4af37", "#c9a127"];

  // === CONFIGURACAO DA ANIMACAO ===
  // Tudo sintonizado para "elegante e sutil", nao arcade.
  const CONFIG = {
    maxBeams: 7,             // cap de feixes simultaneos
    spawnIntervalMs: 2200,   // novo feixe a cada ~2.2s
    beamMinLife: 4500,       // vida minima (ms)
    beamMaxLife: 9000,       // vida maxima (ms)
    beamMinSpeed: 0.06,      // velocidade base (px/frame ~ 60fps)
    beamMaxSpeed: 0.18,
    beamMinWidth: 0.6,       // largura do traco
    beamMaxWidth: 1.8,
    beamMinOpacity: 0.08,    // 8% — muito sutil
    beamMaxOpacity: 0.22,    // 22% — destaque maximo, ainda legivel
    glowBlur: 14,            // shadowBlur — glow real
    branchChance: 0.35,      // 35% de chance de criar ramificacao
    branchMaxDepth: 2,       // profundidade maxima da arvore
    branchShrink: 0.65,      // ramificacoes tem 65% do tamanho do pai
    fadeMs: 700              // fade-in/out no inicio/fim da vida
  };

  // === DIMENSOES (suporta HiDPI/Retina) ===
  let W = 0, H = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2); // capped em 2 p/ performance
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.floor(W * DPR);
    canvas.height = Math.floor(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); // trabalhamos em CSS pixels
  }

  window.addEventListener("resize", resize, { passive: true });

  // === BEAM: feixe individual ===
  // Cada feixe tem origem, direcao, cor, opacidade, largura, vida.
  // Anda por quandratic bezier (curva suave) e desenrola como um traco
  // crescente com glow.
  function pickColor() { return COLORS[Math.floor(Math.random() * COLORS.length)]; }
  function rand(min, max) { return min + Math.random() * (max - min); }

  class Beam {
    constructor(depth = 0) {
      this.depth = depth;
      // Origem: bordas da tela (feixes parecem "entrar" de fora)
      const side = Math.floor(Math.random() * 4); // 0=top,1=right,2=bottom,3=left
      const margin = 60;
      switch (side) {
        case 0:  this.x = rand(-margin, W + margin); this.y = -margin;            break;
        case 1:  this.x = W + margin;                this.y = rand(-margin, H + margin); break;
        case 2:  this.x = rand(-margin, W + margin); this.y = H + margin;          break;
        default: this.x = -margin;                   this.y = rand(-margin, H + margin);
      }
      // Angulo apontando PARA dentro da tela (com variacao orgânica)
      const cx = W / 2, cy = H / 2;
      const baseAngle = Math.atan2(cy - this.y, cx - this.x);
      this.angle = baseAngle + rand(-0.7, 0.7);

      // Propriedades visuais
      this.color = pickColor();
      this.width = rand(CONFIG.beamMinWidth, CONFIG.beamMaxWidth) * Math.pow(CONFIG.branchShrink, depth);
      this.maxOpacity = rand(CONFIG.beamMinOpacity, CONFIG.beamMaxOpacity) * Math.pow(CONFIG.branchShrink, depth);
      this.speed = rand(CONFIG.beamMinSpeed, CONFIG.beamMaxSpeed) * Math.pow(CONFIG.branchShrink, depth);
      this.glow = CONFIG.glowBlur * Math.pow(CONFIG.branchShrink, depth);

      // Vida
      this.life = rand(CONFIG.beamMinLife, CONFIG.beamMaxLife) * Math.pow(CONFIG.branchShrink, depth);
      this.age = 0;       // ms
      this.opacity = 0;   // animado por fade-in/out

      // Historico de pontos (para desenhar o traco como bezier)
      this.points = [{ x: this.x, y: this.y }];

      // Controle de curva suave: angulo deriva lentamente (orgânico)
      this.angleVel = rand(-0.004, 0.004);

      // Flag de ramificacao (gera Beam filho em algum momento da vida)
      this.canBranch = depth < CONFIG.branchMaxDepth && Math.random() < CONFIG.branchChance;
      this.branchSpawned = false;
    }

    update(dt) {
      this.age += dt;

      // Fade-in no inicio, fade-out no fim (suave, sem corte)
      const fadeIn = CONFIG.fadeMs;
      const fadeOut = CONFIG.fadeMs;
      if (this.age < fadeIn) {
        this.opacity = (this.age / fadeIn) * this.maxOpacity;
      } else if (this.age > this.life - fadeOut) {
        const t = (this.life - this.age) / fadeOut;
        this.opacity = Math.max(0, t) * this.maxOpacity;
      } else {
        this.opacity = this.maxOpacity;
      }

      // Movimento: avanca na direcao atual, com leve drift do angulo
      this.angle += this.angleVel;
      const vx = Math.cos(this.angle) * this.speed * (dt / 16.67); // normalizado a 60fps
      const vy = Math.sin(this.angle) * this.speed * (dt / 16.67);
      this.x += vx;
      this.y += vy;
      this.points.push({ x: this.x, y: this.y });

      // Limita o traco: os feixes tem cauda finita (nao cresce infinito)
      const maxPoints = this.depth === 0 ? 70 : 40;
      if (this.points.length > maxPoints) this.points.shift();

      // Ramificacao: gera um filho em algum momento do meio da vida
      if (this.canBranch && !this.branchSpawned && this.age > this.life * 0.35) {
        this.branchSpawned = true;
        if (Beams.length < CONFIG.maxBeams) {
          const child = new Beam(this.depth + 1);
          child.x = this.x; child.y = this.y;
          child.angle = this.angle + rand(-1.0, 1.0);
          child.points = [{ x: child.x, y: child.y }];
          Beams.push(child);
        }
      }
    }

    isDead() {
      // Morre quando a vida acaba OU saiu muito fora da tela
      if (this.age >= this.life) return true;
      const m = 200;
      if (this.x < -m || this.x > W + m || this.y < -m || this.y > H + m) {
        // So considera morto se tambem esta em fade-out (evita matar feixe que acabou de nascer na borda)
        return this.age > CONFIG.fadeMs;
      }
      return false;
    }

    draw(ctx) {
      if (this.opacity <= 0.001 || this.points.length < 2) return;

      ctx.save();
      ctx.globalAlpha = this.opacity;
      ctx.strokeStyle = this.color;
      ctx.lineWidth = this.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.shadowColor = this.color;
      ctx.shadowBlur = this.glow;

      // Desenha o traco como poligono suave (quadratic curve through points)
      ctx.beginPath();
      ctx.moveTo(this.points[0].x, this.points[0].y);
      for (let i = 1; i < this.points.length - 1; i++) {
        const cur = this.points[i];
        const nxt = this.points[i + 1];
        const mx = (cur.x + nxt.x) / 2;
        const my = (cur.y + nxt.y) / 2;
        ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
      }
      //ultimo ponto
      const last = this.points[this.points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();

      // Brilho "cabeça" do feixe (ponto mais brilhante na ponta)
      if (this.opacity > this.maxOpacity * 0.5) {
        ctx.beginPath();
        ctx.fillStyle = this.color;
        ctx.shadowBlur = this.glow * 1.8;
        ctx.arc(last.x, last.y, this.width * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // === ESTADO GLOBAL DOS FEIXES ===
  const Beams = [];
  let lastSpawn = 0;
  let lastFrame = performance.now();
  let running = true;

  // Pausa quando aba ociosa (economia de CPU/bateria em mobile)
  document.addEventListener("visibilitychange", () => {
    running = !document.hidden;
    if (running) {
      lastFrame = performance.now(); // evita dt gigante ao voltar
      requestAnimationFrame(loop);
    }
  });

  function spawnBeam() {
    if (Beams.length >= CONFIG.maxBeams) return;
    Beams.push(new Beam(0));
  }

  function loop(now) {
    if (!running) return;
    const dt = Math.min(now - lastFrame, 33); // cap 33ms (~30fps min) p/ nao saltar
    lastFrame = now;

    // Spawn periódico
    if (now - lastSpawn > CONFIG.spawnIntervalMs) {
      spawnBeam();
      lastSpawn = now;
    }

    // Limpa com fade sutil — efeito "rastro" leve no fundo escuro
    // (semi-transparent black overlay a cada frame deixa a cauda mais natural)
    ctx.fillStyle = "rgba(10, 10, 11, 0.18)"; // bg-luxe-bg #0a0a0b com 18% alpha
    ctx.fillRect(0, 0, W, H);

    // Update + draw de cada feixe
    for (let i = Beams.length - 1; i >= 0; i--) {
      const b = Beams[i];
      b.update(dt);
      b.draw(ctx);
      if (b.isDead()) Beams.splice(i, 1);
    }

    requestAnimationFrame(loop);
  }

  // === INIT ===
  resize();
  // Primeiro spawn imediato para nao comecar com tela "vazia"
  spawnBeam();
  setTimeout(spawnBeam, 600);
  setTimeout(spawnBeam, 1400);
  requestAnimationFrame(loop);

  console.log("[bgCanvas] feixes dourados iniciados | maxBeams:", CONFIG.maxBeams, "| spawnInterval:", CONFIG.spawnIntervalMs + "ms");
})();

