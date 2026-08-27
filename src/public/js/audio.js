// =============================================================
// audio.js - AudioService (efeitos sonoros de UI / feedback)
// Gerencia pre carregamento, playback com anti-overlap e controle
// de mudo persistido em localStorage. Deve ser carregado ANTES de
// app.js (apos shared.js). Uso simples: window.audio.play("click").
//
// Politica de autoplay: browsers bloqueiam audio antes de uma
// interacao do usuario. Por isso NAO tocamos nada no load; o
// primeiro som so dispara quando o usuario clica (gesto valido),
// e dai em diante o audio ja esta desbloqueado.
// ============================================================
"use strict";

window.audio = (function () {
  // --- Mapa de sons: chave -> arquivo em /assets/sounds ---
  // Adicionar novos sons aqui. Os arquivos .mp3 ficam na pasta
  // public/assets/sounds (servida estaticamente pelo Express).
  const SOUNDS = {
    click:        "sound_click_subtle.mp3",   // clique seco de selecao (slots/Continuar)
    snip:         "sound_snip_shaver.mp3",     // tesoura/maquina (Confirmar Agendamento)
    success:      "sound_success_chime.mp3",  // sucesso do modal final
    back:         "sound_navigation_back.mp3" // clique grave (Voltar)
  };

  const LS_KEY = "bs_sound_muted"; // "1" = mutado, "0" = ativo (default)

  // --- Estado ---
  let muted = localStorage.getItem(LS_KEY) === "1";
  // Cache de elementos <audio> (pre carregados)
  const cache = {};
  // Track se o audio ja foi "desbloqueado" por gesto do usuario
  let unlocked = false;

  // Pre carrega todos os sons criando elementos <audio> ocultos.
  // Chamar no DOMContentLoaded para evitar atraso no primeiro play.
  function preload() {
    Object.keys(SOUNDS).forEach((key) => {
      if (cache[key]) return;
      const a = document.createElement("audio");
      a.preload = "auto";
      a.src = "/assets/sounds/" + SOUNDS[key];
      a.load(); // dica ao browser para buscar o arquivo agora
      cache[key] = a;
    });
  }

  // Desbloqueia o audio apos o primeiro gesto (alguns browsers
  // exigem). Chamado internamente no play(); exposto para testes.
  function unlock() {
    if (unlocked) return;
    unlocked = true;
  }

  // Toca um som pelo nome da chave. Se mutado, no-op.
  // Anti-overlap: para oaudio atual e reinicia do zero para que
  // cliques rapidos nao "atropelem" (overlap de varios play sobrepostos).
  function play(name) {
    if (muted) return;
    const a = cache[name];
    if (!a) {
      console.warn("[audio] som nao encontrado:", name);
      return;
    }
    try {
      a.pause();
      a.currentTime = 0;
      // resetPromise e ignorado: basta disparar; se bloqueado,
      // o browser silencia sem quebrar. Apos o 1o gesto fica estavel.
      const p = a.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => { /* autoplay bloqueado - ignorado */ });
      }
      unlock();
    } catch (e) {
      // falha silenciosa: som e feedback, nao critico
    }
  }

  // --- Controle de mudo ---
  function isMuted() { return muted; }

  function setMuted(value) {
    muted = !!value;
    localStorage.setItem(LS_KEY, muted ? "1" : "0");
    // Atualiza o botao de toggle, se existir na pagina
    syncToggleUI();
    // Emite evento para que outras paginas/componentes reajam
    window.dispatchEvent(new CustomEvent("audio:mute", { detail: { muted: muted } }));
  }

  function toggleMute() {
    setMuted(!muted);
    return muted;
  }

  // Sincroniza o estado visual de todos os botoes [data-audio-toggle]
  // (icone alto-falante / mudo). Idempotente.
  function syncToggleUI() {
    document.querySelectorAll("[data-audio-toggle]").forEach((btn) => {
      const onIcon = btn.querySelector("[data-audio-on]");
      const offIcon = btn.querySelector("[data-audio-off]");
      btn.setAttribute("aria-pressed", String(muted));
      btn.setAttribute("aria-label", muted ? "Ativar som" : "Silenciar");
      if (onIcon)  onIcon.classList.toggle("hidden", muted);
      if (offIcon) offIcon.classList.toggle("hidden", !muted);
    });
  }

  // Liga o clique de todos os botoes [data-audio-toggle] ao toggle.
  // Seguro chamar multiplas vezes (usa idempotencia por flag).
  let toggleBound = false;
  function bindToggles() {
    if (toggleBound) return;
    toggleBound = true;
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-audio-toggle]");
      if (!btn) return;
      e.preventDefault();
      toggleMute();
      // feedback de tela: titulo do botao
      btn.title = muted ? "Som desativado" : "Som ativado";
    });
  }

  // --- Auto init quando o DOM estiver pronto ---
  function init() {
    preload();
    bindToggles();
    syncToggleUI();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // API publica
  return {
    play: play,
    preload: preload,
    isMuted: isMuted,
    setMuted: setMuted,
    toggleMute: toggleMute,
    syncToggleUI: syncToggleUI,
    SOUNDS: SOUNDS
  };
})();
