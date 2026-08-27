// =============================================================
// Service: Appointments (criacao + listagem admin + update status)
// Regra critica: NEHUM agendamento em conflito (overbook) para o
// mesmo barbeiro. Validacao feita no banco.
// =============================================================
import { prisma } from "../config/prisma";
import { getServiceOrThrow } from "./serviceService";
import { getBarberOrThrow } from "./barberService";
import { AppError } from "../utils/AppError";
import { isWithinBusinessHours, overlaps } from "../utils/time";
import { notifyAppointmentConfirmed } from "./notificationService";
import { broadcast } from "./realtime";
import { env } from "../config/env";
import { checkQuotaAvailability } from "./subscriptionService";

// Helper: contains case-insensitive compativel entre SQLite e Postgres.
//
// SQLite NAO suporta o argumento `mode: "insensitive"` no Prisma (gera erro
// PrismaClientValidationError). Porem, SQLite ja faz contains case-insensitive
// por padrao (sua collation default e NOCASE para ASCII). Logo, basta usar
// `contains: term` sem `mode`.
//
// Postgres JA suporta `mode: "insensitive"` (e necessario porque o padrao do
// Postgres e case-sensitive). Usamos `mode: "insensitive"` em Postgres.
//
// Detectamos via DATABASE_URL: se comecar com "file:" => SQLite; caso contrario
// (postgres://,postgresql://) => Postgres.
function ciContains(term: string): { contains: string; mode?: "insensitive" } {
  const isPostgres = !/^file:/.test(env.DATABASE_URL || "");
  if (isPostgres) return { contains: term, mode: "insensitive" };
  return { contains: term }; // SQLite: contains ja e CI por padrao
}

export interface CreateAppointmentInput {
  client_name: string;
  client_phone: string;
  service_id: string;
  barber_id: string;
  start_time: string; // ISO (vindo do front gerado pela rota de availability)
  client_id?: string | null; // opcional: se cliente logado, vincula
  payment_method?: "ONLINE" | "IN_PERSON" | "SUBSCRIPTION"; // default IN_PERSON
}

// Cria agendamento com checagem atomica de conflito.
//
// CORRECAO DE OVERBOOK (race condition): a checagem de conflito
// (findMany) e a insercao (create) AGORA rodam dentro da mesma
// transacao do Prisma (prisma.$transaction(async (tx) => { ... })).
// Antes, eram duas chamadas separadas — duas requisicoes simultaneas
// para o mesmo slot poderiam ambas passar pela checagem e ambas criar,
// gerando double-booking. Com a transacao, a janela de race e
// eliminada no SQLite single-writer e drasticamente reduzida em
// Postgres (idealmente use isolationLevel "Serializable" em producao).
//
// Helper reutilizavel: nomes seguros de campos do Cliente que podem ser
// expostos nas respostas (sem o hash bcrypt da senha). Era um bug de
// seguranca: `include: { client: true }` vazava o `password` na JSON.
const CLIENT_PUBLIC_FIELDS = { select: { id: true, name: true, email: true, phone: true, role: true } };
const APPOINTMENT_INCLUDE = { service: true, barber: true, client: CLIENT_PUBLIC_FIELDS };

export async function createAppointment(input: CreateAppointmentInput) {
  const service = await getServiceOrThrow(input.service_id);
  const barber = await getBarberOrThrow(input.barber_id);

  const start = new Date(input.start_time);
  if (isNaN(start.getTime())) throw new AppError("start_time invalido", 400);

  const end = new Date(start.getTime() + service.duration_minutes * 60 * 1000);


  // 1) Validar expediente (regras por dia da semana)
  if (!isWithinBusinessHours(start, end)) {
    throw new AppError("Horario fora do expediente (Seg-Sex 17h-23h, Sab-Dom 09h-22h)", 400);
  }

  // 2) Validar passado
  if (start.getTime() < Date.now()) {
    throw new AppError("Nao e possivel agendar para um horario passado", 400);
  }

  // Pagamento: metodo escolhido pelo cliente (default IN_PERSON) e status
  // inicial. Ambos comecam como PENDING:
  //   - IN_PERSON: sera pago no salao (PENDING ate confirmacao manual).
  //     Criado direto como status="pending" (consome a agenda imediatamente).
  //   - ONLINE: criado como status="draft" + payment_status="PENDING". O DRAFT
  //     NAO consome a agenda (a checagem de conflito do create filtra apenas
  //     ["pending","confirmed"], ignorando drafts). Apos a confirmacao do
  //     pagamento do Pix (via webhook ou rota /payments/confirm), o draft e
  //     promovido a "pending" com checagem atomica de conflito (ver
  //     promoteDraftToPending). Isso garante que o agendamento so bloqueie o
  //     horario na agenda QUANDO o pagamento for confirmado de fato.
  //   - SUBSCRIPTION (Clube VIP): cliente tem assinatura ativa + cota semanal
  //     (1 corte/semana). Valida via checkQuotaAvailability(). Se OK, cria
  //     direto como status="pending" + payment_status="PAID" (assinatura cobre)
  //     + quota_week_key="2026-W34" para rastreamento da cota.
  const paymentMethod: "ONLINE" | "IN_PERSON" | "SUBSCRIPTION" =
    input.payment_method === "ONLINE" ? "ONLINE" :
    input.payment_method === "SUBSCRIPTION" ? "SUBSCRIPTION" : "IN_PERSON";
  let initialStatus: "draft" | "pending" = paymentMethod === "ONLINE" ? "draft" : "pending";
  let initialPaymentStatus: "PENDING" | "PAID" = "PENDING";
  let quotaWeekKey: string | null = null;

  // DEFENSE-IN-DEPTH: revalidar client_id (se veio) antes de tentar o create.
  // O middleware optionalClient ja verifica, mas se houver race (cliente
  // deletado entre o optionalClient e o create) ou o service for chamado fora
  // do controller (futuro), evitamos FK constraint violation P2003 -> HTTP 500.
  // Em caso de client_id inexistente, zeramos para null (anonimo) em vez de
  // falhar — o cliente pode agendar anonimamente se a conta foi resetada.
  let clientIdForCreate: string | null = null;
  if (input.client_id) {
    const clientExists = await prisma.client.findUnique({
      where: { id: input.client_id },
      select: { id: true }
    });
    if (clientExists) {
      clientIdForCreate = input.client_id;
    } else {
      console.warn("[appointmentService] client_id fornecido nao existe mais — seguindo como anonimo:", input.client_id);
    }
  }

  // Validacao de COTA para assinantes (Clube VIP — 1 corte/semana).
  // Roda APOS clientIdForCreate estar definido (defense-in-depth acima).
  if (paymentMethod === "SUBSCRIPTION") {
    if (!clientIdForCreate) {
      throw new AppError("Para usar o plano VIP, faca login com sua conta de cliente.", 401);
    }
    const quota = await checkQuotaAvailability(clientIdForCreate, start);
    if (!quota.allowed) {
      throw new AppError(quota.reason || "Cota do plano VIP excedida.", 403);
    }
    // Cota OK: assinatura cobre o corte. Status nasce pending + PAID direto.
    initialPaymentStatus = "PAID";
    quotaWeekKey = quota.week_key || null;
    console.log("[appointmentService] agendamento via SUBSCRIPTION (Clube VIP):", {
      client_id: clientIdForCreate,
      plan: quota.plan_name,
      week_key: quota.week_key
    });
  }

  // 3) Checagem de conflito + criacao DENTRO da mesma transacao (anti-overbook).
  // Atencao: drafts NAO entram na checagem de conflito (status in ["pending","confirmed"]),
  // logo a geracao de dois Pix codes para o mesmo horario e possivel. A protecao
  // contra double-booking apos pagamento e feita em promoteDraftToPending (UPDATE
  // atomico com NOT EXISTS). Em IN_PERSON, como o appt nasce "pending" direto,
  // a checagem abaixo ja protege contra overbook normalmente.
  const dayStart = new Date(start);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(start);
  dayEnd.setUTCHours(23, 59, 59, 999);

  const appointment = await prisma.$transaction(async (tx) => {
    // Busca conflitos dentro da transacao usando tx (mesma unidade de isolamento)
    const conflicting = await tx.appointment.findMany({
      where: {
        barber_id: barber.id,
        status: { in: ["pending", "confirmed"] },
        start_time: { gte: dayStart, lte: dayEnd }
      }
    });

    const hasOverlap = conflicting.some((apt) => overlaps(start, end, apt.start_time, apt.end_time));
    if (hasOverlap) {
      throw new AppError("Conflito de horario: o barbeiro ja possui um agendamento nesse intervalo", 409);
    }

    // Cria dentro da MESMA transacao. Entre a checagem e a criacao ninguem
    // mais consegue inserir (ambas na mesma txn SQLite single-writer).
    return tx.appointment.create({
      data: {
        client_name: input.client_name.trim(),
        client_phone: input.client_phone.trim(),
        client_id: clientIdForCreate,  // defense-in-depth: null se client_id invalido
        service_id: service.id,
        barber_id: barber.id,
        start_time: start,
        end_time: end,
        status: initialStatus,
        payment_method: paymentMethod,
        payment_status: initialPaymentStatus,
        quota_week_key: quotaWeekKey  // null p/ IN_PERSON/ONLINE; "2026-W34" p/ SUBSCRIPTION
      },
      include: APPOINTMENT_INCLUDE
    });
  });

  console.log("[appointmentService] agendamento CRIADO:", {
    id: appointment.id,
    client_name: appointment.client_name,
    start_time: appointment.start_time.toISOString(),
    end_time: appointment.end_time.toISOString(),
    status: appointment.status,
    payment_method: appointment.payment_method
  });

  // Notifica paineis admin conectados via SSE. Novo agendamento (ou rascunho
  // de pagamento Pix) dispara re-render da tabela no admin em tempo real.
  broadcast({
    type: "appointment:created",
    appointmentId: appointment.id,
    summary: {
      status: appointment.status,
      payment_method: appointment.payment_method,
      payment_status: appointment.payment_status,
      client_name: appointment.client_name,
      client_id: appointment.client_id || undefined,
      start_time: appointment.start_time.toISOString()
    }
  });

  return appointment;
}

// =============================================================
// Promove um appointment DRAFT (aguardando pagamento Pix) para PENDING
// (agendamento definitivo). Executada apos confirmacao do pagamento (manual via
// /payments/confirm ou automatica via webhook do Mercado Pago).
//
// PROTECAO ATOMICA CONTRA OVERBOOK POS-PAGAMENTO:
// Como drafts NAO entram na checagem de conflito do create, dois clientespodem
// ter drafts no mesmo horario (ambos geraram Pix). Ao confirmar o pagamento,
// apenas UM pode efetivamente consumir o horario. Fazemos isso com um UPDATE
// condicional atomico em SQL cru: atualiza status de draft -> pending SOMENTE
// se nao existir outro appointment pending/confirmed em conflito. Se outro ja
// foi promovido primeiro, o UPDATE afeta 0 linhas -> retornamos 409.
// =============================================================
export async function promoteDraftToPending(appointmentId: string) {
  const existing = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: APPOINTMENT_INCLUDE
  });
  if (!existing) {
    throw new AppError("Agendamento (draft) nao encontrado", 404);
  }

  // Idempotente: se ja foi promovido (pending/confirmed), simplesmente retorna.
  if (existing.status === "pending" || existing.status === "confirmed") {
    return existing;
  }

  if (existing.status !== "draft") {
    throw new AppError(
      `Agendamento nao pode ser confirmado (status atual: ${existing.status}). Apenas drafts aguardando pagamento podem ser promovidos.`,
      409
    );
  }
  if (existing.payment_method !== "ONLINE") {
    throw new AppError("Promocao automatica de rascunho so e valida para pagamentos ONLINE (Pix).", 400);
  }

  // Validar que o horario original ainda e futuro.
  if (existing.start_time.getTime() < Date.now()) {
    throw new AppError("O horario original ja passou. Reagende um novo horario.", 400);
  }

  // UPDATE condicional atomico: atualiza status draft -> pending + payment_status
  // -> PAID apenas se NAO existir outro appointment pending/confirmed conflitando.
  // A subquery faz cross-join com a2 (potenciais conflitos) e a1 (o proprio draft).
  const updateResult: number = await prisma.$executeRaw`
    UPDATE "appointments"
    SET "status" = 'pending', "payment_status" = 'PAID'
    WHERE "id" = ${appointmentId}
      AND "status" = 'draft'
      AND NOT EXISTS (
        SELECT 1
        FROM "appointments" AS a2
        WHERE a2."barber_id" = "appointments"."barber_id"
          AND a2."id" <> "appointments"."id"
          AND a2."status" IN ('pending', 'confirmed')
          AND a2."start_time" < "appointments"."end_time"
          AND a2."end_time" > "appointments"."start_time"
      )
  `;

  // Sintaxe SQLite/Prisma: $executeRaw retorna o numero de linhas afetadas.
  // 1 = promovido com sucesso. 0 = nao houve promocao (conflito surgiu no
  // caminho OU o status mudou concorrentemente para algo diferente de draft).
  // Robustez: em alguns casos $executeRaw pode retornar BigInt (Postgres) ou
  // number (SQLite). Normalizamos via Number() para a comparacao.
  const updatedRows = Number(updateResult);
  if (updatedRows === 0 || Number.isNaN(updatedRows)) {
    // Identificar a causa: provavelmente outro draft ja foi promovido (conflito).
    const conflicting = await prisma.appointment.findFirst({
      where: {
        barber_id: existing.barber_id,
        id: { not: appointmentId },
        status: { in: ["pending", "confirmed"] },
        start_time: { lt: existing.end_time },
        end_time: { gt: existing.start_time }
      }
    });
    if (conflicting) {
      throw new AppError(
        "Conflito de horario: o horario foi ocupado por outro pagamento confirmado enquanto voce pagava. Entre em contato com a barbearia para reembolso/reagendamento.",
        409
      );
    }
    throw new AppError("Nao foi possivel confirmar o agendamento (estado inconsistente). Tente novamente.", 409);
  }

  // Busca o appointment atualizado com includes para retornar.
  const updated = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: APPOINTMENT_INCLUDE
  });
  if (!updated) {
    throw new AppError("Agendamento nao encontrado apos promocao", 404);
  }

  console.log("[appointmentService] draft PROMOVIDO para pending:", {
    id: updated.id,
    status: updated.status,
    payment_status: updated.payment_status
  });

  // EVENTO CRITICO PARA O PAINEL ADMIN: o pagamento Pix foi confirmado e o
  // draft promovido a pending. O badge do admin deve mudar de "Aguardando
  // Pix" para "Pago no Site" em tempo real, sem refresh manual.
  broadcast({
    type: "appointment:payment",
    appointmentId: updated.id,
    summary: {
      status: updated.status,
      payment_method: updated.payment_method,
      payment_status: updated.payment_status,
      client_name: updated.client_name,
      client_id: updated.client_id || undefined,
      start_time: updated.start_time.toISOString()
    }
  });

  return updated;
}

// Listagem administrativa com PAGINACAO + BUSCA GLOBAL + $transaction.
//
// Busca (search): OR case-insensitive por client_name, client_phone OU
// service.title. Implementado via Prisma `where: { OR: [...] }` com
// `mode: "insensitive"` (suportado em Postgres; no SQLite o `contains` ja
// é case-insensitive por default, mas `mode` e mantido p/ compat futura).
//
// Paginacao (page/limit): usa prisma.$transaction para executar COUNT e
// FINDMANY simultaneamente (mesmo snapshot) — performatico e consistente.
// Retorna: { data, page, limit, totalRecords, totalPages }.
export interface AdminListResult {
  data: Awaited<ReturnType<typeof prisma.appointment.findMany>>;
  page: number;
  limit: number;
  totalRecords: number;
  totalPages: number;
}

export async function listAdminAppointments(query: {
  date?: string; range?: string; barber_id?: string; status?: string;
  search?: string; page?: number; limit?: number;
}): Promise<AdminListResult> {
  const where: Record<string, unknown> = {};
  if (query.barber_id) where.barber_id = query.barber_id;
  if (query.status) where.status = query.status;

  if (query.range === "upcoming") {
    // proximos 30 dias a partir de hoje (UTC)
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 30 * 24 * 60 * 60 * 1000 - 1);
    where.start_time = { gte: dayStart, lte: dayEnd };
  } else if (query.date) {
    const dayStart = new Date(`${query.date}T00:00:00.000Z`);
    const dayEnd = new Date(`${query.date}T23:59:59.999Z`);
    where.start_time = { gte: dayStart, lte: dayEnd };
  } else {
    // default: hoje (UTC)
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000 - 1);
    where.start_time = { gte: dayStart, lte: dayEnd };
  }

  // BUSCA GLOBAL: OR case-insensitive por client_name, client_phone OU service.title.
  if (query.search && query.search.trim().length > 0) {
    const term = query.search.trim();
    // ciContains: em Postgres usa mode:"insensitive"; em SQLite usa contains
    // sem mode (SQLite ja e CI por padrao — ver comentario no helper acima).
    (where as Record<string, unknown>).OR = [
      { client_name: ciContains(term) },
      { client_phone: ciContains(term) },
      { service: { title: ciContains(term) } }
    ];
  }

  // Paginacao (1-based). Clamp defensivo.
  const page = Math.max(1, Math.floor(query.page || 1));
  const limit = Math.min(100, Math.max(1, Math.floor(query.limit || 10)));
  const skip = (page - 1) * limit;

  // HIERARQUIA DE STATUS: ordena por prioridade de status antes da paginacao.
  // Pendente (1) -> Confirmado (2) -> Draft/Aguardando Pix (3) -> Concluido (4) -> Cancelado (5).
  // Dentro de cada grupo, ordena por start_time ascendente.
  // Como Prisma+SQLite nao suporta CASE WHEN em orderBy, buscamos todos os
  // registros match, ordenamos em JS pela prioridade + start_time, e fazemos
  // paginacao manual (slice). Para volume de barbearia (dezenas/centenas por
  // periodo) e perfeitamente performatico.
  const statusPriority: Record<string, number> = {
    pending: 1,
    confirmed: 2,
    draft: 3,
    completed: 4,
    cancelled: 5
  };

  // $transaction: COUNT + FINDMANY (sem paginacao — ordenamos em JS depois).
  const [totalRecords, allAppointments] = await prisma.$transaction([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      include: APPOINTMENT_INCLUDE
    })
  ]);

  // Ordena por prioridade de status (hierarquia), depois por start_time.
  allAppointments.sort((a, b) => {
    const pa = statusPriority[a.status] || 6;
    const pb = statusPriority[b.status] || 6;
    if (pa !== pb) return pa - pb;
    return a.start_time.getTime() - b.start_time.getTime();
  });

  // Paginacao manual (slice) apos ordenacao.
  const appointments = allAppointments.slice(skip, skip + limit);

  const totalPages = Math.max(1, Math.ceil(totalRecords / limit));
  console.log("[admin] listagem:", {
    page, limit, totalRecords, totalPages,
    returned: appointments.length,
    search: query.search || null,
    filter: { date: query.date, range: query.range, barber_id: query.barber_id, status: query.status }
  });

  return { data: appointments, page, limit, totalRecords, totalPages };
}

// =============================================================
// Exportacao CSV (Excel-compativel) — /api/v1/admin/export
//
// Retorna CSV com BOM UTF-8 no inicio (mandatory para Excel ler acentos PT-BR).
// Respeita os mesmos filtros da listagem (date/range/barber_id/status/search),
// IGNORANDO paginacao (exporta todos os registros match dos filtros).
//
// Colunas: Data, Inicio, Fim, Cliente, Telefone, Servico, Preco, Duracao(min),
//          Barbeiro, Status, Metodo, Pagamento, Criado_em.
// =============================================================
export function buildCsvRow(values: (string | number | null | undefined)[]): string {
  // Aspas duplas em cada campo + escape interno de aspas duplas (RFC 4180).
  // Garante que campos com "," ou "\"" ou newlines nao quebrem a estrutura.
  return values.map(v => {
    if (v === null || v === undefined) return '""';
    const s = String(v).replace(/"/g, '""');
    return `"${s}"`;
  }).join(",");
}

export function buildAppointmentsCsv(appointments: Awaited<ReturnType<typeof prisma.appointment.findMany>>): string {
  const header = [
    "Data", "Inicio", "Fim", "Cliente", "Telefone", "Servico", "Preco (BRL)",
    "Duracao (min)", "Barbeiro", "Status", "Metodo de Pagamento", "Status Pagamento", "Criado em"
  ];
  const rows = appointments.map(a => {
    const d = new Date(a.start_time);
    const dataStr = d.toISOString().slice(0, 10);
    const iniStr = d.toISOString().slice(11, 16);
    const fimStr = new Date(a.end_time).toISOString().slice(11, 16);
    const createdStr = new Date(a.created_at).toISOString();
    // Busca service.title/price/duration_minutes e barber.name (incluidos).
    const svc = (a as { service?: { title?: string; price?: number; duration_minutes?: number } }).service;
    const serviceTitle = svc?.title || "";
    const servicePrice = svc?.price ?? "";
    const serviceDuration = svc?.duration_minutes ?? "";
    const barberName = (a as { barber?: { name?: string } }).barber?.name || "";
    return buildCsvRow([
      dataStr, iniStr, fimStr,
      a.client_name, a.client_phone,
      serviceTitle, servicePrice, serviceDuration,
      barberName,
      a.status, a.payment_method, a.payment_status, createdStr
    ]);
  });
  return [header.join(","), ...rows].join("\r\n");
}

// Constroi o WHERE (mesma logica do listAdminAppointments) sem paginacao,
// para uso na exportacao CSV (exporta TODOS os registros match dos filtros).
export async function listAdminAppointmentsForExport(query: {
  date?: string; range?: string; barber_id?: string; status?: string; search?: string;
}) {
  const where: Record<string, unknown> = {};
  if (query.barber_id) where.barber_id = query.barber_id;
  if (query.status) where.status = query.status;

  if (query.range === "upcoming") {
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 30 * 24 * 60 * 60 * 1000 - 1);
    where.start_time = { gte: dayStart, lte: dayEnd };
  } else if (query.date) {
    const dayStart = new Date(`${query.date}T00:00:00.000Z`);
    const dayEnd = new Date(`${query.date}T23:59:59.999Z`);
    where.start_time = { gte: dayStart, lte: dayEnd };
  } else {
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000 - 1);
    where.start_time = { gte: dayStart, lte: dayEnd };
  }

  if (query.search && query.search.trim().length > 0) {
    const term = query.search.trim();
    (where as Record<string, unknown>).OR = [
      { client_name: ciContains(term) },
      { client_phone: ciContains(term) },
      { service: { title: ciContains(term) } }
    ];
  }

  return prisma.appointment.findMany({
    where,
    include: APPOINTMENT_INCLUDE,
    orderBy: { start_time: "asc" }
  });
}

// Atualizacao de status (confirmar / concluir / cancelar).
//
// REGRA DE NEGOCIO (Pagamento = Conclusao):
// Quando o admin marca o agendamento como "completed" (atendimento concluido
// no salao), isto implica que o pagamento foi efetivado:
//   - IN_PERSON: cliente pagou na hora do atendimento. payment_status -> PAID.
//   - ONLINE (Pix): cliente ja tinha pago antes (promoteDraftToPending setou
//     PAID junto do status pending). Continua PAID.
// Logo, ao concluir, sempre setamos payment_status = "PAID" se ainda era
// "PENDING". Isto faz o faturamento atualizar no painel admin instantaneamente
// e o badge "Aguardando Pagamento" virar "Pago".
//
// Caso "cancelled": nao tocamos no payment_status (em reembolsos futuros,
// o admin podeCancelar + depois setar REFUNDED manualmente).
export async function updateAppointmentStatus(id: string, status: "pending" | "confirmed" | "completed" | "cancelled") {
  const existing = await prisma.appointment.findUnique({
    where: { id },
    include: APPOINTMENT_INCLUDE
  });
  if (!existing) throw new AppError("Agendamento nao encontrado", 404);

  // REGRA: se esta concluindo E payment_status estava PENDING, atualiza p/ PAID.
  // (Em IN_PERSON, concluir = paga na hora. Em ONLINE, ja estava PAID.)
  const updateData: { status: string; payment_status?: string } = { status };
  if (status === "completed" && existing.payment_status === "PENDING") {
    updateData.payment_status = "PAID";
  }

  const updated = await prisma.appointment.update({
    where: { id },
    data: updateData,
    include: APPOINTMENT_INCLUDE
  });

  // Dispara notificacoes somente na transicao para "confirmed"
  // (nao notifica em reabertura/conclusao/cancelamento para reduzir ruido).
  if (status === "confirmed" && existing.status !== "confirmed") {
    const toEmail = existing.client?.email || undefined; // se cliente vinculado
    notifyAppointmentConfirmed({
      toName: existing.client_name,
      toEmail,
      toPhone: existing.client_phone,
      subject: "Agendamento confirmado",
      message: "Seu horario foi confirmado. Chegue 5 minutos antes para evitar atrasos.",
      appointmentId: existing.id,
      serviceName: existing.service.title,
      barberName: existing.barber.name,
      startTimeISO: existing.start_time.toISOString()
    }).catch((e) => console.warn("[appointmentService] notificacao falhou:", (e as Error).message));
  }

  // Notifica outros paineis admin conectados: se o admin A confirmar/concluir/
  // cancelar um agendamento, o painel do admin B deve atualizar instantaneamente
  // (evita que dois admins operem sobre estado obsoleto).
  // Nota: o admin que fez a acao NAO precisa re-renderizar por aqui (ja fez
  // optimisticamente em seu onChange), mas o broadcast tambem chega a ele —
  // o painel detecta pelo appointmentId e ignora o evento de propria autoria
  // para evitar flicker (ver admin.js: marca timestamp da propria acao).
  broadcast({
    type: "appointment:status",
    appointmentId: updated.id,
    summary: {
      status: updated.status,
      payment_method: updated.payment_method,
      payment_status: updated.payment_status,
      client_name: updated.client_name,
      client_id: updated.client_id || undefined,
      start_time: updated.start_time.toISOString()
    }
  });

  return updated;
}
