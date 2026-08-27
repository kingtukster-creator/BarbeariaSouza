// =============================================================
// Painel Administrativo (protegido por JWT) - Barbearia Souza
// Robusto: try/catch/finally em todo fetch, logs explicitos,
// sempre substitui o "Carregando..." (mesmo em erro de rede).
// =============================================================
"use strict";

const API = "/api/v1";
const ACCESS_KEY = "bb_access";
const REFRESH_KEY = "bb_refresh";
const USER_KEY = "bb_user";
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const fmtBRL  = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
// Extrai data/hora direto do ISO sem converter timezone (evita bug de UTC-3).
const fmtDate = (iso) => {
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : new Date(iso).toLocaleDateString("pt-BR");
};
const fmtTime = (iso) => {
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false });
};

console.log("[admin] init. API base:", API);

// Token ausente -> volta pro login
const token = sessionStorage.getItem(ACCESS_KEY);
if (!token) {
  console.warn("[admin] sem token, redirecionando para /login");
  window.location.replace("/login");
}

function authHeaders(extra = {}) {
  return { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${token || ""}`, ...extra };
}

// Refresh do access token (uma vez por chamada falha por 401).
let _adminRefreshing = null;
async function refreshAdminAccess() {
  if (_adminRefreshing) return _adminRefreshing;
  const refresh = sessionStorage.getItem(REFRESH_KEY);
  if (!refresh) throw new Error("sem refresh token");
  _adminRefreshing = fetch(API + "/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ refresh_token: refresh })
  }).then((r) => r.json()).then((data) => {
    if (!data.success) throw new Error(data.message || "refresh falhou");
    sessionStorage.setItem(ACCESS_KEY, data.data.access_token);
    sessionStorage.setItem(REFRESH_KEY, data.data.refresh_token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(data.data.user || JSON.parse(sessionStorage.getItem(USER_KEY) || "{}")));
    return data.data.access_token;
  }).finally(() => { _adminRefreshing = null; });
  return _adminRefreshing;
}

// GET robusto: trata 401, resposta nao-JSON e erro de rede sem pendurar.
// Retorna o JSON COMPLETO ({ success, data, pagination? }) — chamadores que
// so precisam dos dados usam apiGet (alias para .data); quem precisa da
// paginacao usa apiGetRaw.
async function apiGetRaw(path) {
  const url = `${API}${path}`;
  let res;
  try {
    res = await fetch(url, { headers: authHeaders() });
  } catch (e) {
    console.error("[admin apiGet] falha de conexao:", url, e);
    throw new Error("Falha de conexao com o servidor");
  }
  // 401 -> tenta refresh e refaz 1 vez
  if (res.status === 401) {
    try {
      const newToken = await refreshAdminAccess();
      res = await fetch(url, { headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + newToken } });
    } catch (e) {
      console.warn("[admin apiGet] refresh falhou:", e.message);
      sessionStorage.removeItem(ACCESS_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(USER_KEY);
      window.location.replace("/login");
      throw new Error("Sessao expirada");
    }
  }
  if (res.status === 401) {
    console.warn("[admin apiGet] 401 - sessao expirada");
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(USER_KEY);
    window.location.replace("/login");
    throw new Error("Sessao expirada");
  }
  let json;
  try { json = await res.json(); }
  catch (e) {
    console.error("[admin apiGet] resposta nao-JSON:", res.status);
    throw new Error(`Resposta invalida (HTTP ${res.status})`);
  }
  if (!res.ok || !json.success) {
    console.error("[admin apiGet] erro:", res.status, json);
    throw new Error(json.message || `Erro HTTP ${res.status}`);
  }
  return json;
}
async function apiGet(path) {
  const json = await apiGetRaw(path);
  return json.data;
}

// PATCH robusto
async function apiPatch(path, body) {
  const url = `${API}${path}`;
  let res;
  try {
    res = await fetch(url, { method: "PATCH", headers: authHeaders(), body: JSON.stringify(body) });
  } catch (e) {
    console.error("[admin apiPatch] falha de conexao:", url, e);
    return { ok: false, message: "Falha de conexao com o servidor" };
  }
  if (res.status === 401) {
    try {
      const newToken = await refreshAdminAccess();
      res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + newToken },
        body: JSON.stringify(body)
      });
    } catch (e) {
      sessionStorage.removeItem(ACCESS_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(USER_KEY);
      window.location.replace("/login");
      return { ok: false, message: "Sessao expirada" };
    }
  }
  if (res.status === 401) {
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(USER_KEY);
    window.location.replace("/login");
    return { ok: false, message: "Sessao expirada" };
  }
  let json;
  try { json = await res.json(); } catch (e) { json = {}; }
  if (!res.ok) console.error("[admin apiPatch] erro:", res.status, json);
  return { ok: res.ok, status: res.status, ...(json || {}) };
}

// =============================================================
// Sistema de badges do painel admin — stall intuitive status
// (Pagamento × Status operacional cruzados)
//
// O admin bate o olho na coluna "Status" e vê DOIS indicadores:
//   1) Pagamento: Pago no Site (verde, destaque) | Aguardando Pix (alaranjado, alerta)
//                 | Ainda não pago (âmbar, atenção) | Pago no salão (verde claro) | Reembolsado (cinza)
//   2) Status operacional: Pendente | Confirmado | Concluído | Cancelado
//
// Regra de negócio (cruzando payment_method × payment_status × status):
//   - ONLINE + PAID             => "Pago no Site"        (verde destacado)
//   - ONLINE + PENDING + draft  => "Aguardando Pix"      (alaranjado, ainda nao pagou)
//   - ONLINE + PENDING + pending => "Aguardando confirmação" (âmbar) — pago, esperando admin confirmar
//   - IN_PERSON + PENDING        => "Ainda não pago"     (âmbar destaque)
//   - IN_PERSON + PAID           => "Pago no salão"      (verde claro)
//   - REFUNDED (qualquer)        => "Reembolsado"        (cinza)
//   - status=cancelled           => status badge "Cancelado" sobrepõe
// =============================================================

// Badge de PAGAMENTO (cruzando payment_method × payment_status × status)
function paymentBadge(a) {
  // Cancelado e Reembolsado tem prioridade visual
  if (a.status === "cancelled") {
    return `<span class="badge badge-cancelled"><span class="badge-dot"></span>Cancelado</span>`;
  }
  if (a.payment_status === "REFUNDED") {
    return `<span class="badge badge-refunded"><span class="badge-dot"></span>Reembolsado</span>`;
  }

  // ONLINE (Pix) — foi pago / aguardando pagamento
  if (a.payment_method === "ONLINE") {
    if (a.payment_status === "PAID") {
      // Cliente pagou Pix — verificação visual mais importante (verde destaque)
      return `<span class="badge badge-paid"><span class="badge-dot"></span>Pago no Site</span>`;
    }
    // Online PENDING: pode ser "draft" (ainda gerou QR mas nao pagou) ou
    // "pending" (foi promovido por /payments/confirm — mas payment_status ja
    // teria virado PAID junto, entao staying PENDING aqui provavelmente e draft).
    if (a.status === "draft" || a.payment_status === "PENDING") {
      return `<span class="badge badge-waiting-payment"><span class="badge-dot"></span>Aguardando Pix</span>`;
    }
  }

  // IN_PERSON (pagar no salao)
  if (a.payment_method === "IN_PERSON") {
    if (a.payment_status === "PAID") {
      return `<span class="badge badge-paid-salon"><span class="badge-dot"></span>Pago no Salão</span>`;
    }
    // IN_PERSON + PENDING: cliente vai pagar na hora — âmbar destacado
    return `<span class="badge badge-unpaid"><span class="badge-dot"></span>Ainda não pago</span>`;
  }

  // Fallback defensivo
  return `<span class="badge badge-draft"><span class="badge-dot"></span>${escapeHtml(a.payment_status || "—")}</span>`;
}

// Badge de STATUS OPERACIONAL (status do appointment).
//
// CORRECAO: para "draft" (aguardando pagamento Pix), exibimos "Aguardando Pix"
// em vez de "Rascunho" — o termo técnico "Rascunho" é confuso para o admin.
// O draft é sempre um agendamento ONLINE esperando pagamento; o badge
// principal claro é "Aguardando Pix" (alaranjado). O subtitulo financeiro
// (`financialSubtitle`) ja trata `draft` mas o badge principal era enganoso.
function statusBadge(status) {
  const map = {
    draft:     ["badge badge-waiting-payment", "Aguardando Pix"],
    pending:   ["badge badge-pending",   "Pendente"],
    confirmed: ["badge badge-confirmed", "Confirmado"],
    completed: ["badge badge-completed", "Concluído"],
    cancelled: ["badge badge-cancelled", "Cancelado"]
  };
  const [cls, label] = map[status] || ["badge badge-draft", status || "—"];
  return `<span class="${cls}"><span class="badge-dot"></span>${label}</span>`;
}

// Subtitulo financeiro (texto menor sob o status principal) — para a coluna
// unificada "Status Geral". Retorna texto curto + classe de cor sutil.
//
// CORRECAO: respeita o status "completed" — concluído no salão implica que
// pagamento foi efetivado (IN_PERSON: pagou na hora). Para completed, mostra
// sempre "Pago no salão" (IN_PERSON) ou "Pago no site" (ONLINE), nunca
// "Aguardando/Pagar".
function financialSubtitle(a) {
  if (a.status === "cancelled") return "";
  if (a.payment_status === "REFUNDED") {
    return '<span class="text-xs text-luxe-muted/70 italic">Reembolsado</span>';
  }
  // Concluido: pagamento efetivado (IN_PERSON pagou na hora; ONLINE ja pago)
  if (a.status === "completed") {
    if (a.payment_method === "ONLINE") {
      return '<span class="text-xs text-emerald-400/70">Pago no site</span>';
    }
    if (a.payment_method === "SUBSCRIPTION") {
      return '<span class="text-xs text-luxe-gold/70">Plano VIP</span>';
    }
    return '<span class="text-xs text-emerald-300/70">Pago no salão</span>';
  }
  // SUBSCRIPTION (Clube VIP): assinatura cobre
  if (a.payment_method === "SUBSCRIPTION") {
    return '<span class="text-xs text-luxe-gold/70">Plano VIP</span>';
  }
  if (a.payment_method === "ONLINE") {
    if (a.payment_status === "PAID") {
      return '<span class="text-xs text-emerald-400/70">Pago no site</span>';
    }
    return '<span class="text-xs text-orange-400/70">Pix pendente</span>';
  }
  if (a.payment_method === "IN_PERSON") {
    if (a.payment_status === "PAID") {
      return '<span class="text-xs text-emerald-300/70">Pago no salão</span>';
    }
    return '<span class="text-xs text-luxe-amber/70">Pagar no salão</span>';
  }
  return "";
}

// Filtro de barbeiros (nao bloqueia a tabela principal)
async function loadBarberFilter() {
  const sel = $("#fBarber");
  try {
    const barbers = await apiGet("/admin/barbers");
    (barbers || []).forEach(b => {
      const opt = document.createElement("option");
      opt.value = b.id; opt.textContent = b.name;
      sel.appendChild(opt);
    });
  } catch (e) {
    console.error("[admin] erro ao carregar filtro de barbeiros:", e.message);
  }
}

// Estado de filtro: "specific" (usa #fDate) ou "upcoming"
let _filterMode = "specific";

// Estado de busca + paginacao (sincronizado com a URL via history.pushState).
let _search = "";
let _page = 1;
const _limit = 10; // limite padrao de registros por pagina

// Metodo auxiliar: constroi query string completa (filtros + search + page).
// Sincronizado com a URL do navegador (history.pushState) para que o admin
// possa atualizar a pagina (F5) sem perder filtros/busca/pagina atual.
function buildQuery() {
  const p = new URLSearchParams();
  if (_filterMode === "upcoming") {
    p.set("range", "upcoming");
  } else {
    const d = $("#fDate").value;
    if (d) p.set("date", d);
  }
  const b = $("#fBarber").value; if (b) p.set("barber_id", b);
  const s = $("#fStatus").value; if (s) p.set("status", s);
  if (_search) p.set("search", _search);
  p.set("page", String(_page));
  p.set("limit", String(_limit));
  return p.toString() ? "?" + p.toString() : "";
}

// Sincroniza o estado atual (filtros + search + page) com a URL do navegador
// via history.pushState. Permite que o admin atualize a pagina (F5) sem perder
// filtros/busca/pagina atual. Chamado apos cada mudanca de estado.
function syncUrlState() {
  const params = new URLSearchParams();
  if (_filterMode === "upcoming") {
    params.set("range", "upcoming");
  } else {
    const d = $("#fDate").value;
    if (d) params.set("date", d);
  }
  const b = $("#fBarber").value; if (b) params.set("barber_id", b);
  const s = $("#fStatus").value; if (s) params.set("status", s);
  if (_search) params.set("search", _search);
  if (_page > 1) params.set("page", String(_page));
  const qs = params.toString();
  const newUrl = qs ? `${location.pathname}?${qs}` : location.pathname;
  try { history.pushState({ filterMode: _filterMode, search: _search, page: _page }, "", newUrl); } catch (e) {}
}

// Le o estado da URL no carregamento da pagina (apos F5) e restaura os filtros.
function readUrlState() {
  const params = new URLSearchParams(location.search);
  if (params.get("range") === "upcoming") {
    _filterMode = "upcoming";
    $("#fDate").value = "";
    $("#dateHint").classList.remove("hidden");
  } else {
    const d = params.get("date");
    if (d) {
      _filterMode = "specific";
      $("#fDate").value = d;
      $("#dateHint").classList.add("hidden");
    }
  }
  const b = params.get("barber_id"); if (b) $("#fBarber").value = b;
  const s = params.get("status"); if (s) $("#fStatus").value = s;
  const search = params.get("search");
  if (search) {
    _search = search;
    const si = $("#searchInput"); if (si) si.value = search;
  }
  const p = parseInt(params.get("page") || "1", 10);
  if (!isNaN(p) && p > 0) _page = p;
}

// helper: YYYY-MM-DD local
function isoDayOffset(days) {
  const t = new Date();
  t.setDate(t.getDate() + days);
  const pad = n => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${pad(t.getMonth()+1)}-${pad(t.getDate())}`;
}

let appointmentsCache = [];

// Estado de paginacao retornado pelo backend (atualizado a cada load/refresh).
let _pagination = { page: 1, limit: 10, totalRecords: 0, totalPages: 1 };

// Anti-reentrancia: _loadInFlight impede que load() e silentRefresh() rodem
// simultaneamente (ex.: evento SSE chegando enquanto admin troca de pagina).
// _silentLoading distingue o "load" do botao Atualizar do "silentRefresh"
// do SSE — ambos compartilham o mesmo lock para nao competir.
let _loadInFlight = false;
let _loadInFlightSince = 0;
let _silentLoading = false;

// Skeleton loader: linhas com animacao de pulso (substitui "Carregando...").
// 5 linhas skeleton para preencher a tabela durante o fetch sem "travar" a UI.
function renderSkeleton() {
  const body = $("#rowsBody");
  const skeletonRow = `
    <tr class="table-row border-t border-luxe-border">
      <td class="px-4 py-3"><div class="skeleton h-4 w-24 rounded"></div></td>
      <td class="px-4 py-3 hidden sm:table-cell"><div class="skeleton h-4 w-20 rounded"></div></td>
      <td class="px-4 py-3"><div class="skeleton h-4 w-28 rounded"></div></td>
      <td class="px-4 py-3 hidden md:table-cell"><div class="skeleton h-4 w-20 rounded"></div></td>
      <td class="px-4 py-3"><div class="skeleton h-4 w-24 rounded"></div></td>
      <td class="px-4 py-3"><div class="skeleton h-4 w-20 rounded"></div></td>
      <td class="px-4 py-3 text-right"><div class="skeleton h-4 w-6 ml-auto rounded"></div></td>
    </tr>`;
  body.innerHTML = skeletonRow.repeat(5);
}

// Empty state: quando busca/filtros nao retornam nenhum agendamento.
// Renderiza um card centralizado com icone + mensagem + botao "Limpar filtros".
function renderEmptyState() {
  const body = $("#rowsBody");
  body.innerHTML = `
    <tr>
      <td colspan="7" class="px-4 py-12">
        <div class="flex flex-col items-center justify-center gap-3 text-center">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" class="w-12 h-12 text-luxe-muted/40">
            <circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>
          </svg>
          <p class="text-luxe-muted text-sm">Nenhum agendamento encontrado</p>
          <button id="emptyClearBtn" type="button" class="btn-ghost text-xs mt-2">
            Limpar todos os filtros
          </button>
        </div>
      </td>
    </tr>`;
  const eb = $("#emptyClearBtn");
  if (eb) eb.addEventListener("click", () => {
    clearAllFiltersAndReset();
  });
}

// Botao "Limpar todos os filtros" do empty state: reseta URL + tabela p/ default.
function clearAllFiltersAndReset() {
  _filterMode = "specific";
  _search = "";
  _page = 1;
  const si = $("#searchInput"); if (si) si.value = "";
  $("#fDate").value = isoDayOffset(0);
  $("#fBarber").value = ""; $("#fStatus").value = "";
  $("#dateHint").classList.add("hidden");
  syncUrlState();
  load();
}

// =============================================================
// Load com try/catch/finally + Skeleton Loaders durante o fetch.
//
// ANTI-REENTRANCIA: _loadInFlight impede que load() e silentRefresh()
// rodem simultaneamente (evento SSE chegando enquanto admin troca de
// pagina poderia causar race condition na renderizacao).
//
// URL SYNC: apos cada load bem-sucedido, syncUrlState() reflete os filtros
// + busca + pagina atual na URL (history.pushState) para persistir em F5.
// =============================================================
async function load() {
  if (_loadInFlight) return; // outro load em andamento
  _loadInFlight = true;
  _loadInFlightSince = Date.now();
  const body = $("#rowsBody");
  let finished = false;
  // Skeleton loaders (5 linhas pulsantes) substituem o "Carregando..." textual.
  renderSkeleton();
  renderPagination(null); // limpa controles de paginacao durante load
  try {
    console.log("[admin] GET /admin/appointments" + buildQuery());
    const json = await apiGetRaw("/admin/appointments" + buildQuery());
    appointmentsCache = Array.isArray(json.data) ? json.data : [];
    _pagination = json.pagination || { page: 1, limit: 10, totalRecords: 0, totalPages: 1 };
    console.log("[admin] recebido:", appointmentsCache.length, "agendamento(s) | pagina", _pagination.page, "de", _pagination.totalPages, "| total:", _pagination.totalRecords);
    syncUrlState();
    renderStats();
    if (!appointmentsCache.length) {
      renderEmptyState();
    } else {
      render();
    }
    renderPagination(_pagination);
    finished = true;
  } catch (e) {
    console.error("[admin] load falhou:", e.message);
    body.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-red-400">Erro ao carregar agendamentos</td></tr>`;
    appointmentsCache = [];
    _pagination = { page: 1, limit: 10, totalRecords: 0, totalPages: 1 };
    renderStats();
    renderPagination(_pagination);
    finished = true;
  } finally {
    if (!finished) {
      body.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-luxe-muted">Nenhum agendamento encontrado.</td></tr>`;
    }
    _loadInFlight = false;
    _loadInFlightSince = 0;
  }
}

function renderStats() {
  // total usa _pagination.totalRecords (total real considerando filtros+busca,
  // independentemente da pagina atual). Cache so tem a pagina atual.
  const total = _pagination.totalRecords || appointmentsCache.length;
  const pending   = appointmentsCache.filter(a => a.status === "pending").length;
  const confirmed = appointmentsCache.filter(a => a.status === "confirmed").length;
  const completed = appointmentsCache.filter(a => a.status === "completed").length;
  // NOVAS MÉTRICAS — pagamento (admin bate o olho no que importa: $ em caixa)
  // Nota: estasMetricas sao apenas da PAGINA ATUAL no cache. Para totalizar,
  // dependeriamos de um endpoint agregador. Por ora, mostramos os da pagina
  // atual (suficiente para operacao do dia-a-dia com paginacao 10/page).
  const paidOnline  = appointmentsCache.filter(a => a.payment_method === "ONLINE"   && a.payment_status === "PAID").length;
  const paidSalon   = appointmentsCache.filter(a => a.payment_method === "IN_PERSON" && a.payment_status === "PAID").length;
  const awaitingPix = appointmentsCache.filter(a => a.payment_method === "ONLINE"   && a.payment_status === "PENDING").length;
  const unpaid      = appointmentsCache.filter(a => a.payment_method === "IN_PERSON" && a.payment_status === "PENDING" && a.status !== "cancelled").length;
  // Faturamento: soma do preco dos agendamentos CONCLUÍDOS cujo pagamento foi efetivado.
  const revenue = appointmentsCache
    .filter(a => a.status === "completed" && a.payment_status === "PAID")
    .reduce((acc, a) => acc + (a.service?.price || 0), 0);
  // Grid assimétrico: 5 cards normais + Faturamento em destaque (lg:col-span-2)
  // Card de Faturamento tem bg gradient dourado + borda dourada proeminente.
  $("#statsBar").innerHTML = `
    <div class="bg-luxe-surface border border-luxe-border rounded-xl p-4">
      <p class="text-xs text-luxe-muted uppercase tracking-wider">Total</p>
      <p class="font-display text-2xl text-luxe-text mt-1">${total}</p>
    </div>
    <div class="bg-luxe-surface border border-luxe-border rounded-xl p-4">
      <p class="text-xs text-luxe-muted uppercase tracking-wider">Pagos no Site</p>
      <p class="font-display text-2xl text-emerald-400 mt-1">${paidOnline}</p>
    </div>
    <div class="bg-luxe-surface border border-luxe-border rounded-xl p-4">
      <p class="text-xs text-luxe-muted uppercase tracking-wider">Aguardando Pix</p>
      <p class="font-display text-2xl text-orange-400 mt-1">${awaitingPix}</p>
    </div>
    <div class="bg-luxe-surface border border-luxe-border rounded-xl p-4">
      <p class="text-xs text-luxe-muted uppercase tracking-wider">Ainda não pagos</p>
      <p class="font-display text-2xl text-luxe-amber mt-1">${unpaid}</p>
    </div>
    <div class="bg-luxe-surface border border-luxe-border rounded-xl p-4">
      <p class="text-xs text-luxe-muted uppercase tracking-wider">Concluídos</p>
      <p class="font-display text-2xl text-luxe-gold mt-1">${completed}</p>
    </div>
    <!-- Card de FATURAMENTO em destaque: ocupa 2 colunas no lg, fundo gradient dourado, borda proeminente -->
    <div class="lg:col-span-2 bg-gradient-to-br from-luxe-gold/15 to-luxe-amber/10 border border-luxe-gold/40 rounded-xl p-4 shadow-lg shadow-luxe-gold/5">
      <p class="text-xs text-luxe-gold/80 uppercase tracking-wider font-semibold">Faturamento</p>
      <p class="font-display text-3xl text-luxe-gold mt-1">${fmtBRL(revenue)}</p>
      <p class="text-xs text-luxe-muted mt-1">Concluídos &amp; pagos</p>
    </div>`;
}

// Renderiza os controles de paginacao (Anterior / Numeração / Próxima).
// Identidade Dark/Gold: botoes com borda sutil, ativo dourado, hover dourado.
function renderPagination(p) {
  const infoEl = $("#paginationInfo");
  const ctrlEl = $("#paginationControls");
  if (!p) {
    if (infoEl) infoEl.textContent = "—";
    if (ctrlEl) ctrlEl.innerHTML = "";
    return;
  }
  if (!infoEl || !ctrlEl) return;
  const { page, limit, totalRecords, totalPages } = p;
  if (totalRecords === 0) {
    infoEl.textContent = "Nenhum registro";
    ctrlEl.innerHTML = "";
    return;
  }
  const from = (page - 1) * limit + 1;
  const to = Math.min(page * limit, totalRecords);
  infoEl.textContent = `Mostrando ${from}–${to} de ${totalRecords} registro(s)`;

  // Monta os numeros de pagina (janela de 5 em torno do atual).
  ctrlEl.innerHTML = "";
  const btnBase = "px-2.5 py-1 text-xs rounded-md border transition";
  const btnNorm = `${btnBase} border-luxe-border text-luxe-muted hover:text-luxe-gold hover:border-luxe-gold/50`;
  const btnActv = `${btnBase} border-luxe-gold/60 bg-luxe-gold/15 text-luxe-gold font-semibold`;
  const btnDis  = `${btnBase} border-luxe-border/50 text-luxe-muted/40 cursor-not-allowed`;

  // Anterior
  const prev = document.createElement("button");
  prev.textContent = "Anterior";
  prev.setAttribute("aria-label", "Página anterior");
  prev.className = page <= 1 ? btnDis : btnNorm;
  if (page > 1) prev.addEventListener("click", () => { _page = page - 1; syncUrlState(); load(); });
  ctrlEl.appendChild(prev);

  // Numeros (janela: 5 em volta do atual, com elipses se necessario)
  const nums = pageNumbers(page, totalPages);
  nums.forEach(n => {
    if (n === "…") {
      const span = document.createElement("span");
      span.textContent = "…";
      span.className = "px-1 text-luxe-muted text-xs";
      ctrlEl.appendChild(span);
    } else {
      const b = document.createElement("button");
      b.textContent = String(n);
      b.setAttribute("aria-label", `Página ${n}`);
      b.className = n === page ? btnActv : btnNorm;
      if (n !== page) b.addEventListener("click", () => { _page = n; syncUrlState(); load(); });
      ctrlEl.appendChild(b);
    }
  });

  // Proxima
  const next = document.createElement("button");
  next.textContent = "Próxima";
  next.setAttribute("aria-label", "Próxima página");
  next.className = page >= totalPages ? btnDis : btnNorm;
  if (page < totalPages) next.addEventListener("click", () => { _page = page + 1; syncUrlState(); load(); });
  ctrlEl.appendChild(next);
}

// Gera array de numeros de pagina visiveis com elipses ("…") em janelas largas.
// Ex: page=5, totalPages=20 => [1, "…", 3, 4, 5, 6, 7, "…", 20]
function pageNumbers(page, totalPages) {
  const window_ = 2; // 2 antes + 2 depois = 5 visiveis em torno do atual
  const nums = [];
  const add = (n) => nums.push(n);
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) add(i);
    return nums;
  }
  add(1);
  const left = Math.max(2, page - window_);
  const right = Math.min(totalPages - 1, page + window_);
  if (left > 2) add("…");
  for (let i = left; i <= right; i++) add(i);
  if (right < totalPages - 1) add("…");
  add(totalPages);
  return nums;
}

function render() {
  const body = $("#rowsBody");
  if (!appointmentsCache.length) {
    const d = $("#fDate").value;
    const dateLabel = d ? new Date(d + "T00:00:00").toLocaleDateString("pt-BR", { day:"2-digit", month:"2-digit", year:"numeric" }) : "hoje";
    body.innerHTML = `<tr><td colspan="7" class="px-4 py-10 text-center text-luxe-muted">Nenhum agendamento encontrado para <span class="text-luxe-gold font-medium">${dateLabel}</span>.</td></tr>`;
    return;
  }
  body.innerHTML = "";
  appointmentsCache.forEach(a => {
    const tr = document.createElement("tr");
    tr.className = "table-row border-t border-luxe-border align-top";
    // Coluna "Status Geral" unificada: badge primario (status operacional) +
    // subtitulo financeiro (texto menor em text-xs text-luxe-muted).
    // - cancelled: so badge "Cancelado"
    // - draft: so badge "Aguardando Pix" (subtitle "Pix pendente" seria redundante)
    // - demais: badge + subtitle financeiro
    const statusGeralHtml = (a.status === "cancelled" || a.status === "draft")
      ? statusBadge(a.status)
      : `${statusBadge(a.status)}<div class="mt-1">${financialSubtitle(a)}</div>`;

    // Badge de CARGO do cliente (VIP / Membro):
    // - Se client.role === "VIP" -> badge dourado "VIP"
    // - Senao -> badge sutil "Membro"
    const clientRole = a.client?.role || "Membro";
    const roleBadge = clientRole === "VIP"
      ? '<span class="badge badge-vip"><span class="badge-dot"></span>VIP</span>'
      : '<span class="badge badge-membro"><span class="badge-dot"></span>Membro</span>';

    // Coluna ACOES: dropdown minimalista (3 pontinhos) — menu flutuante sob demanda.
    const actionsHtml = renderActionsDropdown(a);

    tr.innerHTML = `
      <td class="px-4 py-3">
        <p class="font-medium flex items-center gap-2">
          ${escapeHtml(a.client_name)}
          ${roleBadge}
        </p>
        <p class="text-xs text-luxe-muted sm:hidden">${escapeHtml(a.client_phone)}</p>
      </td>
      <td class="px-4 py-3 hidden sm:table-cell text-luxe-muted">${escapeHtml(a.client_phone)}</td>
      <td class="px-4 py-3">
        <p class="font-medium">${escapeHtml(a.service?.title || "-")}</p>
        <p class="text-xs text-luxe-muted">${a.service ? fmtBRL(a.service.price) + " · " + (a.service.duration_minutes + "min") : ""}</p>
      </td>
      <td class="px-4 py-3 hidden md:table-cell text-luxe-muted">${escapeHtml(a.barber?.name || "-")}</td>
      <td class="px-4 py-3">
        <p class="font-medium">${fmtDate(a.start_time)}</p>
        <p class="text-xs text-luxe-muted">${fmtTime(a.start_time)} - ${fmtTime(a.end_time)}</p>
        <p class="text-xs text-luxe-muted/70 mt-1">Registrado em: ${fmtDate(a.created_at)} ${fmtTime(a.created_at)}</p>
      </td>
      <td class="px-4 py-3">${statusGeralHtml}</td>
      <td class="px-4 py-3 text-right">${actionsHtml}</td>`;
    body.appendChild(tr);
  });
  // Liga os botoes de toggle do dropdown (classe .actions-toggle).
  $$("#rowsBody .actions-toggle").forEach(btn => btn.addEventListener("click", onToggleActions));
}

// =============================================================
// Dropdown de ACOES minimalista (sem libs, Vanilla JS + Tailwind)
//
// Cada linha da tabela tem um botao "..." (3 pontinhos verticais).
// Ao clicar, abre um menu flutuante (absolute z-50) com as acoes:
//   - Confirmar  (disabled se status in [confirmed, completed, cancelled, draft])
//   - Concluir   (disabled se status in [completed, cancelled, draft])
//   - Reabrir    (disabled se status in [pending])
//   - Cancelar   (disabled se status in [cancelled, completed, draft])
//
// Comportamento:
//   - So um dropdown aberto por vez (qualquer outro aberto e fechado).
//   - Click fora do menu fecha o menu (listener global em document).
//   - Click numa acao fecha o menu apos despachar onChange.
//   - Menu posicionado absolute right-0 mt-1 (logo abaixo do botao).
// =============================================================
function renderActionsDropdown(a) {
  const id = a.id;
  const isDisabled = (action) => {
    if (action === "confirmed") return ["confirmed","completed","cancelled","draft"].includes(a.status);
    if (action === "completed") return ["completed","cancelled","draft"].includes(a.status);
    if (action === "pending")   return !["confirmed","completed"].includes(a.status);
    if (action === "cancelled") return ["cancelled","completed","draft"].includes(a.status);
    return true;
  };
  const item = (action, label, colorClass) => {
    const dis = isDisabled(action);
    return `<button data-id="${id}" data-action="${action}" ${dis ? "disabled" : ""}
      class="actions-item w-full text-left px-3 py-2 text-xs rounded-md ${colorClass} ${dis ? "opacity-30 cursor-not-allowed" : "hover:bg-luxe-card cursor-pointer"} transition">
      ${label}
    </button>`;
  };
  return `
    <div class="relative inline-block actions-dropdown">
      <button type="button" class="actions-toggle p-1.5 rounded-md text-luxe-muted hover:text-luxe-text hover:bg-luxe-card transition" title="Ações" aria-label="Ações">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-5 h-5">
          <circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/>
        </svg>
      </button>
      <div class="actions-menu hidden absolute right-0 mt-1 w-40 bg-luxe-card border border-luxe-border rounded-md shadow-xl shadow-black/40 z-50 p-1 text-luxe-text">
        ${item("confirmed", "Confirmar", "text-emerald-300")}
        ${item("completed", "Concluir",  "text-luxe-gold")}
        ${item("pending",   "Reabrir",   "text-luxe-muted")}
        ${item("cancelled", "Cancelar",  "text-red-300")}
      </div>
    </div>`;
}

// Toggle do dropdown (abre/fecha). So um aberto por vez.
function onToggleActions(e) {
  e.stopPropagation();
  const btn = e.currentTarget;
  const dropdown = btn.closest(".actions-dropdown");
  const menu = dropdown.querySelector(".actions-menu");
  // Fecha todos os outros menus abertos.
  $$(".actions-menu").forEach(m => { if (m !== menu) m.classList.add("hidden"); });
  menu.classList.toggle("hidden");
}

// Click fora do menu fecha todos os menus. Click numa acao despacha onChange.
// Listener global (registrado uma vez no DOMContentLoaded).
function closeAllActionsMenus() {
  $$(".actions-menu").forEach(m => m.classList.add("hidden"));
}

async function onChange(btn) {
  const id = btn.dataset.id;
  const action = btn.dataset.action;
  // Anti-double-click: ignora clique se ja em andamento.
  if (btn.disabled) return;
  btn.disabled = true;
  const orig = btn.innerHTML;
  // Spinner inline durante o fetch (botao do dropdown tem texto, entao spinner + texto)
  btn.innerHTML = `<svg class="btn-spinner inline-block w-3 h-3 mr-1 align-[-2px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56" stroke-linecap="round"/></svg>${escapeHtml(orig)}`;
  try {
    const r = await apiPatch(`/admin/appointments/${id}`, { status: action });
    if (!r.ok) throw new Error(r.message || "Falha");
    // Atualiza cache localmente (status/payment_status payment_method podem ter mudado).
    // IMPORTANTE: quando action="completed", o backend seta payment_status="PAID"
    // (ver appointmentService.updateAppointmentStatus). Sincronizamos isso no cache
    // para o faturamento e os badges atualizarem na hora, sem precisar de reload.
    const appt = appointmentsCache.find(a => a.id === id);
    if (appt) {
      appt.status = action;
      // Se o backend retornou objeto atualizado em r.data, sincroniza payment_*
      if (r.data) {
        appt.payment_status = r.data.payment_status ?? appt.payment_status;
        appt.payment_method = r.data.payment_method ?? appt.payment_method;
      } else if (action === "completed" && appt.payment_status === "PENDING") {
        // Defensivo: se backend nao retornou dados mas concluiu, assume PAID.
        appt.payment_status = "PAID";
      }
    }
    // Fecha o dropdown apos a acao (antes do re-render para evitar flicker do menu aberto)
    closeAllActionsMenus();
    renderStats(); render();
    const actionLabel = { confirmed: "confirmado", completed: "concluído", pending: "reaberto", cancelled: "cancelado" }[action] || action;
    window.toast.success("Agendamento " + actionLabel + ".");
  } catch (e) {
    window.toast.error(e.message);
    // Restaura botao no menu (reabre menu para o admin ver o estado anterior)
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

function escapeHtml(s) {
  // CORRECAO DE XSS (B9): antes deste fix, este mapa era no-op para & < > "
  // ('&': '&', '<': '<', '>': '>', '"': '"') — nenhum caractere era escapado.
  // Client-name="<script>alert(1)</script>" caia direto no innerHTML do
  // painel admin. Agora todos os 5 caracteres perigosos sao escapados
  // conforme OWASP (HTML entity encoding).
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s ?? '').replace(/[&<>"']/g, (c) => map[c]);
}

// --- Eventos ---
// Botao "Atualizar" removido do HTML — listener defensivo caso ainda exista em cache
// do navegador. SSE agora cuida do refresh automatico.
const refreshBtnLegacy = $("#refreshBtn");
if (refreshBtnLegacy) refreshBtnLegacy.addEventListener("click", load);

$("#logoutBtn").addEventListener("click", () => {
  sessionStorage.removeItem(ACCESS_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
  sessionStorage.removeItem(USER_KEY);
  window.location.href = "/login";
});

// Click fora do dropdown fecha todos os menus. Click numa acao despacha onChange
// e fecha o menu (apos a acao completar).
document.addEventListener("click", (e) => {
  // Se o clique veio de dentro de um .actions-menu e tem [data-action] (item de acao):
  const actionBtn = e.target.closest(".actions-item[data-action]");
  if (actionBtn && !actionBtn.disabled) {
    onChange(actionBtn);
    return; // onChange fecha o menu apos completar
  }
  // Se o clique veio de um .actions-toggle (botao "..." que abre/fecha): deixa
  // onToggleActions cuidar (registered separadamente por linha em render()).
  if (e.target.closest(".actions-toggle")) return;
  // Click fora de qualquer dropdown: fecha todos.
  closeAllActionsMenus();
});

// ESC fecha todos os menus abertos.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeAllActionsMenus();
});

$("#todayBtn").addEventListener("click", () => {
  _filterMode = "specific";
  _page = 1;
  $("#fDate").value = isoDayOffset(0);
  $("#dateHint").classList.add("hidden");
  syncUrlState();
  load();
});
$("#tomorrowBtn").addEventListener("click", () => {
  _filterMode = "specific";
  _page = 1;
  $("#fDate").value = isoDayOffset(1);
  $("#dateHint").classList.add("hidden");
  syncUrlState();
  load();
});
$("#allBtn").addEventListener("click", () => {
  _filterMode = "upcoming";
  _page = 1;
  $("#fDate").value = ""; // input date nao aceita "upcoming", mantemos vazio
  $("#dateHint").classList.remove("hidden");
  syncUrlState();
  load();
});
$("#fDate").addEventListener("change", () => {
  _filterMode = "specific";
  _page = 1;
  $("#dateHint").classList.add("hidden");
  syncUrlState();
  load();
});
$("#clearBtn").addEventListener("click", () => {
  _filterMode = "specific";
  _search = "";
  _page = 1;
  const si = $("#searchInput"); if (si) si.value = "";
  $("#fDate").value = isoDayOffset(0); $("#fBarber").value = ""; $("#fStatus").value = "";
  $("#dateHint").classList.add("hidden");
  syncUrlState();
  load();
});
$("#fBarber").addEventListener("change", () => { _page = 1; syncUrlState(); load(); });
$("#fStatus").addEventListener("change", () => { _page = 1; syncUrlState(); load(); });

// =============================================================
// BUSCA GLOBAL COM DEBOUNCE (300ms) + SPINNER SUTIL
//
// - Input #searchInput dispara debounce de 300ms antes de chamar load().
// - Durante o debounce + fetch, mostra #searchSpinner (SVG girando) na barra.
// - Cada nova digitacao reseta o debounce (nao chama load a cada tecla).
// - Search sempre volta para pagina 1 (nova busca => novos resultados).
// =============================================================
let _searchDebounce = null;
const searchInput = $("#searchInput");
if (searchInput) {
  searchInput.addEventListener("input", (e) => {
    const val = e.target.value;
    // Mostra spinner imediatamente (mesmo durante debounce)
    const sp = $("#searchSpinner");
    if (sp) sp.classList.remove("hidden");
    // Limpa debounce anterior (evita chamar load a cada tecla)
    if (_searchDebounce) clearTimeout(_searchDebounce);
    _searchDebounce = setTimeout(() => {
      _search = val.trim();
      _page = 1; // nova busca => sempre volta p/ pagina 1
      syncUrlState();
      load();
      // Esconde spinner apos o load iniciado (load() esconde ao completar via finally)
      if (sp) sp.classList.add("hidden");
    }, 300);
  });
}

// =============================================================
// Botao EXPORTAR RELATORIO (CSV)
//
// Faz fetch a /api/v1/admin/export com os mesmos filtros+busca atuais
// (IGNORA paginacao — exporta TODOS os registros match dos filtros).
// Download via Blob + URL.createObjectURL (navegador trata como arquivo).
// =============================================================
const exportBtn = $("#exportBtn");
if (exportBtn) {
  exportBtn.addEventListener("click", async () => {
    const orig = exportBtn.innerHTML;
    exportBtn.disabled = true;
    exportBtn.innerHTML = `<svg class="btn-spinner inline-block w-4 h-4 mr-1 align-[-2px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56" stroke-linecap="round"/></svg>Gerando...`;
    try {
      // Constroi query SEM paginacao (export = todos registros match dos filtros)
      const p = new URLSearchParams();
      if (_filterMode === "upcoming") {
        p.set("range", "upcoming");
      } else {
        const d = $("#fDate").value;
        if (d) p.set("date", d);
      }
      const b = $("#fBarber").value; if (b) p.set("barber_id", b);
      const s = $("#fStatus").value; if (s) p.set("status", s);
      if (_search) p.set("search", _search);
      const qs = p.toString() ? "?" + p.toString() : "";
      // Fetch autenticado (authHeaders injeta Bearer token)
      let res = await fetch(`${API}/admin/export${qs}`, { headers: authHeaders() });
      if (res.status === 401) {
        await refreshAdminAccess();
        res = await fetch(`${API}/admin/export${qs}`, { headers: authHeaders() });
      }
      if (!res.ok) throw new Error("Falha no export");
      const blob = await res.blob();
      triggerCsvDownload(blob);
      if (window.toast) window.toast.success("Relatório CSV exportado.");
    } catch (e) {
      if (window.toast) window.toast.error(e.message || "Erro ao exportar.");
    } finally {
      exportBtn.disabled = false;
      exportBtn.innerHTML = orig;
    }
  });
}

// Dispara download do CSV no navegador via Blob + <a download>.
function triggerCsvDownload(blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `agendamentos_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}

// popstate: admin volta/avancou no historico do browser (botao Voltar do browser)
// — restaura filtros/search/page da URL e recarrega a tabela.
window.addEventListener("popstate", () => {
  readUrlState();
  load();
});

window.addEventListener("DOMContentLoaded", () => {
  try {
    const user = JSON.parse(sessionStorage.getItem(USER_KEY) || "null");
    if (user) {
      $("#userName").textContent = user.name || user.username;
      $("#userRole").textContent = user.role || "admin";
      $("#userInfo").classList.remove("hidden");
    }
  } catch {}

  // Default: "Próximos 30 dias" (mostra TODOS os agendamentos incluindo drafts
  // para datas futuras — antes default era "hoje" e escondia agendamentos de
  // outros dias, fazendo parecer que o agendamento "sumiu").
  // Se URL trouxer ?date=..., ?range=upcoming, etc., readUrlState sobrescreve.
  _filterMode = "upcoming";
  $("#fDate").value = "";
  $("#dateHint").classList.remove("hidden");

  // Restaura filtros/search/page da URL (apos F5 ou link compartilhado).
  // Se URL trouxer ?date=...,?search=...,?page=..., sobrescreve os defaults.
  readUrlState();

  $("#fBarber").value = $("#fBarber").value || ""; $("#fStatus").value = $("#fStatus").value || "";
  loadBarberFilter();
  load();

  // ANTES de iniciar SSE: valida o token atual (15min). Se expirou entre o
  // login e o carregamento da pagina, refresh primeiro. Sem isso, SSE nasce
  // ja com 401 e o onError tem que detectar + refresh — funciona mas adiciona
  // latencia. Mais robusto fazer refresh preemptivo se necessario.
  startSSEWithFreshToken();
});

// Valida o token atual; se expirado, refresh primeiro; depois startSSE.
async function startSSEWithFreshToken() {
  const currentToken = sessionStorage.getItem(ACCESS_KEY) || "";
  if (!currentToken) {
    console.warn("[sse] sem token ao iniciar — nao conecta SSE");
    return;
  }
  // Decodifica payload do JWT para checar exp (sem validar assinatura client-side).
  // Se faltar < 60s para expirar ou ja expirou, faz refresh preemptivo.
  try {
    const payloadB64 = currentToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    const secsToExpire = (payload.exp || 0) - nowSec;
    console.log(`[sse] token atual expira em ${secsToExpire}s`);
    if (secsToExpire < 60) {
      console.log("[sse] token prestes a expirar ou expirado — refresh preemptivo");
      try {
        await refreshAdminAccess();
        console.log("[sse] refresh preemptivo OK — iniciando SSE com token novo");
      } catch (e) {
        console.warn("[sse] refresh preemptivo falhou:", e.message, "— tentando SSE com token atual mesmo assim");
      }
    }
  } catch (e) {
    console.warn("[sse] nao foi possivel decodificar JWT para checar exp:", e.message);
  }
  startSSE();
}

// =============================================================
// SSE (Server-Sent Events) — atualizacao em tempo real do painel admin
//
// O backend (src/services/realtime.ts) broadcasta eventos quando:
//   - um cliente cria um agendamento (ou rascunho de Pix)
//   - o pagamento Pix de um rascunho e confirmado (draft -> pending)
//   - o admin altera status (confirmado/concluido/cancelado)
//
// Quando o painel admin recebe um evento SSE:
//   1) Verifica se NAO ha modais abertos que o admin esteja interagindo
//      (toast visivel OU modal de confirmacao). Se hover, SHELVE o evento
//      para "reprocessar" apos fechar (evita re-render durante interacao).
//   2) Faz um load() "silencioso" — GET /admin/appointments com os filtros
//      atuais. O load() so recluida a tabela se o snapshot mudou (diff do
//      cache), evitando flicker. Scroll e selecionaveis sao preservados.
//
// Reconexao: EventSource reconecta sozinho (com backoff nativo). Se falhar
// exaustivamente (proxy antigo sem SSE suportado), fazemos fallback para
// polling (setInterval de 30s) que e inferiror mais robusto.
// =============================================================

let _sse = null;             // instancia EventSource
let _sseReconnectAttempts = 0;
let _sseFallbackPolling = null; // setInterval de fallback (polling)
let _pendingShelvedEvents = 0;  // eventos recebidos durante interacao, reprocessados depois

// Hash simples do cache para detectar se algo realmente mudou (evita
// re-render desnecessario se o snapshot do backend for identico).
function cacheSignature() {
  // Combina status + payment_status + start_time + service/barber de cada appt.
  // ID + versao implicita: se algun desses mudou, hash muda -> re-render.
  return appointmentsCache.map(a =>
    `${a.id}|${a.status}|${a.payment_method}|${a.payment_status}|${a.start_time}|${a.service?.title}|${a.barber?.name}`
  ).join("||");
}

// Verifica se ha algo bloquando re-render no momento.
//
// SIMPLIFICADO (v2): so bloqueia se um botao de acao estiver em loading
// (admin clicou em Confirmar/Concluir/Cancelar ha poucos instantes e espera
// resposta do PATCH). Toast visivel NAO bloqueia mais — toast e efemero e
// pode estar visivel por 1.8s apos uma acao, o que faria shelvar eventos
// legitimos de novos agendamentos chegando. O re-render suave (renderSoft)
// preserva scroll/modais de qualquer forma.
function isInteractingWithOverlay() {
  // Botao de acao em loading (admin acabou de clicar, espera PATCH voltar)
  const inFlightBtn = document.querySelector('#rowsBody button[data-action][disabled] .btn-spinner');
  if (inFlightBtn) return true;
  // <dialog> aberto (futuro modal de confirmacao)
  const openDialog = document.querySelector("dialog[open]");
  if (openDialog) return true;
  return false;
}

// "load silent": re-faz GET /admin/appointments com filtros/search/page atuais
// e compara com cache. So re-renderiza se o hash mudou — evita flicker e
// perda de scroll. Respeita o mesmo lock de load() para nao competir.
//
// GATE DE SSE: o silentRefresh respeita SEMPRE a busca/pagina atuais do admin
// (variaveis _search + _page + filtros DOM). Se o admin esta na pagina 3
// buscando "Pedro" e um evento SSE chega de um novo agendamento do "Lucas",
// o silentRefresh fara GET com search="pedro"&page=3 — os resultados do "Lucas"
// NAO entrarao na tabela (nao match a busca). Isto e CORETO: o admin nao deve
// ver a tabela ser repopulada com dados que nao pertencem ao filtro atual.
// O evento SSE so serve como TRIGGER ("houve mudanca no banco") — a decisao
// se a mudanca afeta a pagina atual e do backend (via query com filtros).
//
// ANTI-TRAVAMENTO: se _loadInFlight estiver true ha mais de 10s, considera
// travado (ex.: GET pendurou) e força o silentRefresh a rodar mesmo assim.
// Evita que um request pendente bloqueie forever todos os eventos SSE.
// (_loadInFlightSince declarado em load() acima.)
async function silentRefresh() {
  console.log("[sse] silentRefresh() chamado (search:", _search, "| page:", _page + ")");
  const now = Date.now();
  const stalled = _loadInFlight && _loadInFlightSince && (now - _loadInFlightSince > 10000);
  if (stalled) {
    console.warn("[sse] _loadInFlight travado ha >10s — forçando silentRefresh");
    _loadInFlight = false;
    _silentLoading = false;
  }
  if (_loadInFlight || _silentLoading) {
    console.log("[sse] silentRefresh pulado (outro load em andamento)");
    return;
  }
  _silentLoading = true;
  _loadInFlight = true;
  _loadInFlightSince = now;
  const beforeSignature = cacheSignature();
  try {
    const json = await apiGetRaw("/admin/appointments" + buildQuery());
    const newCache = Array.isArray(json.data) ? json.data : [];
    const newPagination = json.pagination || _pagination;
    appointmentsCache = newCache;
    _pagination = newPagination;
    const afterSignature = cacheSignature();
    console.log("[sse] signature mudou?", beforeSignature !== afterSignature, "| antes:", beforeSignature.length, "chars | depois:", afterSignature.length, "chars");
    if (beforeSignature !== afterSignature) {
      renderStats();
      if (!appointmentsCache.length) {
        renderEmptyState();
      } else {
        renderSoft();
      }
      renderPagination(_pagination);
      pulseLiveIndicator();
      console.log("[sse] tabela re-renderizada (sucesso)");
    } else {
      console.log("[sse] sem mudanca real — nao re-renderiza");
    }
  } catch (e) {
    console.warn("[sse] silentRefresh falhou:", e.message);
  } finally {
    _silentLoading = false;
    _loadInFlight = false;
    _loadInFlightSince = 0;
  }
}

// Re-render "soft" do tbody: so recria as linhas se necessario, preservando
// o scroll atual. Nao toasta em modais abertos (chamado so apos isInteractingWithOverlay==false).
function renderSoft() {
  // Captura posicao atual do scroll para restaurar apos re-render
  const scrollY = window.scrollY;
  const scrollX = window.scrollX;
  // Reusa o render() existente (ja e smooth: so recria innerHTML do tbody)
  render();
  // Restaura scroll (render nao deve mexer, mas garantimos)
  window.scrollTo({ top: scrollY, left: scrollX, behavior: "auto" });
}

// Pulse sutil no indicador "live" — feedback visual de "atualizou agora".
function pulseLiveIndicator() {
  const el = $("#liveIndicator");
  if (!el) return;
  el.classList.remove("live-pulse");
  void el.offsetWidth; // force reflow para reiniciar a animacao
  el.classList.add("live-pulse");
}

// Destrava eventos shelvados (apos overlay fechar) — reprocessa silentRefresh
function flushShelvedEvents() {
  if (_pendingShelvedEvents > 0) {
    _pendingShelvedEvents = 0;
    silentRefresh();
  }
}

// Monitor: quando overlays fecham, dispara flush dos eventos shelvados.
// Idealmente ligado ao callback de fechar do toast/modal; aqui usamos um
// observer lightweight para nao depender de API de toast caso mude.
const overlayObserver = new MutationObserver(() => {
  if (_pendingShelvedEvents > 0 && !isInteractingWithOverlay()) {
    flushShelvedEvents();
  }
});
window.addEventListener("DOMContentLoaded", () => {
  const root = document.body;
  overlayObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
});

// Inicia conexao SSE. Se falhar repetidamente (proxy sem SSE), cai p/ polling.
//
// ANTI-TOKEN-EXPIRADO: o EventSource envia o access token na URL (?token=...).
// Access tokens sao curtos (15min). Quando expiram, o servidor responde 401
// e o EventSource fica em loop de reconexao (pegando 401 repetidamente).
// INTERCEPTAMOS via onerror: detectamos 401 (verificando readyState/network),
// chamamos refreshAdminAccess() para pegar novo access token, e recriamos o
// EventSource com o novo token. So caimos para polling apos falha real de rede
// (5 tentativas consecutivas sem relacao a autenticacao).
function startSSE() {
  if (_sse) { try { _sse.close(); } catch {} _sse = null; }
  if (_sseFallbackPolling) { clearInterval(_sseFallbackPolling); _sseFallbackPolling = null; }

  const token = sessionStorage.getItem(ACCESS_KEY) || "";
  if (!token) {
    console.warn("[sse] sem token — nao iniciando SSE");
    return;
  }
  console.log("[sse] iniciando conexao SSE...");

  _connectSSEWithToken(token);
}

// Refatorado: conexao real com token JA EM MAOS (permite recriar com novo token
// apos refresh sem chamar startSSE de novo).
let _sse401RetryPending = false;
function _connectSSEWithToken(token) {
  const url = `${API}/admin/stream?token=${encodeURIComponent(token)}`;
  console.log("[sse] connect URL:", url.replace(/token=[^&]+/, "token=***REDACTED***"));

  try {
    _sse = new EventSource(url);
    console.log("[sse] EventSource criado:", _sse.readyState, "(0=connecting, 1=open)");
  } catch (e) {
    console.warn("[sse] EventSource nao suportado — fallback p/ polling:", e.message);
    startPollingFallback();
    return;
  }

  _sse.onopen = () => {
    console.log("[sse] CONECTADO (onopen) | readyState:", _sse?.readyState);
    _sseReconnectAttempts = 0;
    _sse401RetryPending = false;
    setLiveIndicator(true);
  };

  _sse.onmessage = (ev) => {
    console.log("[sse] raw data recebida:", ev.data?.slice(0, 200));
    try {
      const data = JSON.parse(ev.data);
      if (data.type === "hello") {
        console.log("[sse] hello do servidor:", data.message);
        return;
      }
      console.log("[sse] evento real:", data.type, "| appt:", data.appointmentId, "| summary:", JSON.stringify(data.summary));
      if (isInteractingWithOverlay()) {
        _pendingShelvedEvents++;
        console.log("[sse] overlay/btn em loading ativo — evento shelvado (total:", _pendingShelvedEvents + ")");
        return;
      }
      silentRefresh();
    } catch (e) {
      console.warn("[sse] falha ao parsear evento:", e.message, "| raw:", ev.data);
    }
  };

  _sse.onerror = () => {
    console.warn("[sse] erro na conexao | readyState:", _sse?.readyState, "| tentativas:", _sseReconnectAttempts);
    setLiveIndicator(false);
    _sseReconnectAttempts++;

    // 1) TENTATIVA DE REFRESH TOKEN (401 provavel):
    // EventSource nativo nao nos da o HTTP status code, mas se a conexao falhar
    // instantaneamente apos open (readyState 0 ou 2), provavelmente e 401 de
    // token expirado. Tentamos refreshAdminAccess() UMA vez antes de desistir.
    if (!_sse401RetryPending && _sseReconnectAttempts <= 2) {
      _sse401RetryPending = true;
      console.log("[sse] tentando refresh de token apos erro (provavel 401)...");
      refreshAdminAccess()
        .then((newToken) => {
          console.log("[sse] refresh OK — recriando EventSource com novo token");
          try { _sse?.close(); } catch {}
          _sse = null;
          _sse401RetryPending = false;
          // Reset das tentativas para nao contar a reconexao com novo token
          _sseReconnectAttempts = 0;
          _connectSSEWithToken(newToken);
        })
        .catch((e) => {
          console.warn("[sse] refresh falhou:", e.message, "— indo para polling fallback");
          _sse401RetryPending = false;
          try { _sse?.close(); } catch {}
          _sse = null;
          // Limpa sessao e manda admin pro login
          sessionStorage.removeItem(ACCESS_KEY);
          sessionStorage.removeItem(REFRESH_KEY);
          sessionStorage.removeItem(USER_KEY);
          window.location.replace("/login");
        });
      return;
    }

    // 2) APOS 5 FALHAS SEM RELACAO A AUTH (refresh falhou): cai p/ polling.
    if (_sseReconnectAttempts >= 5) {
      console.warn("[sse] 5 falhas consecutivas — desistindo e caindo p/ polling fallback");
      try { _sse.close(); } catch {}
      _sse = null;
      startPollingFallback();
    }
    // Caso contrario: EventSource ja faz backoff nativo e reconecta sozinho.
  };

  setTimeout(() => {
    if (_sse && _sse.readyState === 0) {
      console.warn("[sse] ainda CONNECTING apos 5s — proxy pode estar segurando ou 401");
    }
  }, 5000);
}

// Fallback: polling caso SSE nao disponivel (proxy antigo / browser sem EventSource).
// Intervalo de 30s — balanceia "tempo real percetivel" com "nao sobrecarregar o bd".
function startPollingFallback() {
  if (_sseFallbackPolling) clearInterval(_sseFallbackPolling);
  setLiveIndicator(false, "poll");
  console.log("[sse] fallback: polling a cada 30s");
  _sseFallbackPolling = setInterval(() => {
    if (!isInteractingWithOverlay()) silentRefresh();
    else _pendingShelvedEvents++;
  }, 30000);
}

// Atualiza indicador visual "LIVE" no header. Em prod pol mucho o log, mas
// util em dev para confirmar que a conexao esta aberta.
function setLiveIndicator(live, mode) {
  const el = $("#liveIndicator");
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
