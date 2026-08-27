// =============================================================
// Auth.js - Login/Cadastro e area "Meus Agendamentos" do cliente
// Barbearia Souza. Token JWT guardado em localStorage.
// Assume que shared.js foi carregado antes deste script.
// IIFE para isolar as consts e nao colidir com app.js.
// =============================================================
(function () {
  "use strict";

  const API = window.API;
  const ACCESS_KEY      = "bs_client_access";
  const REFRESH_KEY     = "bs_client_refresh";
  const CLIENT_USER_KEY = "bs_client_user";
  const $  = window.$;
  const $$ = window.$$;
  const escapeHtml = window.escapeHtml;
  const maskPhone  = window.maskPhone;
  const fmtDate    = window.fmtDateBR;
  const fmtTime    = window.fmtTimeBR;

  let _clientRefreshing = null;
  function refreshClientAccess() {
    if (_clientRefreshing) return _clientRefreshing;
    const refresh = localStorage.getItem(REFRESH_KEY);
    if (!refresh) return Promise.reject(new Error("sem refresh token"));
    _clientRefreshing = fetch(API + "/client/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refresh_token: refresh })
    }).then((r) => r.json()).then((data) => {
      if (!data.success) throw new Error(data.message || "refresh falhou");
      localStorage.setItem(ACCESS_KEY, data.data.access_token);
      localStorage.setItem(REFRESH_KEY, data.data.refresh_token);
      localStorage.setItem(CLIENT_USER_KEY, JSON.stringify(data.data.client || getClientUser() || {}));
      return data.data.access_token;
    }).finally(() => { _clientRefreshing = null; });
    return _clientRefreshing;
  }

  function getClientAccess() { return localStorage.getItem(ACCESS_KEY) || ""; }
  function getClientUser() {
    try { return JSON.parse(localStorage.getItem(CLIENT_USER_KEY) || "null"); } catch { return null; }
  }
  function setClientSession(access, refresh, user) {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
    localStorage.setItem(CLIENT_USER_KEY, JSON.stringify(user));
  }
  function clearClientSession() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(CLIENT_USER_KEY);
  }
  function clientAuthHeaders(extra = {}) {
    const t = getClientAccess();
    return { "Content-Type": "application/json", Accept: "application/json", ...(t ? { Authorization: "Bearer " + t } : {}), ...extra };
  }
  // fetch com auto-refresh em 401 (uma vez)
  async function clientAuthFetch(path, options) {
    options = options || {};
    const res = await fetch(path, Object.assign({}, options, { headers: Object.assign({}, clientAuthHeaders(options.headers || {})) }));
    if (res.status !== 401) return res;
    try { await refreshClientAccess(); }
    catch (e) { clearClientSession(); throw Object.assign(new Error("Sessao expirada"), { status: 401, sessionExpired: true }); }
    return fetch(path, Object.assign({}, options, { headers: Object.assign({}, clientAuthHeaders(options.headers || {})) }));
  }

  function syncUI() {
    const user = getClientUser();
    const openBtn = $("#openAuthBtn");
    const userMenu = $("#userMenu");
    const welcomeBanner = $("#welcomeBanner");
    if (user) {
      // Logado: mostra menu dropdown, esconde botao de entrada e banner de boas-vindas
      if (openBtn) openBtn.classList.add("hidden");
      if (userMenu) userMenu.classList.remove("hidden");
      if (welcomeBanner) welcomeBanner.classList.add("hidden");
      const nm = $("#userName");
      if (nm) nm.textContent = "Olá, " + (user.name ? user.name.split(" ")[0] : user.email);
      const av = $("#userAvatar");
      if (av) {
        const initials = String(user.name || user.email || "?")
          .split(" ").map(p => p[0]).slice(0, 1).join("").toUpperCase();
        av.textContent = initials;
      }
      const em = $("#userMenuEmail");
      if (em) em.textContent = user.email || "";
      const apptName = document.getElementById("clientName");
      const apptPhone = document.getElementById("clientPhone");
      if (apptName && user.name && !apptName.value) apptName.value = user.name;
      if (apptPhone && user.phone && !apptPhone.value) apptPhone.value = user.phone;
    } else {
      // Nao logado: mostra botao Entrar e banner de boas-vindas, esconde menu
      if (openBtn) openBtn.classList.remove("hidden");
      if (userMenu) userMenu.classList.add("hidden");
      if (welcomeBanner) welcomeBanner.classList.remove("hidden");
      closeUserMenu();
    }
  }

  function openAuthModal(tab) { $("#authModal").classList.remove("hidden"); switchTab(tab || "login"); }
  function closeAuthModal() { $("#authModal").classList.add("hidden"); }
  function switchTab(tab) {
    const isLogin = tab === "login";
    $("#authTitle").textContent = isLogin ? "Entrar" : "Criar conta";
    $("#tabLogin").classList.toggle("tab-active", isLogin);
    $("#tabLogin").classList.toggle("tab-inactive", !isLogin);
    $("#tabRegister").classList.toggle("tab-active", !isLogin);
    $("#tabRegister").classList.toggle("tab-inactive", isLogin);
    $("#loginForm").classList.toggle("hidden", !isLogin);
    $("#registerForm").classList.toggle("hidden", isLogin);
  }

  $("#openAuthBtn").addEventListener("click", () => openAuthModal("login"));
  $("#welcomeRegisterBtn").addEventListener("click", () => openAuthModal("register"));
  $("#closeAuthModal").addEventListener("click", closeAuthModal);
  $("#tabLogin").addEventListener("click", () => switchTab("login"));
  $("#tabRegister").addEventListener("click", () => switchTab("register"));
  $("#authModal").addEventListener("click", (e) => { if (e.target.id === "authModal") closeAuthModal(); });
  $("#regPhone").addEventListener("input", (e) => { e.target.value = maskPhone(e.target.value); });

  // --- Dropdown do menu do usuario (Abrir/Fchar + fechar ao clicar fora) ---
  function openUserMenu() { $("#userMenuDropdown").classList.remove("hidden"); }
  function closeUserMenu() { const d = $("#userMenuDropdown"); if (d) d.classList.add("hidden"); }
  function toggleUserMenu() { $("#userMenuDropdown").classList.toggle("hidden"); }
  $("#userMenuToggle").addEventListener("click", (e) => { e.stopPropagation(); toggleUserMenu(); });
  document.addEventListener("click", (e) => {
    const menu = $("#userMenu");
    if (menu && !menu.contains(e.target)) closeUserMenu();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeUserMenu(); });

  // Medidor de forca de senha em tempo real
  const regPwdEl = $("#regPassword");
  const pwdStrWrap = $("#pwdStrength");
  const pwdFill = $("#pwdStrengthFill");
  const pwdLabel = $("#pwdStrengthLabel");
  const pwdChecks = $("#pwdChecks");
  regPwdEl.addEventListener("input", () => {
    const v = regPwdEl.value;
    if (!v) { pwdStrWrap.classList.add("hidden"); return; }
    pwdStrWrap.classList.remove("hidden");
    const st = window.passwordStrength(v);
    const pctCls = st.score < 30 ? "fraca" : st.score < 60 ? "media" : st.score < 85 ? "boa" : "forte";
    pwdFill.style.width = st.score + "%";
    pwdFill.className = "pwd-strength-fill " + pctCls;
    pwdLabel.textContent = st.label + " (" + st.score + "%)";
    pwdChecks.querySelectorAll(".pwd-check").forEach((span) => {
      const k = span.dataset.check;
      span.classList.toggle("ok", !!(st.checks && st.checks[k]));
    });
  });

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#loginFormError");
    errEl.classList.add("hidden");
    const email = $("#loginEmail").value.trim();
    const password = $("#loginPassword").value;
    if (!email || !password) { errEl.textContent = "Preencha email e senha."; errEl.classList.remove("hidden"); return; }
    try {
      const res = await fetch(API + "/client/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Falha no login");
      setClientSession(data.data.access_token, data.data.refresh_token, data.data.client);
      closeAuthModal();
      syncUI();
      loadMyAppointments();
    } catch (err) {
      errEl.textContent = err.message; errEl.classList.remove("hidden");
    }
  });

  $("#registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#registerFormError");
    errEl.classList.add("hidden");
    const name = $("#regName").value.trim();
    const email = $("#regEmail").value.trim();
    const phone = $("#regPhone").value.trim();
    const password = $("#regPassword").value;
    if (!name || !email || !password) {
      errEl.textContent = "Preencha nome, email e senha."; errEl.classList.remove("hidden"); return;
    }
    const st = window.passwordStrength(password);
    if (!(st.checks.length && st.checks.upper && st.checks.lower && st.checks.number && st.checks.special)) {
      errEl.textContent = "Senha fraca. Use no minimo 8 caracteres, com maiuscula, minuscula, numero e um simbolo."; errEl.classList.remove("hidden"); return;
    }
    try {
      const res = await fetch(API + "/client/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, phone: phone || undefined, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Falha no cadastro");
      setClientSession(data.data.access_token, data.data.refresh_token, data.data.client);
      closeAuthModal();
      syncUI();
      loadMyAppointments();
    } catch (err) {
      errEl.textContent = err.message; errEl.classList.remove("hidden");
    }
  });

  $("#logoutBtn").addEventListener("click", () => {
    clearClientSession();
    closeUserMenu();
    syncUI();
    // Para o SSE ao deslogar (evita memory leak + loop de 401 com token expirado)
    stopClientSSE();
    const n = document.getElementById("clientName");
    const p = document.getElementById("clientPhone");
    if (n) n.value = ""; if (p) p.value = "";
    const sec = $("#myAppointments");
    if (sec) sec.classList.add("hidden");
  });

  function showMyAppointments() {
    const sec = $("#myAppointments");
    if (sec) { sec.classList.remove("hidden"); sec.scrollIntoView({ behavior: "smooth" }); }
    loadMyAppointments();
    // Inicia SSE ao mostrar a area (se nao estava rodando ainda)
    startClientSSEWithFreshToken();
  }
  $("#myApptsMenuBtn").addEventListener("click", () => { closeUserMenu(); showMyAppointments(); });
  // Botao "Atualizar" removido do HTML — agora atualiza em tempo real via SSE.
  // Mantemos um listener legacy caso #refreshMyAppts ainda exista em cache do navegador.
  const refreshBtnLegacy = $("#refreshMyAppts");
  if (refreshBtnLegacy) refreshBtnLegacy.addEventListener("click", loadMyAppointments);

  // =============================================================
  // MODAL DE CONFIGURACOES (telefone + senha)
  // =============================================================
  function openSettingsModal() {
    const user = getClientUser();
    const phoneInput = $("#settingsPhone");
    if (phoneInput && user) phoneInput.value = user.phone || "";
    $("#settingsModal").classList.remove("hidden");
    $("#phoneFormError").classList.add("hidden");
    $("#phoneFormOk").classList.add("hidden");
    $("#passwordFormError").classList.add("hidden");
    $("#passwordFormOk").classList.add("hidden");
    $("#pwdStrengthSettings").classList.add("hidden");
    $("#settingsModal").querySelectorAll("form").forEach(f => f.reset());
    if (phoneInput && user) phoneInput.value = user.phone || "";
    closeUserMenu();
  }
  function closeSettingsModal() { $("#settingsModal").classList.add("hidden"); }
  $("#settingsBtn").addEventListener("click", openSettingsModal);
  $("#closeSettingsModal").addEventListener("click", closeSettingsModal);
  $("#settingsModal").addEventListener("click", (e) => { if (e.target.id === "settingsModal") closeSettingsModal(); });
  $("#settingsPhone").addEventListener("input", (e) => { e.target.value = maskPhone(e.target.value); });

  // Medidor de forca da senha no modal de configuracoes
  const newPwdEl = $("#newPassword");
  const pwdStrWrapS = $("#pwdStrengthSettings");
  const pwdFillS = $("#pwdStrengthSettingsFill");
  const pwdLabelS = $("#pwdStrengthSettingsLabel");
  newPwdEl.addEventListener("input", () => {
    const v = newPwdEl.value;
    if (!v) { pwdStrWrapS.classList.add("hidden"); return; }
    pwdStrWrapS.classList.remove("hidden");
    const st = window.passwordStrength(v);
    const pctCls = st.score < 30 ? "fraca" : st.score < 60 ? "media" : st.score < 85 ? "boa" : "forte";
    pwdFillS.style.width = st.score + "%";
    pwdFillS.className = "pwd-strength-fill " + pctCls;
    pwdLabelS.textContent = st.label + " (" + st.score + "%)";
  });

  // PUT telefone
  $("#phoneForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#phoneFormError");
    const okEl = $("#phoneFormOk");
    errEl.classList.add("hidden"); okEl.classList.add("hidden");
    const phone = $("#settingsPhone").value.trim();
    if (!phone || phone.replace(/\D/g, "").length < 8) {
      errEl.textContent = "Telefone invalido."; errEl.classList.remove("hidden"); return;
    }
    const btn = $("#savePhoneBtn");
    btn.disabled = true; btn.textContent = "Salvando...";
    try {
      const res = await clientAuthFetch(API + "/client/phone", {
        method: "PUT",
        body: JSON.stringify({ phone })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Erro ao atualizar telefone");
      const user = getClientUser() || {};
      user.phone = data.data.phone;
      localStorage.setItem(CLIENT_USER_KEY, JSON.stringify(user));
      okEl.textContent = "Telefone atualizado com sucesso."; okEl.classList.remove("hidden");
      const apptPhone = document.getElementById("clientPhone");
      if (apptPhone) apptPhone.value = data.data.phone || "";
      syncUI();
      toast.success("Telefone atualizado!");
    } catch (err) {
      if (err && err.sessionExpired) { syncUI(); errEl.textContent = "Sessao expirada. Faca login novamente."; }
      else errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false; btn.textContent = "Salvar Telefone";
    }
  });

  // PUT senha
  $("#passwordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#passwordFormError");
    const okEl = $("#passwordFormOk");
    errEl.classList.add("hidden"); okEl.classList.add("hidden");
    const current = $("#currentPassword").value;
    const next = $("#newPassword").value;
    const confirm = $("#confirmPassword").value;
    if (!current) { errEl.textContent = "Informe sua senha atual."; errEl.classList.remove("hidden"); return; }
    const st = window.passwordStrength(next);
    if (!(st.checks.length && st.checks.upper && st.checks.lower && st.checks.number && st.checks.special)) {
      errEl.textContent = "Nova senha fraca. Use no minimo 8 caracteres, com maiuscula, minuscula, numero e um simbolo."; errEl.classList.remove("hidden"); return;
    }
    if (next !== confirm) { errEl.textContent = "A confirmacao nao confere com a nova senha."; errEl.classList.remove("hidden"); return; }
    if (next === current) { errEl.textContent = "A nova senha deve ser diferente da atual."; errEl.classList.remove("hidden"); return; }
    const btn = $("#savePasswordBtn");
    btn.disabled = true; btn.textContent = "Atualizando...";
    try {
      const res = await clientAuthFetch(API + "/client/password", {
        method: "PUT",
        body: JSON.stringify({ current_password: current, new_password: next })
      });
      let data = {};
      try { data = await res.json(); } catch {}
      if (!res.ok || !data.success) throw new Error(data.message || "Erro ao atualizar senha");
      okEl.textContent = "Senha atualizada com sucesso."; okEl.classList.remove("hidden");
      $("#passwordForm").reset();
      pwdStrWrapS.classList.add("hidden");
      toast.success("Senha atualizada!");
    } catch (err) {
      if (err && err.sessionExpired) { syncUI(); errEl.textContent = "Sessao expirada. Faca login novamente."; }
      else errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false; btn.textContent = "Atualizar Senha";
    }
  });

  // =============================================================
  // Traducao visual de status para "Badges" amigaveis ao cliente.
  //
  // CORRECAO DE LOGICA: para IN_PERSON, o `status` e a fonte da verdade
  // (admin confirmou/concluiu/cancelou o agendamento). O payment_status
  // fica PENDING ate o cliente pagar fisicamente no salao (nao muda sozinho).
  // Antes: status="confirmed" => "Pago no Salao" (ERRADO). Agora: status=
  // "confirmed" => "Agendamento Confirmado" (correto — cliente paga na hora).
  //
  // Regras de mapeamento (cruzando status × payment_method × payment_status):
  //   - status=cancelled              (qualquer)         => "Cancelado"        (vermelho)
  //   - status=completed              (qualquer)         => "Concluído"         (dourado)
  //   - payment_status=REFUNDED       (qualquer)         => "Reembolsado"       (cinza)
  //   - ONLINE + payment_status=PAID                     => "Confirmado (Pago)" (verde brilhante) — Pix pago = agendamento confirmado
  //   - ONLINE + payment_status=PENDING (status=draft filtrado) => "Aguardando Pagamento" (alaranjado)
  //   - IN_PERSON + status=confirmed                     => "Agendamento Confirmado" (verde) — admin confirmou, paga no salao
  //   - IN_PERSON + status=pending                       => "Pendente (Pagar no Salão)" (âmbar) — admin ainda nao confirmou
  // O cliente NUNCA ve termos tecnicos em ingles (DRAFT, PENDING, PAID, etc).
  // =============================================================
  function appointmentBadge(a) {
    // Cancelado tem prioridade visual
    if (a.status === "cancelled") {
      return '<span class="badge badge-cancelled"><span class="badge-dot"></span>Cancelado</span>';
    }
    // Concluido (atendimento finalizado pelo barbeiro)
    if (a.status === "completed") {
      return '<span class="badge badge-completed"><span class="badge-dot"></span>Concluído</span>';
    }
    // Reembolsado (qualquer metodo)
    if (a.payment_status === "REFUNDED") {
      return '<span class="badge badge-refunded"><span class="badge-dot"></span>Reembolsado</span>';
    }
    // ONLINE (Pix no site) — payment_status e a fonte da verdade aqui
    if (a.payment_method === "ONLINE") {
      if (a.payment_status === "PAID") {
        // Pix pago = agendamento confirmado automaticamente
        return '<span class="badge badge-paid"><span class="badge-dot"></span>Confirmado (Pago)</span>';
      }
      // Online PENDING = aguardando pagamento (status=draft ja foi filtrado na listagem)
      return '<span class="badge badge-waiting-payment"><span class="badge-dot"></span>Aguardando Pagamento</span>';
    }
    // IN_PERSON (pagar no salao) — status e a fonte da verdade aqui
    // (payment_status fica PENDING ate o cliente pagar fisicamente no salao;
    //  nao muda sozinho quando admin confirma — so muda quando admin marca "Concluido")
    if (a.payment_method === "IN_PERSON") {
      if (a.status === "confirmed") {
        // Admin confirmou o schedule; cliente paga na hora do atendimento
        return '<span class="badge badge-confirmed"><span class="badge-dot"></span>Agendamento Confirmado</span>';
      }
      // status=pending — admin ainda nao confirmou o horario
      return '<span class="badge badge-unpaid"><span class="badge-dot"></span>Pendente (Pagar no Salão)</span>';
    }
    // Fallback defensivo
    return '<span class="badge badge-pending"><span class="badge-dot"></span>Pendente</span>';
  }

  // Legacy: mantida por compatibilidade caso algum codigo antigo use.
  function statusBadge(status) {
    const map = {
      pending:   ["badge badge-pending",   "Pendente"],
      confirmed: ["badge badge-confirmed", "Confirmado"],
      completed: ["badge badge-completed", "Concluído"],
      cancelled: ["badge badge-cancelled", "Cancelado"]
    };
    const [cls, label] = map[status] || ["badge", status];
    return '<span class="' + cls + '"><span class="badge-dot"></span>' + label + '</span>';
  }

  // Cache dos agendamentos do cliente (para diff na re-renderizacao SSE).
  let myAppointmentsCache = [];
  let _myApptsLoadInFlight = false;
  let _myApptsSilentLoading = false;
  let _myApptsLoadInFlightSince = 0;

  // Hash simples dos agendamentos visiveis — so re-renderiza se mudou.
  function myApptsSignature() {
    return myAppointmentsCache.map(a =>
      a.id + "|" + a.status + "|" + a.payment_method + "|" + a.payment_status + "|" + a.start_time
    ).join("||");
  }

  async function loadMyAppointments() {
    const list = $("#myApptsList");
    const user = getClientUser();
    if (!user) { list.innerHTML = '<p class="text-luxe-muted text-sm">Voce precisa estar logado.</p>'; return; }

    // Anti-reentrancia: se um load ja esta rodando, pula.
    if (_myApptsLoadInFlight) return;
    _myApptsLoadInFlight = true;
    _myApptsLoadInFlightSince = Date.now();

    // Mostra "Carregando..." apenas na PRIMEIRA carga (quando cache esta vazio).
    // Em refresh silencioso (SSE), nao mostra para evitar flicker.
    if (myAppointmentsCache.length === 0) {
      list.innerHTML = '<p class="text-luxe-muted text-sm">Carregando...</p>';
    }
    try {
      const res = await clientAuthFetch(API + "/client/appointments");
      if (res.status === 401) {
        clearClientSession(); syncUI();
        list.innerHTML = '<p class="text-red-400 text-sm">Sessao expirada. Faca login novamente.</p>';
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Erro");
      let appts = data.data || [];
      // FILTRO: remove DRAFTs antigos/stale (cliente pagou nunca -> rascunho abandonado).
      // Cenario: cliente gerou QR mas fechou a aba sem pagar -> draft fica no banco.
      // Para o cliente, esses "rascunhos fantasmas" nao devem aparecer — so agendamentos
      // que ele efetivamente confirmou (pending/confirmed/completed/cancelled).
      const visibleAppts = appts.filter(a => a.status !== "draft");
      myAppointmentsCache = visibleAppts;
      renderMyAppointments(list);
    } catch (err) {
      if (err && err.sessionExpired) {
        syncUI();
        list.innerHTML = '<p class="text-red-400 text-sm">Sessao expirada. Faca login novamente.</p>';
        return;
      }
      list.innerHTML = '<p class="text-red-400 text-sm">' + escapeHtml(err.message) + '</p>';
    } finally {
      _myApptsLoadInFlight = false;
      _myApptsLoadInFlightSince = 0;
    }
  }
  window.loadMyAppointments = loadMyAppointments;

  // Renderiza a lista a partir do cache (dual-purpose: load inicial e refresh SSE).
  function renderMyAppointments(list) {
    if (!myAppointmentsCache.length) {
      list.innerHTML = '<p class="text-luxe-muted text-sm">Voce ainda nao possui agendamentos. Use o formulario acima para marcar.</p>';
      return;
    }
    list.innerHTML = myAppointmentsCache.map(function (a) {
      return '<div class="bg-luxe-card border border-luxe-border rounded-xl p-4 flex flex-col sm:flex-row gap-3 sm:items-center justify-between">'
        + '<div><p class="font-display text-lg text-luxe-gold">' + escapeHtml((a.service && a.service.title) || "-") + '</p>'
        + '<p class="text-xs text-luxe-muted">com ' + escapeHtml((a.barber && a.barber.name) || "-") + '</p></div>'
        + '<div class="text-sm"><p class="font-medium">' + fmtDate(a.start_time) + '</p>'
        + '<p class="text-xs text-luxe-muted">' + fmtTime(a.start_time) + ' - ' + fmtTime(a.end_time) + '</p></div>'
        + '<div>' + appointmentBadge(a) + '</div>'
        + '</div>';
    }).join("");
  }

  // "load silent": re-faz GET /client/appointments e compara com cache.
  // So re-renderiza se o hash mudou — evita flicker (preserva scroll e selecao).
  // Respeita o mesmo lock de loadMyAppointments para nao competir.
  async function silentRefreshMyAppts() {
    console.log("[client-sse] silentRefreshMyAppts() chamado");
    const now = Date.now();
    const stalled = _myApptsLoadInFlight && _myApptsLoadInFlightSince && (now - _myApptsLoadInFlightSince > 10000);
    if (stalled) {
      console.warn("[client-sse] _myApptsLoadInFlight travado ha >10s — forçando");
      _myApptsLoadInFlight = false;
      _myApptsSilentLoading = false;
    }
    if (_myApptsLoadInFlight || _myApptsSilentLoading) {
      console.log("[client-sse] silentRefreshMyAppts pulado (outro load em andamento)");
      return;
    }
    _myApptsSilentLoading = true;
    _myApptsLoadInFlight = true;
    _myApptsLoadInFlightSince = now;
    const beforeSignature = myApptsSignature();
    try {
      const res = await clientAuthFetch(API + "/client/appointments");
      if (res.status === 401) {
        clearClientSession(); syncUI();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "Erro");
      let appts = data.data || [];
      const visibleAppts = appts.filter(a => a.status !== "draft");
      myAppointmentsCache = visibleAppts;
      const afterSignature = myApptsSignature();
      console.log("[client-sse] signature mudou?", beforeSignature !== afterSignature);
      if (beforeSignature !== afterSignature) {
        const list = $("#myApptsList");
        if (list) renderMyAppointments(list);
        console.log("[client-sse] lista re-renderizada (sucesso)");
      } else {
        console.log("[client-sse] sem mudanca real — nao re-renderiza");
      }
    } catch (e) {
      console.warn("[client-sse] silentRefreshMyAppts falhou:", e.message);
    } finally {
      _myApptsSilentLoading = false;
      _myApptsLoadInFlight = false;
      _myApptsLoadInFlightSince = 0;
    }
  }
  window.silentRefreshMyAppts = silentRefreshMyAppts;

  // =============================================================
  // SSE (Server-Sent Events) para area "Meus Agendamentos" do cliente
  //
  // Conecta em GET /api/v1/client/stream?token=<JWT>. O backend
  // (realtime.ts) faz FILTRO por clientIdFilter: cliente so recebe
  // eventos dos SEUS agendamentos. Cenario principal:
  //   1. Cliente gera Pix e fica na tela esperando
  //   2. Webhook do Mercado Pago (futuro) confirma pagamento no backend
  //   3. promoteDraftToPending() dispara broadcast({type:"appointment:payment"})
  //   4. SSE entrega evento ao cliente
  //   5. Cliente faz silentRefreshMyAppts() -> badge muda de
  //      "Aguardando Pagamento" para "Confirmado (Pago)" automaticamente
  // =============================================================
  let _clientSSE = null;
  let _clientSseReconnectAttempts = 0;
  let _clientSseFallbackPolling = null;
  let _clientSse401RetryPending = false;

  function setClientLiveIndicator(live, mode) {
    const el = $("#clientLiveIndicator");
    if (!el) return;
    if (live) {
      el.classList.remove("hidden");
      el.classList.toggle("live-poll", false);
      el.classList.toggle("live-on", true);
      el.title = "Tempo real conectado";
    } else {
      el.classList.toggle("live-on", false);
      el.classList.toggle("live-poll", mode === "poll");
      el.title = mode === "poll" ? "Modo polling (30s)" : "Reconectando...";
    }
  }

  // Anti-token-expirado: valida o access token (15min) antes de abrir o
  // EventSource. Se prestes a expirar, refresh preemptivo.
  async function startClientSSEWithFreshToken() {
    const currentToken = getClientAccess();
    if (!currentToken) {
      console.warn("[client-sse] sem token — nao inicia SSE");
      return;
    }
    try {
      const payloadB64 = currentToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const payload = JSON.parse(atob(payloadB64));
      const nowSec = Math.floor(Date.now() / 1000);
      const secsToExpire = (payload.exp || 0) - nowSec;
      console.log("[client-sse] token expira em " + secsToExpire + "s");
      if (secsToExpire < 60) {
        console.log("[client-sse] refresh preemptivo (token < 60s)");
        try {
          await refreshClientAccess();
        } catch (e) {
          console.warn("[client-sse] refresh preemptivo falhou:", e.message);
        }
      }
    } catch (e) {
      console.warn("[client-sse] nao foi possivel decodificar JWT:", e.message);
    }
    startClientSSE();
  }

  function startClientSSE() {
    if (_clientSSE) { try { _clientSSE.close(); } catch {} _clientSSE = null; }
    if (_clientSseFallbackPolling) { clearInterval(_clientSseFallbackPolling); _clientSseFallbackPolling = null; }
    const token = getClientAccess();
    if (!token) {
      console.warn("[client-sse] sem token — nao inicia SSE");
      return;
    }
    console.log("[client-sse] iniciando conexao...");
    _connectClientSSEWithToken(token);
  }

  function _connectClientSSEWithToken(token) {
    const url = API + "/client/stream?token=" + encodeURIComponent(token);
    console.log("[client-sse] connect URL: " + url.replace(/token=[^&]+/, "token=***"));
    try {
      _clientSSE = new EventSource(url);
    } catch (e) {
      console.warn("[client-sse] EventSource nao suportado — fallback p/ polling:", e.message);
      startClientPollingFallback();
      return;
    }

    _clientSSE.onopen = () => {
      console.log("[client-sse] CONECTADO");
      _clientSseReconnectAttempts = 0;
      _clientSse401RetryPending = false;
      setClientLiveIndicator(true);
    };

    _clientSSE.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "hello") {
          console.log("[client-sse] hello:", data.message);
          return;
        }
        console.log("[client-sse] evento:", data.type, "appt:", data.appointmentId);
        // Re-renderiza SUAVE (preserva scroll) silenciosamente.
        silentRefreshMyAppts();
      } catch (e) {
        console.warn("[client-sse] falha ao parsear evento:", e.message);
      }
    };

    _clientSSE.onerror = () => {
      console.warn("[client-sse] erro | readyState:", _clientSSE?.readyState, "| tentativas:", _clientSseReconnectAttempts);
      setClientLiveIndicator(false);
      _clientSseReconnectAttempts++;

      if (!_clientSse401RetryPending && _clientSseReconnectAttempts <= 2) {
        _clientSse401RetryPending = true;
        console.log("[client-sse] refresh de token apos erro...");
        refreshClientAccess()
          .then((newToken) => {
            console.log("[client-sse] refresh OK — recriando EventSource");
            try { _clientSSE?.close(); } catch {}
            _clientSSE = null;
            _clientSse401RetryPending = false;
            _clientSseReconnectAttempts = 0;
            _connectClientSSEWithToken(newToken);
          })
          .catch((e) => {
            console.warn("[client-sse] refresh falhou:", e.message, "— sessao expirada");
            _clientSse401RetryPending = false;
            try { _clientSSE?.close(); } catch {}
            _clientSSE = null;
            clearClientSession();
            syncUI();
            const list = $("#myApptsList");
            if (list) list.innerHTML = '<p class="text-red-400 text-sm">Sessao expirada. Faca login novamente.</p>';
          });
        return;
      }

      if (_clientSseReconnectAttempts >= 5) {
        console.warn("[client-sse] 5 falhas — caindo p/ polling fallback");
        try { _clientSSE.close(); } catch {}
        _clientSSE = null;
        startClientPollingFallback();
      }
    };
  }

  function startClientPollingFallback() {
    if (_clientSseFallbackPolling) clearInterval(_clientSseFallbackPolling);
    setClientLiveIndicator(false, "poll");
    console.log("[client-sse] fallback: polling a cada 30s");
    _clientSseFallbackPolling = setInterval(() => {
      silentRefreshMyAppts();
    }, 30000);
  }

  // Para o SSE ao deslogar (evita memory leak + loop de 401).
  function stopClientSSE() {
    if (_clientSSE) { try { _clientSSE.close(); } catch {} _clientSSE = null; }
    if (_clientSseFallbackPolling) { clearInterval(_clientSseFallbackPolling); _clientSseFallbackPolling = null; }
    setClientLiveIndicator(false);
  }

  document.addEventListener("DOMContentLoaded", () => { syncUI(); });
})();
