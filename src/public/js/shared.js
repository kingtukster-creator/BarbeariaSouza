// =============================================================
// shared.js - utilitarios DOM compartilhados entre auth.js e app.js
// Deve ser carregado ANTES de ambos. Anexa ao escopo global (window).
// =============================================================
"use strict";

window.$  = (s, r = document) => r.querySelector(s);
window.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));

window.escapeHtml = function (s) {
  // CORRECAO DE XSS (B9): antes deste fix, o mapa era no-op para & < > "
  // ('&': '&', '<': '<', '>': '>', '"': '"') — nenhum caractere era escapado,
  // permitindo injecao de HTML/JS no admin (client_name="<script>..." caia
  // direto no innerHTML da tabela). Agora escapamos todos os 5 caracteres
  // perigosos conforme OWASP (HTML entity encoding).
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s ?? '').replace(/[&<>"']/g, (c) => map[c]);
};

window.maskPhone = function (value) {
  // Padrao brasileiro: (DDD) NNNNN-NNNN (celular, 11 digitos) ou (DDD) NNNN-NNNN (fixo, 10).
  // Apenas digitos, limita em 11. Sem o "+" de prefixo internacional.
  let d = String(value || "").replace(/\D/g, "").slice(0, 11);
  if (d.length > 10) return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`;
  if (d.length > 6)  return `(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`;
  if (d.length > 2)  return `(${d.slice(0,2)}) ${d.slice(2)}`;
  if (d.length > 0)  return `(${d.slice(0,2)}`;
  return d;
};

window.fmtDateBR = (iso) => {
  // VERSAO SEM FUSO: extrai DD/MM/YYYY direto do ISO para evitar conversao
  // de timezone do navegador/servidor. Se o iso vier "2026-09-15T12:15:00.000Z"
  // retornamos "15/09/2026" (e nao "15/09/2026" ja em horario de Brasilia).
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  // fallback antigo (caso venha Date ja serializado em outro formato)
  return new Date(iso).toLocaleDateString("pt-BR", { day:"2-digit", month:"2-digit", year:"numeric" });
};
window.fmtTimeBR = (iso) => {
  // Extrai HH:MM direto do ISO (sem conversao de timezone).
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/T(\d{2}):(\d{2})/);
  if (m) return `${m[1]}:${m[2]}`;
  return new Date(iso).toLocaleTimeString("pt-BR", { hour:"2-digit", minute:"2-digit", hour12:false });
};

// Constante API compartilhada para evitar redeclaracao entre auth.js e app.js
window.API = "/api/v1";

// ============================================================
// Sistema de toast (notificacoes nao-obstrutivas)
// Uso: window.toast.success("msg") | .error("msg") | .info("msg")
// ============================================================
window.toast = (function () {
  function ensureContainer() {
    let c = document.getElementById("toastContainer");
    if (!c) {
      c = document.createElement("div");
      c.id = "toastContainer";
      c.setAttribute("role", "status");
      c.setAttribute("aria-live", "polite");
      c.style.cssText = "position:fixed;top:1rem;right:1rem;z-index:9999;display:flex;flex-direction:column;gap:.5rem;max-width:90vw;width:22rem;pointer-events:none";
      document.body.appendChild(c);
    }
    return c;
  }
  function show(message, type) {
    const c = ensureContainer();
    const colors = {
      success: "#34d399",
      error: "#f87171",
      info: "#d4af37"
    };
    const color = colors[type] || colors.info;
    const el = document.createElement("div");
    el.style.cssText =
      "pointer-events:auto;background:#1c1c20;border:1px solid " + color + ";color:#e8e8ec;" +
      "padding:.75rem 1rem;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.45);" +
      "font-size:.9rem;display:flex;align-items:flex-start;gap:.5rem;opacity:0;transform:translateX(120%);" +
      "transition:opacity .2s ease,transform .2s ease;";
    el.innerHTML =
      '<span style="color:' + color + ';font-weight:700;flex-shrink:0;">' +
      (type === "success" ? "\u2713" : type === "error" ? "\u26A0" : "i") +
      "</span><span>" + window.escapeHtml(message) + "</span>";
    c.appendChild(el);
    requestAnimationFrame(function () {
      el.style.opacity = "1";
      el.style.transform = "translateX(0)";
    });
    setTimeout(function () {
      el.style.opacity = "0";
      el.style.transform = "translateX(120%)";
      setTimeout(function () { el.remove(); }, 220);
    }, 3500);
  }
  return {
    success: function (m) { show(m, "success"); },
    error: function (m) { show(m, "error"); },
    info: function (m) { show(m, "info"); }
  };
})();

// ============================================================
// Fallback de imagens: se uma <img> com [data-fallback] falhar
// ao carregar, substitui por um monograma dourado. Evita o
// onerror inline (que quebra o parser HTML por causa das aspas).
// ============================================================
window.addEventListener("error", function (e) {
  const img = e.target;
  if (img && img.tagName === "IMG" && img.dataset && img.dataset.fallback) {
    const fb = img.dataset.fallback || "";
    const holder = document.createElement("div");
    holder.className = "w-full h-full flex items-center justify-center font-display font-bold text-luxe-gold";
    holder.style.fontSize = "0.85rem";
    holder.textContent = fb;
    if (img.parentElement) img.parentElement.replaceChild(holder, img);
  }
}, true);

// ============================================================
// Forca de senha (0-100) + regras minimas
// Retorna { score, label, checks }
// ============================================================
window.passwordStrength = function (pwd) {
  pwd = pwd || "";
  const checks = {
    length:   pwd.length >= 8,
    lower:    /[a-z]/.test(pwd),
    upper:    /[A-Z]/.test(pwd),
    number:   /\d/.test(pwd),
    special:  /[^A-Za-z0-9]/.test(pwd)
  };
  let score = 0;
  if (pwd.length >= 8) score += 25;
  if (pwd.length >= 12) score += 10;
  if (checks.lower) score += 15;
  if (checks.upper) score += 20;
  if (checks.number) score += 15;
  if (checks.special) score += 15;
  if (score > 100) score = 100;
  const label =
    score < 30 ? "Fraca" :
    score < 60 ? "Media" :
    score < 85 ? "Boa" : "Forte";
  return { score: score, label: label, checks: checks };
};

// ============================================================
// AuthHelper: gerencia access/refresh tokens com auto-refresh.
// Suporta dois contextos com storage independentes:
//   - "client": localStorage (persistente entre sessoes)
//   - "admin":  sessionStorage (renovado por janela)
// Uso:
//   const auth = window.createAuth("client");
//   await auth.login(email, password);
//   const res = await auth.fetch("/client/me"); // refresh automatico em 401
//   auth.logout();
// ============================================================
window.createAuth = function (kind) {
  kind = kind || "client";
  const storage = kind === "admin" ? sessionStorage : localStorage;
  const ACCESS_KEY = (kind === "admin" ? "bb_access" : "bs_client_access");
  const REFRESH_KEY = (kind === "admin" ? "bb_refresh" : "bs_client_refresh");
  const USER_KEY = (kind === "admin" ? "bb_user" : "bs_client_user");

  function getAccess() { return storage.getItem(ACCESS_KEY) || ""; }
  function getRefresh() { return storage.getItem(REFRESH_KEY) || ""; }
  function getUser() { try { return JSON.parse(storage.getItem(USER_KEY) || "null"); } catch { return null; } }
  function setSession(access, refresh, user) {
    storage.setItem(ACCESS_KEY, access);
    storage.setItem(REFRESH_KEY, refresh);
    storage.setItem(USER_KEY, JSON.stringify(user || {}));
  }
  function clearSession() {
    storage.removeItem(ACCESS_KEY);
    storage.removeItem(REFRESH_KEY);
    storage.removeItem(USER_KEY);
  }
  function authHeaders(extra) {
    const t = getAccess();
    return Object.assign(
      { "Content-Type": "application/json", Accept: "application/json" },
      t ? { Authorization: "Bearer " + t } : {},
      extra || {}
    );
  }

  let refreshing = null; // promise em andamento (evita refresh concorrente)

  function doRefresh() {
    if (refreshing) return refreshing;
    const refresh = getRefresh();
    if (!refresh) return Promise.reject(new Error("sem refresh token"));
    const endpoint = kind === "admin" ? "/auth/refresh" : "/client/refresh";
    refreshing = fetch(window.API + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refresh_token: refresh })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data.success) throw new Error(data.message || "refresh falhou");
        setSession(data.data.access_token, data.data.refresh_token, data.data.user || data.data.client || getUser() || {});
        return data.data;
      });
    }).finally(function () { refreshing = null; });
    return refreshing;
  }

  // fetch com auto-refresh: em 401 tenta refresh e refaz 1 vez.
  async function authFetch(path, options) {
    options = options || {};
    const res = await fetch(path, Object.assign({}, options, { headers: authHeaders(options.headers || {}) }));
    if (res.status !== 401) return res;
    // 401 -> tenta refresh uma vez
    try {
      await doRefresh();
    } catch (e) {
      clearSession();
      throw Object.assign(new Error("Sessao expirada"), { status: 401, sessionExpired: true });
    }
    return fetch(path, Object.assign({}, options, { headers: authHeaders(options.headers || {}) }));
  }

  return {
    kind: kind,
    getAccess: getAccess,
    getRefresh: getRefresh,
    getUser: getUser,
    setSession: setSession,
    clearSession: clearSession,
    authHeaders: authHeaders,
    fetch: authFetch,
    refresh: doRefresh
  };
};
