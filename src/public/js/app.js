// =============================================================
// Cliente - Wizard de agendamento em 4 etapas (Barbearia Souza)
// ES6+ async/await, fetch para a API REST.
// IIFE para isolar as consts e nao colidir com auth.js.
// =============================================================
(function () {
"use strict";


// URL base da API (relativa, definida em shared.js). Permite deploy em
// qualquer hospedagem sem precisar mudar URLs hard-coded.
const API = window.API;
console.log("[init] Barbearia Souza - wizard carregado. API base:", API);

// Estado central do wizard
const state = {
  service: null,
  barber: null,
  date: null,          // "YYYY-MM-DD"
  slot: null,          // { time, start_time, end_time }
  payment_method: "IN_PERSON"  // "IN_PERSON" | "ONLINE"
};

// --- helpers DOM (vindo de shared.js) ---
const $  = window.$;
const $$ = window.$$;
const escapeHtml = window.escapeHtml;
const maskPhone = window.maskPhone;

// --- helpers format ---
const formatBRL = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
const formatDuration = (m) => {
  if (!m) return "";
  if (m % 60 === 0) return `${m / 60}h`;
  const h = Math.floor(m / 60), mm = m % 60;
  return h > 0 ? `${h}h${String(mm).padStart(2,"0")}` : `${mm}min`;
};

// Correcao de BUG DE FUSO: o backend retorna ISO com "Z" (UTC). Nao podemos
// usar new Date(iso).toLocaleString() pois o navegador converte para o
// timezone local (UTC-3 no Brasil) e subtrai 3 horas. Em vez disso, fazemos
// o parse "na mao" para extrair data e hora exatas da string ISO, que o
// backend ja monta no horario "local da barbearia".
const ptBRDate = (dateISO) => {
  // dateISO: "YYYY-MM-DD" -> "DD/MM/YYYY"
  if (!dateISO || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return "";
  const [y, m, d] = dateISO.split("-");
  return `${d}/${m}/${y}`;
};
const hhmmFromISO = (iso) => {
  // iso: "2026-09-15T12:15:00.000Z" -> "12:15"
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : "";
};
const dateHHMMFromISO = (iso, fallbackDateISO) => {
  // Se tenho ISO completo, extraio data e hora de la. Caso contrario uso fallback.
  if (iso && typeof iso === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) {
    const [datePart, timePart] = iso.split("T");
    return `${ptBRDate(datePart)} às ${timePart.slice(0, 5)}`;
  }
  if (fallbackDateISO) return `${ptBRDate(fallbackDateISO)} às —`;
  return "—";
};
// Formata usando o slot.time (string literal clicada no botao) + state.date.
const formatSlot = (dateISO, hhmm) => `${ptBRDate(dateISO)} às ${hhmm}`;

// --- API ---
async function apiGet(path) {
  const url = `${API}${path}`;
  let res;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch (e) {
    console.error("[apiGet] falha de conexao:", url, e);
    throw new Error("Falha de conexao com o servidor. Verifique se o backend esta rodando.");
  }
  let json;
  try {
    json = await res.json();
  } catch (e) {
    console.error("[apiGet] resposta nao-JSON:", res.status, await res.text().catch(() => ""));
    throw new Error(`Resposta invalida do servidor (HTTP ${res.status})`);
  }
  if (!res.ok || !json.success) {
    console.error("[apiGet] erro HTTP:", res.status, json);
    throw new Error(json.message || `Erro HTTP ${res.status}`);
  }
  if (!Array.isArray(json.data) || json.data.length === undefined) {
    // data pode ser array ou objeto; continua
  }
  return json.data;
}
async function apiPost(path, body) {
  const url = `${API}${path}`;
  // Se o cliente estiver logado, envia o token para vincular o client_id
  const clientToken = localStorage.getItem("bs_client_access");
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (clientToken) headers["Authorization"] = `Bearer ${clientToken}`;
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });
  } catch (e) {
    console.error("[apiPost] falha de conexao:", url, e);
    throw new Error("Falha de conexao com o servidor.");
  }
  let json;
  try { json = await res.json(); } catch (e) { json = {}; }
  if (!res.ok) console.error("[apiPost] erro:", res.status, json);
  return { ok: res.ok, status: res.status, ...(json || {}) };
}

// --- Navegacao do wizard ---
function showPanel(n) {
  $$(".step-panel").forEach(p => {
    const isActive = Number(p.dataset.panel) === n;
    const wasHidden = p.classList.contains("hidden");
    p.classList.toggle("hidden", !isActive);
    // Re-dispara a animacao de fade-in sempre que o painel fica visivel,
    // removendo e readicionando a classe (forca reflow) p/ troca suave.
    if (isActive && wasHidden) {
      p.classList.remove("fade-in");
      void p.offsetWidth; // force reflow p/ reiniciar a animacao CSS
      p.classList.add("fade-in");
    }
  });
  $$("#stepper .step-item").forEach((li) => {
    const s = Number(li.dataset.step);
    li.classList.toggle("active", s === n);
    li.classList.toggle("done", s < n);
  });

  // Pre-render do review ao entrar no passo 4
  if (n === 4) renderReview();

  // Ao voltar para o passo 3, recarregar slots se precisar
  if (n === 3 && state.barber && state.service && state.date) {
    loadSlots();
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function isStepReady(n) {
  if (n === 2) return !!state.service;
  if (n === 3) return !!state.barber;
  if (n === 4) return !!state.slot;
  return true;
}
function refreshNextButtons() {
  $$(".step-next").forEach(btn => {
    const target = Number(btn.dataset.next);
    btn.disabled = !isStepReady(target);
  });
}

// --- AudioService (efeitos sonoros de UI) ---
const audio = window.audio;
// Tocar um som se o servico existir (evita erro se audio.js falhar)
const sfx = (name) => { try { audio && audio.play(name); } catch {} };

// --- Helper de spinner (btn loading) ---
// Mostra/oculta um spinner SVG dentro de um botao preservando o texto.
const SPINNER_SVG = '<svg class="btn-spinner inline-block w-4 h-4 mr-2 align-[-2px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56" stroke-linecap="round"/></svg>';
function setLoading(btn, loading, originalText) {
  if (!btn) return;
  if (loading) {
    btn.dataset.originalText = originalText || btn.textContent;
    btn.disabled = true;
    btn.innerHTML = SPINNER_SVG + '<span>' + escapeHtml(btn.dataset.originalText) + '</span>';
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.originalText || originalText || btn.textContent;
  }
}

// Evento unico para navegar (delegacao)
document.addEventListener("click", (e) => {
  const next = e.target.closest(".step-next");
  const prev = e.target.closest(".step-prev");
  if (next && !next.disabled) {
    e.preventDefault();
    sfx("click"); // som de clique sutil ao avancar
    // Feedback de spinner breve durante a transicao do painel (~400ms)
    const txt = next.textContent;
    setLoading(next, true, txt);
    showPanel(Number(next.dataset.next));
    setTimeout(() => setLoading(next, false, txt), 420);
  }
  if (prev && !prev.disabled) {
    e.preventDefault();
    sfx("back"); // som mais grave ao voltar
    showPanel(Number(prev.dataset.prev));
  }
});

// --- STEP 1: servicos ---
async function loadServices() {
  const grid = $("#servicesGrid");
  if (!grid) { console.error("[loadServices] container #servicesGrid nao encontrado no DOM"); return; }
  grid.innerHTML = `<p class="text-luxe-muted text-sm col-span-full">Carregando servicos...</p>`;
  try {
    console.log("[loadServices] GET /api/v1/services");
    const services = await apiGet("/services");
    console.log("[loadServices] recebido:", Array.isArray(services) ? `${services.length} servico(s)` : services);
    grid.innerHTML = "";
    if (!services || !services.length) {
      console.warn("[loadServices] nenhum servico no banco. Rode: npm run seed");
      grid.innerHTML = `
        <div class="col-span-full text-center py-6">
          <p class="text-amber-400 text-sm mb-2">Nenhum servico cadastrado.</p>
          <p class="text-luxe-muted text-xs">Acesse o terminal e execute: <code class="text-luxe-gold">npm run seed</code></p>
        </div>`;
      return;
    }
    services.forEach(s => {
      const card = document.createElement("div");
      card.className = "option-card p-5";
      card.dataset.id = s.id;
      card.innerHTML = `
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h4 class="font-display text-lg text-luxe-text truncate">${escapeHtml(s.title)}</h4>
            <p class="text-xs text-luxe-muted mt-1">${escapeHtml(s.description || "")}</p>
          </div>
          <span class="text-luxe-gold font-bold text-lg whitespace-nowrap">${formatBRL(s.price)}</span>
        </div>
        <div class="flex items-center gap-2 mt-3 text-xs text-luxe-muted">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          ${formatDuration(s.duration_minutes)}
        </div>`;
      card.addEventListener("click", () => {
        $$("#servicesGrid .option-card").forEach(c => c.classList.remove("selected"));
        card.classList.add("selected");
        state.service = s;
        refreshNextButtons();
      });
      grid.appendChild(card);
    });
  } catch (err) {
    console.error("[loadServices] FALHA:", err);
    grid.innerHTML = `
      <div class="col-span-full text-center py-6">
        <p class="text-red-400 text-sm mb-2">Nao foi possivel carregar os servicos.</p>
        <p class="text-luxe-muted text-xs">Detalhe: ${escapeHtml(err.message)}</p>
        <p class="text-luxe-muted text-xs mt-2">Verifique se o servidor esta rodando (<code class="text-luxe-gold">npm run dev</code>) e se o banco foi populado (<code class="text-luxe-gold">npm run seed</code>).</p>
      </div>`;
  }
}

// --- STEP 2: barbeiros ---
async function loadBarbers() {
  const grid = $("#barbersGrid");
  if (!grid) { console.error("[loadBarbers] container #barbersGrid nao encontrado no DOM"); return; }
  grid.innerHTML = `<p class="text-luxe-muted text-sm col-span-full">Carregando profissionais...</p>`;
  try {
    console.log("[loadBarbers] GET /api/v1/barbers");
    const barbers = await apiGet("/barbers");
    console.log("[loadBarbers] recebido:", Array.isArray(barbers) ? `${barbers.length} barbeiro(s)` : barbers);
    grid.innerHTML = "";
    if (!barbers || !barbers.length) {
      console.warn("[loadBarbers] nenhum barbeiro no banco. Rode: npm run seed");
      grid.innerHTML = `<p class="text-amber-400 text-sm col-span-full">Nenhum barbeiro cadastrado. Rode <code class="text-luxe-gold">npm run seed</code>.</p>`;
      return;
    }
    barbers.forEach(b => {
      const card = document.createElement("div");
      card.className = "option-card p-5 text-center flex flex-col items-center";
      card.dataset.id = b.id;
      const initials = String(b.name || "").split(" ").map(p => p[0]).slice(0,2).join("").toUpperCase();
      const avatarBox = document.createElement("div");
      avatarBox.className = "w-20 h-20 rounded-full overflow-hidden border border-luxe-border mb-3";
      const placeholder = document.createElement("div");
      placeholder.className = "w-full h-full flex items-center justify-center text-lg font-bold text-luxe-gold bg-luxe-card";
      placeholder.textContent = initials;
      if (b.avatar_url) {
        const img = document.createElement("img");
        img.src = b.avatar_url;
        img.alt = b.name || "";
        img.className = "w-full h-full object-cover";
        img.addEventListener("error", function () {
          img.replaceWith(placeholder);
        });
        avatarBox.appendChild(img);
      } else {
        avatarBox.appendChild(placeholder);
      }
      card.appendChild(avatarBox);
      const nameEl = document.createElement("h4");
      nameEl.className = "font-display text-lg";
      nameEl.textContent = b.name || "";
      card.appendChild(nameEl);
      const specEl = document.createElement("p");
      specEl.className = "text-xs text-luxe-muted mt-1";
      specEl.textContent = b.specialty || "";
      card.appendChild(specEl);
      card.addEventListener("click", () => {
        $$("#barbersGrid .option-card").forEach(c => c.classList.remove("selected"));
        card.classList.add("selected");
        state.barber = b;
        refreshNextButtons();
        // Zerar slot selecionado pq mudou o barbeiro
        state.slot = null;
        renderSummary();
      });
      grid.appendChild(card);
    });
  } catch (err) {
    grid.innerHTML = `<p class="text-red-400 text-sm col-span-full">Falha ao carregar barbeiros: ${escapeHtml(err.message)}</p>`;
  }
}

// --- STEP 3: data ---
function todayISO() {
  const t = new Date();
  const pad = n => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`;
}
// Calc\u00e1 dia da semana (0=dom..6=sab) de uma data "YYYY-MM-DD" interpretada
// como horario LOCAL do navegador (o mesmo que o usuario ve ao clicar no input).
function weekDayOf(dateISO) {
  if (!dateISO) return -1;
  const d = new Date(`${dateISO}T00:00:00`);
  return d.getDay();
}
function updateBusinessHoursHint(dateISO) {
  const el = $("#businessHoursHint");
  if (!el) return;
  const wd = weekDayOf(dateISO);
  if (wd < 0) { el.textContent = "Selecione uma data"; return; }
  el.textContent = (wd === 0 || wd === 6)
    ? "Sábado e Domingo • 09h às 22h"
    : "Segunda a Sexta • 17h às 23h";
}

function initDatePicker() {
  const input = $("#dateInput");
  input.min = todayISO();
  input.value = state.date || todayISO();
  state.date = input.value;
  updateBusinessHoursHint(state.date);

  input.onchange = () => {
    state.date = input.value;
    state.slot = null;
    updateBusinessHoursHint(state.date);
    renderSummary();
    loadSlots();
    refreshNextButtons();
  };
}

async function loadSlots() {
  const slotsGrid = $("#slotsGrid");
  if (!state.date || !state.barber || !state.service) {
    slotsGrid.innerHTML = `<p class="text-luxe-muted text-sm col-span-full">Selecione data/servico/barbeiro.</p>`;
    return;
  }
  slotsGrid.innerHTML = `<p class="text-luxe-muted text-sm col-span-full">Carregando horarios...</p>`;
  refreshNextButtons();
  try {
    const slots = await apiGet(`/availability?barber_id=${encodeURIComponent(state.barber.id)}&service_id=${encodeURIComponent(state.service.id)}&date=${encodeURIComponent(state.date)}`);
    slotsGrid.innerHTML = "";
    if (!slots || !slots.length) {
      slotsGrid.innerHTML = `<p class="text-luxe-muted text-sm col-span-full">Nao ha horarios disponiveis para esta data.</p>`;
      state.slot = null;
      refreshNextButtons();
      return;
    }
    slots.forEach(slot => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slot-btn";
      btn.dataset.start = slot.start_time;
      btn.dataset.end = slot.end_time;
      btn.textContent = slot.time;
      btn.addEventListener("click", () => {
        sfx("click"); // feedback sutil ao selecionar horario
        $$(".slot-btn").forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
        state.slot = slot;
        renderSummary();
        refreshNextButtons();
      });
      slotsGrid.appendChild(btn);
    });
  } catch (err) {
    slotsGrid.innerHTML = `<p class="text-red-400 text-sm col-span-full">${escapeHtml(err.message)}</p>`;
    state.slot = null;
    refreshNextButtons();
  }
}

function renderSummary() {
  const box = $("#summaryBox");
  if (!box) return;
  if (!state.service || !state.barber) { box.textContent = "—"; return; }
  if (state.slot) {
    // Usa slot.time (string literal clicada) + state.date para evitar bug de fuso.
    box.innerHTML = `<span class="text-luxe-text">${formatSlot(state.date, state.slot.time)}</span> &middot; <span class="text-luxe-gold">${escapeHtml(state.service.title)}</span> &middot; ${escapeHtml(state.barber.name)}`;
  } else {
    box.innerHTML = `${escapeHtml(state.service.title)} &middot; ${escapeHtml(state.barber.name)}`;
  }
}

// --- STEP 4: review + submit ---
// Rotulo amigavel do metodo de pagamento selecionado
const paymentLabel = (m) => m === "ONLINE" ? "Pagar agora no site" : "Pagar no dia (no salão)";

function renderReview() {
  const card = $("#reviewCard");
  if (!state.service || !state.barber || !state.slot) { card.classList.add("hidden"); return; }
  card.classList.remove("hidden");
  card.innerHTML = `
    <div class="grid sm:grid-cols-2 gap-4 text-sm">
      <div>
        <p class="text-luxe-muted text-xs mb-1">Servico</p>
        <p class="font-display text-lg text-luxe-gold">${escapeHtml(state.service.title)}</p>
        <p class="text-luxe-muted">${formatBRL(state.service.price)} · ${formatDuration(state.service.duration_minutes)}</p>
      </div>
      <div>
        <p class="text-luxe-muted text-xs mb-1">Profissional</p>
        <p class="font-medium">${escapeHtml(state.barber.name)}</p>
        <p class="text-luxe-muted">${escapeHtml(state.barber.specialty || "")}</p>
      </div>
      <div class="sm:col-span-2 border-t border-luxe-border pt-3">
        <p class="text-luxe-muted text-xs mb-1">Horario</p>
        <p class="font-medium">${formatSlot(state.date, state.slot.time)}</p>
      </div>
      <div class="sm:col-span-2">
        <p class="text-luxe-muted text-xs mb-1">Pagamento</p>
        <p class="font-medium">${escapeHtml(paymentLabel(state.payment_method))}</p>
      </div>
    </div>`;
}

// mascara telefone
$("#clientPhone").addEventListener("input", (e) => { e.target.value = maskPhone(e.target.value); });

// --- Selecao do metodo de pagamento (radios premium) ---
// Delegacao em #paymentOptions: atualiza state.payment_method, mostra/oculta
// a area do Pix e troca o rotulo do botao de confirmacao.
function updatePaymentUI(method) {
  state.payment_method = method; // "ONLINE" ou "IN_PERSON"

  // Mostra/oculta a area do Pix
  const pixBox = $("#pixBox");
  if (pixBox) pixBox.classList.toggle("hidden", method !== "ONLINE");

  // Troca o rotulo do botao de confirmacao
  const btn = $("#confirmBtn");
  if (btn) {
    const txt = method === "ONLINE"
      ? (btn.dataset.textOnline  || "Gerar Pix e Confirmar")
      : (btn.dataset.textPerson || "Confirmar Agendamento");
    // Sincroniza o texto do spinner se estiver carregando neste momento:
    if (btn.dataset.originalText) btn.dataset.originalText = txt;
    else btn.textContent = txt;
  }

  renderReview();
  // Reseta a area do Pix ao voltar para IN_PERSON (evita QR "fantasma")
  if (method !== "ONLINE") resetPixArea();
}
$("#paymentOptions").addEventListener("change", (e) => {
  const input = e.target.closest('input[name="payment_method"]');
  if (!input) return;
  sfx("click"); // feedback sutil ao trocar opcao
  updatePaymentUI(input.value);
});
// Tornar toda a area da label clicavel ja e nativo (<label>), mas garantimos
// que isStepReady do passo 4 nao dependa do pagamento (sempre que houver slot).

// --- Helpers da area do Pix (Estados: idle / loading / ready / error) ---
function showPixState(which) {
  ["#pixIdle", "#pixLoading", "#pixReady"].forEach(sel => {
    const el = $(sel);
    if (el) el.classList.add("hidden");
  });
  const errEl = $("#pixError"); if (errEl) errEl.classList.add("hidden");

  const target = { idle: "#pixIdle", loading: "#pixLoading", ready: "#pixReady" }[which];
  if (target && $(target)) $(target).classList.remove("hidden");
  // Torna visiveis os botoes auxiliares conforme o estado:
  const paidBtn = $("#pixPaidBtn");   if (paidBtn)  paidBtn.classList.toggle("hidden", which !== "ready");
  const retryBtn = $("#pixRetryBtn"); if (retryBtn) retryBtn.classList.toggle("hidden", which !== "error");
}

function resetPixArea() {
  showPixState("idle");
  const img = $("#pixQrImg"); if (img) img.removeAttribute("src");
  const cola = $("#pixCopiaCola"); if (cola) cola.value = "";
  const status = $("#pixStatus");
  if (status) { status.textContent = ""; status.className = "pix-status"; }
  lastGeneratedPix = null;
  lastPendingAppt = null;
  // Restaura o botao principal (estado "limpo" p/ nova tentativa)
  const btn = $("#confirmBtn");
  if (btn && state.payment_method === "ONLINE" && btn.dataset.textOnline) {
    btn.textContent = btn.dataset.textOnline;
    btn.disabled = false;
  }
}

let lastGeneratedPix = null; // cache do ultimo QR gerado para esta secao
let lastPendingAppt = null;  // appt ONLINE criado mas ainda nao confirmado pelo cliente

// Gera o Pix (ou re-gera, se retry=true). Reutiliza lastPendingAppt quando
// disponivel para evitar criar um segundo agendamento ao tentar novamente.
async function generatePix(appt, svc) {
  showPixState("loading");
  const errEl = $("#pixError");
  if (errEl) { errEl.textContent = ""; errEl.classList.add("hidden"); }

  // Constroi a descricao: "<servico> - <cliente>" (max ~180 chars)
  const description = `${svc.title || "Servico"} - ${appt.client_name || "Cliente"}`.slice(0, 180);
  const payload = {
    appointment_id: appt.id,
    transaction_amount: Number(svc.price || 0),
    description,
    payer_first_name: (appt.client_name || "").split(" ")[0] || undefined,
    payer_email: undefined
  };

  let result;
  try {
    result = await apiPost("/payments/pix", payload);
  } catch (e) {
    console.error("[generatePix] falha de conexao:", e);
    showPixState("error");
    const msg = "Falha de conexao ao gerar o Pix. Verifique sua internet e tente novamente.";
    if (errEl) { errEl.textContent = msg; errEl.classList.remove("hidden"); }
    if (window.toast) window.toast.error("Nao foi possivel gerar o Pix (rede).");
    return null;
  }

  if (!result || !result.ok || !result.data) {
    console.error("[generatePix] erro API:", result);
    showPixState("error");
    const msg = (result && result.message) || "Nao foi possivel gerar o Pix. Tente novamente.";
    if (errEl) { errEl.textContent = msg; errEl.classList.remove("hidden"); }
    if (window.toast) { window.toast.error(msg); }
    return null;
  }

  const data = result.data;
  lastGeneratedPix = data;

  // Renderiza QR (imagem base64) + string Copia e Cola
  const img = $("#pixQrImg");
  if (img && data.qr_code_base64) {
    // MP retorna base64 PURO (sem prefixo data URI). Garante o prefixo p/ <img src>:
    const b64 = data.qr_code_base64.trim();
    img.src = b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
  }
  const cola = $("#pixCopiaCola");
  if (cola && data.qr_code) cola.value = data.qr_code;

  const status = $("#pixStatus");
  if (status) {
    status.className = "pix-status pending";
    status.textContent = "Aguardando pagamento. Escaneie o QR Code ou cole a linha acima no app do seu banco.";
  }

  showPixState("ready");
  // NAO abre o modal de sucesso aqui. O cliente precisa escanear e clicar
  // em "JА fiz o pagamento" para confirmar manualmente (ver #pixPaidBtn).
  return data;
}

// Tenta gerar o Pix novamente reutilizando o agendamento ja criado
// (nao cria um novo). Ligado ao botao "Tentar novamente dentro de #pixError.
async function retryGeneratePix() {
  if (!lastPendingAppt || !state.service) return;
  await generatePix(lastPendingAppt, state.service);
}

// Abre o modal de SUCESSO FINAL (apos o cliente confirmar que pagou, OU no
// fluxo IN_PERSON direto). Reutiliza a animacao + som de chime.
function openFinalSuccessModal(opts) {
  const msg = $("#successMsg");
  if (msg) {
    msg.innerHTML =
      `${escapeHtml(opts.serviceTitle)} com <span class="text-luxe-gold">${escapeHtml(opts.barberName)}</span><br/>` +
      `${escapeHtml(opts.when)}<br/>` +
      `<span class="text-xs">${escapeHtml(opts.extraLine || "")}</span>`;
  }
  $("#successToast").classList.remove("hidden");
  sfx("success");

  if (typeof loadMyAppointments === "function" && localStorage.getItem("bs_client_access")) {
    try { loadMyAppointments(); } catch {}
  }

  // Reset do wizard ATRAS do modal (o cliente so ve a mudanca ao fechar).
  document.getElementById("bookingForm").reset();
  resetState();
}


// Botao "Copiar" do Copia e Cola. Funciona com qualquer [data-copy-target].
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-copy-target]");
  if (!btn) return;
  const targetSel = btn.getAttribute("data-copy-target");
  const target = $(targetSel);
  if (!target) return;
  const text = target.value || target.textContent || "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback p/ navegadores antigos/sem permissao: seleciona e executa copy
    target.select();
    try { document.execCommand("copy"); } catch {}
  }
  const original = btn.textContent;
  btn.classList.add("copied");
  btn.textContent = "Copiado!";
  setTimeout(() => { btn.classList.remove("copied"); btn.textContent = original; }, 1800);
});

// submit
$("#bookingForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = $("#formError"); errEl.classList.add("hidden");
  const btn = $("#confirmBtn");
  const isOnline = state.payment_method === "ONLINE";

  // validacoes locais
  const name = $("#clientName").value.trim();
  const phone = $("#clientPhone").value.trim();
  if (!state.service || !state.barber || !state.slot) {
    errEl.textContent = "Selecao incompleta. Reveja as etapas anteriores.";
    errEl.classList.remove("hidden");
    return;
  }
  if (!name || name.length < 2) {
    errEl.textContent = "Informe seu nome completo.";
    errEl.classList.remove("hidden");
    $("#clientName").focus();
    return;
  }
  if (!phone || phone.replace(/\D/g,"").length < 8) {
    errEl.textContent = "Telefone invalido.";
    errEl.classList.remove("hidden");
    $("#clientPhone").focus();
    return;
  }

  // Som de tesoura/maquina ao confirmar (feedback de acao final)
  sfx("snip");

  // Estado de loading: spinner SVG no botao + disabled
  const btnText = isOnline
    ? (btn.dataset.textOnline  || "Gerar Pix e Confirmar")
    : (btn.dataset.textPerson || "Confirmar Agendamento");
  setLoading(btn, true, btnText);

  // Guarda o texto original para o finally restaurar (importante p/ nao
  // deixar o botao em loading infinito caso o fluxo falhe em qualquer parte).
  try {
    const result = await apiPost("/appointments", {
      client_name: name,
      client_phone: phone,
      service_id: state.service.id,
      barber_id: state.barber.id,
      start_time: state.slot.start_time,
      payment_method: state.payment_method  // "IN_PERSON" | "ONLINE"
    });
    if (!result.ok) throw new Error(result.message || "Nao foi possivel criar o agendamento");

    const appt = result.data || {};

    // === Fluxo ONLINE (Pix): NAO abre modal de suces AQUI. ===
    // 1) Gera cobranca Pix; se falhar, fica na tela de pagamento com botao de retry.
    // 2) Exibe o QR Code e mantem o cliente na tela de pagamento.
    // 3) O modal so abre quando o cliente clicar em "JА fiz o pagamento".
    if (isOnline) {
      lastPendingAppt = appt;
      const pix = await generatePix(appt, state.service);
      if (!pix) {
        // Erro ao gerar o Pix: o generatePix ja exibiu + toast. Botao restaurado
        // no finally. Mantemos o cliente na tela p/ usar "Tentar novamente".
        window.scrollTo({ top: ($("#pixBox").offsetTop || 0) - 80, behavior: "smooth" });
        return; // NAO continua: NAO abre o modal de sucesso.
      }
      // Sucesso: travamos o botao principal p/ evitar criar outro agendamento
      // (o cliente agora nao precisa dele: usa "JА fiz o pagamento").
      btn.disabled = true;
      btn.textContent = "Aguardando pagamento...";
      const when = dateHHMMFromISO(appt && appt.start_time, state.date);
      const serviceTitle = (appt.service && appt.service.title) || state.service.title || "Servico";
      const barberName = (appt.barber && appt.barber.name) || state.barber.name || "Profissional";
      $("#successMsg").innerHTML =
        `${escapeHtml(serviceTitle)} com <span class="text-luxe-gold">${escapeHtml(barberName)}</span><br/>${when}<br/>` +
        `<span class="text-xs">Pix gerado. Escaneie o QR Code para pagar.</span>`;
      // Scroll suave p/ a area do Pix (garante visibilidade em mobile)
      window.scrollTo({ top: ($("#pixBox").offsetTop || 0) - 80, behavior: "smooth" });
      if (window.toast) window.toast.info("Pix gerado. Escaneie o QR Code para pagar.");
      return; // cliente permanece na tela de pagamento
    }

    // === Fluxo IN_PERSON (comportamento original) ===
    const when = dateHHMMFromISO(appt && appt.start_time, state.date);
    const serviceTitle = (appt.service && appt.service.title) || state.service.title || "Servico";
    const barberName = (appt.barber && appt.barber.name) || state.barber.name || "Profissional";
    const statusTxt = appt.status || "pending";
    openFinalSuccessModal({
      serviceTitle, barberName, when,
      extraLine: `Status: ${statusTxt}`
    });
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
    if (window.toast) window.toast.error(err.message || "Erro ao processar agendamento.");
  } finally {
    // Restaurar o botao SOMENTE se o fluxo ONLINE nao trancou propositalmente
    // (no sucesso ONLINE o btn fica "Aguardando pagamento..." e disabled).
    if (!(isOnline && lastPendingAppt && btn.disabled && /Aguardando pagamento/.test(btn.textContent))) {
      setLoading(btn, false, btnText);
    }
  }
});

// Botao "Já fiz o pagamento" (dentro de #pixReady).
//
// === NOVO FLUXO (pagamento antes de criar o agendamento definitivo) ===
// Antes: o botao apenas abria o modal (confianca total no cliente).
// Agora: ele aciona POST /payments/confirm no backend, que valida/promeve o
// DRAFT para pending (consumindo a agenda via checagem atomica de conflito).
// So apos o backend retornar sucesso o modal de "Agendamento Confirmado!" e
// aberto. Se outro pagamento ganhou a corrida (409) ou houve erro de rede,
// exibimos a mensagem e NAO abrimos o modal de sucesso.
const pixPaidBtn = $("#pixPaidBtn");
if (pixPaidBtn) pixPaidBtn.addEventListener("click", async () => {
  if (!lastPendingAppt) return;
  const appt = lastPendingAppt;
  const btn = pixPaidBtn;
  const orig = btn.textContent;

  setLoading(btn, true, orig);
  try {
    // Envia appointment_id + payment_id (do Pix gerado) para o backend
    // verificar o status REAL no Mercado Pago antes de promover o draft.
    const paymentId = lastGeneratedPix ? lastGeneratedPix.payment_id : null;
    const result = await apiPost("/payments/confirm", {
      appointment_id: appt.id,
      payment_id: paymentId
    });
    if (!result || !result.ok) {
      const msg = (result && result.message) || "Nao foi possivel confirmar o pagamento.";
      // 409: outro cliente confirmou primeiro e o horario foi tomado.
      if (result && result.status === 409) {
        if (window.toast) window.toast.error("Horario ocupado enquanto voce pagava. Contate a barbearia para reembolso.");
      } else {
        if (window.toast) window.toast.error(msg);
      }
      return; // NAO abre o modal de sucesso.
    }

    // Sucesso: o backend promoveu o draft -> pending. Abre o modal final.
    const confirmed = (result.data) || appt;
    const when = dateHHMMFromISO(confirmed && confirmed.start_time, state.date);
    const serviceTitle = (confirmed.service && confirmed.service.title) || state.service.title || "Servico";
    const barberName = (confirmed.barber && confirmed.barber.name) || state.barber.name || "Profissional";
    openFinalSuccessModal({
      serviceTitle, barberName, when,
      extraLine: "Pagamento Pix confirmado."
    });
  } catch (e) {
    console.error("[pixPaidBtn] erro ao confirmar:", e);
    if (window.toast) window.toast.error((e && e.message) || "Erro ao confirmar o pagamento.");
  } finally {
    setLoading(btn, false, orig);
  }
});

// Botao "Tentar novamente" (dentro de #pixError) — reusa o agendamento ja criado
// (nao cria um novo; chamada apenas para /payments/pix).
// CORRECAO UX: spinner + disabled durante o retry para evitar duplo clique em
// rede lenta (cliente pode clicar varias vezes e disparar N chamadas /payments/pix).
const pixRetryBtn = $("#pixRetryBtn");
if (pixRetryBtn) pixRetryBtn.addEventListener("click", async () => {
  if (!lastPendingAppt || !state.service) return;
  if (pixRetryBtn.disabled) return; // anti-double-click: ignora cliques enquanto ja esta retryando
  const orig = pixRetryBtn.textContent;
  setLoading(pixRetryBtn, true, orig);
  try {
    await retryGeneratePix();
  } finally {
    setLoading(pixRetryBtn, false, orig);
  }
});

function resetState() {
  state.service = null;
  state.barber = null;
  state.slot = null;
  state.date = todayISO();
  // Restaura o radio de pagamento p/ IN_PERSON e limpa a area do Pix
  const inPersonRadio = document.querySelector('input[name="payment_method"][value="IN_PERSON"]');
  if (inPersonRadio) inPersonRadio.checked = true;
  updatePaymentUI("IN_PERSON");
  initDatePicker();
  refreshNextButtons();
  $$("#servicesGrid .option-card, #barbersGrid .option-card, #slotsGrid .slot-btn").forEach(c => c.classList.remove("selected"));
  renderSummary();
  loadServices();
  loadBarbers();
  showPanel(1);
}

$("#closeToast").addEventListener("click", () => $("#successToast").classList.add("hidden"));

// =============================================================
// CLUBE VIP — Montagem Dinâmica de Plano
//
// Tela 1: 2 cards (Mensal / Trimestral) com botão "Montar meu Plano"
// Tela 2 (modal): checkboxes de serviços + totalizador ao vivo
// Submit: POST /subscriptions/preapproval { plan_id, service_ids[] }
// Backend calcula preço (combo + ciclo) e retorna { init_point }
// =============================================================
const plansCache = [];
let servicesCacheForPlan = [];
let selectedPlanForBuilder = null;  // plan object escolhido na tela 1
let selectedServiceIdsForPlan = []; // service_ids marcados na tela 2

async function loadPlans() {
  const grid = $("#plansGrid");
  if (!grid) { console.warn("[loadPlans] #plansGrid nao encontrado"); return; }
  try {
    console.log("[loadPlans] GET /api/v1/plans");
    const plans = await apiGet("/plans");
    if (!Array.isArray(plans) || !plans.length) {
      console.log("[loadPlans] nenhum plano ativo — ocultando secao VIP");
      const sec = $("#vipClubSection");
      if (sec) sec.classList.add("hidden");
      return;
    }
    plansCache.length = 0;
    plansCache.push(...plans);
    grid.innerHTML = "";
    plans.forEach(p => {
      const card = document.createElement("div");
      // Trimestral: destacado dourado (melhor custo-benefício)
      const isHighlight = p.plan_cycle === "TRIMESTRAL";
      card.className = `vip-plan-card ${isHighlight ? "vip-plan-card--highlighted" : "vip-plan-card--normal"}`;
      const cycleLabel = p.plan_cycle === "TRIMESTRAL" ? "a cada 3 meses" : "por mês";
      const cycleBadge = isHighlight ? '<span class="vip-badge-popular">Mais Economia</span>' : "";
      const discountTxt = p.discount_pct > 0 ? `<span class="text-xs text-emerald-400/70">+${Math.round(p.discount_pct*100)}% OFF no ciclo</span>` : '<span class="text-xs text-luxe-muted">Sem desconto de ciclo</span>';
      card.innerHTML = `
        ${cycleBadge}
        <h4 class="font-display text-xl text-luxe-text">${escapeHtml(p.name)}</h4>
        ${p.description ? `<p class="text-xs text-luxe-muted">${escapeHtml(p.description)}</p>` : ""}
        <div class="flex items-baseline gap-1 mt-2">
          <span class="text-xs text-luxe-muted">A partir de</span>
        </div>
        <div class="flex items-baseline gap-1">
          <span class="font-display text-2xl text-luxe-gold">Personalizado</span>
        </div>
        <div class="mt-1">${discountTxt}</div>
        <div class="text-xs text-luxe-muted mt-1">1 atendimento por semana · ${escapeHtml(cycleLabel)}</div>
        <button type="button" class="vip-assinar-btn ${isHighlight ? "vip-assinar-btn--gold" : "vip-assinar-btn--ghost"}" data-plan-id="${p.id}" data-plan-cycle="${escapeHtml(p.plan_cycle)}">
          Montar meu Plano
        </button>`;
      grid.appendChild(card);
    });
    // Liga os botões "Montar meu Plano"
    $$("#plansGrid .vip-assinar-btn").forEach(btn => {
      btn.addEventListener("click", () => openPlanBuilder(btn.dataset.planId, btn.dataset.planCycle, btn));
    });
    console.log("[loadPlans] renderizado:", plans.length, "plano(s)");
  } catch (err) {
    console.error("[loadPlans] FALHA:", err.message);
    grid.innerHTML = `<p class="text-luxe-muted text-sm col-span-full text-center py-4">Não foi possível carregar os planos VIP.</p>`;
  }
}

// =============================================================
// Tela 2 — Modal de Montagem (checkboxes + totalizador ao vivo)
// =============================================================

async function openPlanBuilder(planId, planCycle, btn) {
  // Verifica login
  const clientToken = localStorage.getItem("bs_client_access");
  if (!clientToken) {
    if (window.toast) window.toast.info("Faça login para montar seu plano VIP.");
    const m = document.getElementById("authModal");
    if (m) m.classList.remove("hidden");
    return;
  }

  // Encontra o plano no cache
  const plan = plansCache.find(p => p.id === planId);
  if (!plan) { if (window.toast) window.toast.error("Plano não encontrado."); return; }
  selectedPlanForBuilder = plan;
  selectedServiceIdsForPlan = [];

  // Se servicesCache estiver vazio, busca da API
  if (!servicesCacheForPlan.length) {
    try {
      servicesCacheForPlan = await apiGet("/services");
    } catch (e) {
      if (window.toast) window.toast.error("Erro ao carregar serviços.");
      return;
    }
  }

  // Renderiza checkboxes
  const container = $("#planBuilderServices");
  // IMPORTANTE: Filtra pacotes combo (ex: "Cabelo + Barba") do Clube VIP.
  // No Clube VIP o cliente escolhe servicos individuais (Cabelo + Barba separados)
  // para evitar duplicidade. Combos continuam disponiveis no wizard avulso.
  const planServices = servicesCacheForPlan.filter(s => !s.is_combo);
  container.innerHTML = planServices.map(s => `
    <label class="plan-builder-service flex items-center gap-3 p-3 rounded-lg border border-luxe-border hover:border-luxe-gold/40 cursor-pointer transition">
      <input type="checkbox" class="plan-builder-checkbox w-5 h-5 accent-luxe-gold" value="${s.id}" data-price="${s.price}" data-title="${escapeHtml(s.title)}" />
      <div class="flex-1">
        <p class="font-medium text-luxe-text text-sm">${escapeHtml(s.title)}</p>
        <p class="text-xs text-luxe-muted">${escapeHtml(s.description || "")}</p>
      </div>
      <span class="text-luxe-gold font-semibold text-sm">${formatBRL(s.price)}</span>
    </label>
  `).join("");

  // Atualiza label do ciclo no modal
  $("#planBuilderCycle").textContent = plan.plan_cycle === "TRIMESTRAL"
    ? `Ciclo Trimestral · ${plan.duration_days} dias · ${Math.round(plan.discount_pct*100)}% OFF extra`
    : `Ciclo Mensal · ${plan.duration_days} dias`;

  // Liga checkboxes → recalcula total
  $$(".plan-builder-checkbox").forEach(cb => {
    cb.addEventListener("change", () => {
      if (cb.checked) {
        if (!selectedServiceIdsForPlan.includes(cb.value)) selectedServiceIdsForPlan.push(cb.value);
      } else {
        selectedServiceIdsForPlan = selectedServiceIdsForPlan.filter(id => id !== cb.value);
      }
      recalcPlanBuilderTotal();
    });
  });

  // Reset total
  recalcPlanBuilderTotal();

  // Abre modal
  $("#planBuilderModal").classList.remove("hidden");
}

function recalcPlanBuilderTotal() {
  const selected = $$(".plan-builder-checkbox:checked");
  const count = selected.length;

  // 1) Soma precos base (valor de 1 semana)
  let basePrice = 0;
  selected.forEach(cb => { basePrice += Number(cb.dataset.price || 0); });

  // 2) Multiplicador do ciclo (4 mensal / 13 trimestral)
  const multiplier = selectedPlanForBuilder && selectedPlanForBuilder.plan_cycle === "TRIMESTRAL" ? 13 : 4;
  const subtotal = basePrice * multiplier;

  // 3) Desconto Combo: 5% OFF sobre o Subtotal se 2+ serviços
  const comboPct = count >= 2 ? 0.05 : 0;
  const comboDiscount = subtotal * comboPct;

  // 4) Valor Final = Subtotal - Desconto
  const total = subtotal - comboDiscount;

  // Atualiza UI: Subtotal, Combo, Total
  $("#pbSubtotal").textContent = formatBRL(subtotal);
  if (comboPct > 0) {
    $("#pbComboRow").style.display = "";
    $("#pbComboDiscount").textContent = "-" + formatBRL(comboDiscount);
  } else {
    $("#pbComboRow").style.display = "none";
  }
  // Linha de ciclo não existe mais como desconto separado (já embutido no multiplicador)
  $("#pbCycleRow").style.display = "none";

  // Label do total reflete o ciclo (não é mais "/mês" fixo)
  const cycleLabel = multiplier === 13 ? "/trimestre" : "/mês";
  $("#pbTotal").innerHTML = formatBRL(total) + '<span class="text-xs text-luxe-muted font-normal">' + cycleLabel + '</span>';

  // Habilita botão só se 1+ serviço selecionado
  const btn = $("#confirmPlanBtn");
  if (btn) btn.disabled = count < 1;
}

// Fecha modal
const closePlanBuilderBtn = $("#closePlanBuilder");
if (closePlanBuilderBtn) closePlanBuilderBtn.addEventListener("click", () => $("#planBuilderModal").classList.add("hidden"));
// Click fora fecha
const planBuilderModal = $("#planBuilderModal");
if (planBuilderModal) planBuilderModal.addEventListener("click", (e) => {
  if (e.target.id === "planBuilderModal") planBuilderModal.classList.add("hidden");
});

// =============================================================
// Confirmar e Assinar — POST /subscriptions/preapproval
// Envia { plan_id, service_ids[] } — backend calcula preço e cria MP preapproval.
//
// CORRECAO UX: se o cliente não estiver logado OU o token expirou entre
// abrir o modal do plano e clicar em "Confirmar e Assinar", o sistema
// redireciona suavemente para o modal de login em vez de disparar o
// alerta "Token invalido ou expirado" — alinhado ao mesmo padrao usado
// em openPlanBuilder (botao "Montar meu Plano").
// =============================================================
const confirmPlanBtn = $("#confirmPlanBtn");
if (confirmPlanBtn) confirmPlanBtn.addEventListener("click", async () => {
  if (!selectedPlanForBuilder || selectedServiceIdsForPlan.length === 0) return;
  const btn = confirmPlanBtn;
  if (btn.disabled) return;
  const orig = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = `<svg class="btn-spinner inline-block w-4 h-4 mr-1 align-[-2px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56" stroke-linecap="round"/></svg>Redirecionando...`;

  // Guarda token localmente para validar antes do fetch — se vazio, nem
  // chama o backend (avoid receber "Token invalido").
  const clientToken = localStorage.getItem("bs_client_access");
  if (!clientToken) {
    // Sem token: redireciona suavemente para o login.
    $("#planBuilderModal").classList.add("hidden");
    const authModal = $("#authModal");
    if (authModal) authModal.classList.remove("hidden");
    if (window.toast) window.toast.info("Facil! Faca login para continuar.");
    btn.disabled = false;
    btn.textContent = orig;
    return;
  }

  try {
    const headers = { "Content-Type": "application/json", Accept: "application/json",
                      Authorization: `Bearer ${clientToken}` };
    console.log("[planBuilder] POST /subscriptions/preapproval", {
      plan_id: selectedPlanForBuilder.id,
      service_ids: selectedServiceIdsForPlan
    });
    const res = await fetch(`${API}/subscriptions/preapproval`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        plan_id: selectedPlanForBuilder.id,
        service_ids: selectedServiceIdsForPlan
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      // 401: token expirado entre abrir o modal e confirmar — redireciona
      // graciosamente para o login em vez de exibir "Token invalido".
      if (res.status === 401) {
        $("#planBuilderModal").classList.add("hidden");
        const authModal = $("#authModal");
        if (authModal) authModal.classList.remove("hidden");
        if (window.toast) window.toast.info("Sua sessao expirou. Faca login para continuar.");
        btn.disabled = false;
        btn.textContent = orig;
        return;
      }
      throw new Error(json.message || `Erro HTTP ${res.status}`);
    }
    const { init_point } = json.data;
    if (window.toast) window.toast.success("Redirecionando para o pagamento...");
    setTimeout(() => { window.location.href = init_point; }, 600);
  } catch (err) {
    console.error("[planBuilder] FALHA:", err.message);
    if (window.toast) window.toast.error(err.message || "Falha ao criar assinatura.");
    btn.disabled = false;
    btn.textContent = orig;
  }
});

// --- init ---
window.addEventListener("DOMContentLoaded", () => {
  initDatePicker();
  refreshNextButtons();
  renderSummary();
  loadPlans();      // Clube VIP (acima do wizard)
  loadServices();
  loadBarbers();
});

})();
