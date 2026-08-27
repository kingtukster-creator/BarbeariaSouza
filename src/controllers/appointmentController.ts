// =============================================================
// Controller: Appointments (POST + admin)
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import {
  adminAppointmentsQuerySchema,
  createAppointmentSchema,
  updateStatusSchema
} from "../utils/validators";
import * as apptSvc from "../services/appointmentService";
import { AppError } from "../utils/AppError";
import { prisma } from "../config/prisma";
import { attachSSEStream } from "../services/realtime";
// POST /api/v1/appointments (publico, mas se houver token de cliente valido no header,
// vincula o agendamento ao cliente logado)
export const createAppointment = wrap(async (req: Request, res: Response) => {
  const parsed = createAppointmentSchema.parse(req.body);
  // Se o optionalClient populou req.user com kind=client, vincula
  const clientId = (req.user && req.user.kind === "client") ? req.user.sub : null;
  const appointment = await apptSvc.createAppointment({ ...parsed, client_id: clientId });
  res.status(201).json({ success: true, data: appointment });
});

// GET /api/v1/admin/appointments
// Paginado + busca global. Retorna { data, page, limit, totalRecords, totalPages }.
export const listAdminAppointments = wrap(async (req: Request, res: Response) => {
  const parsed = adminAppointmentsQuerySchema.parse(req.query);
  const result = await apptSvc.listAdminAppointments(parsed);
  res.status(200).json({
    success: true,
    data: result.data,
    pagination: {
      page: result.page,
      limit: result.limit,
      totalRecords: result.totalRecords,
      totalPages: result.totalPages
    }
  });
});

// GET /api/v1/admin/export
// Exporta CSV (Excel-compativel UTF-8 BOM) dos agendamentos match dos filtros.
// Respeita date/range/barber_id/status/search (IGNORA paginacao).
export const exportAdminAppointments = wrap(async (req: Request, res: Response) => {
  const parsed = adminAppointmentsQuerySchema.parse(req.query);
  // Busca TODOS os registros match dos filtros (sem paginacao).
  const appointments = await apptSvc.listAdminAppointmentsForExport({
    date: parsed.date,
    range: parsed.range,
    barber_id: parsed.barber_id,
    status: parsed.status,
    search: parsed.search
  });
  const csv = apptSvc.buildAppointmentsCsv(appointments);
  // BOM UTF-8 no inicio: mandatory p/ Excel ler acentos PT-BR corretamente.
  const BOM = "\uFEFF";
  const csvWithBom = BOM + csv;
  const filename = `agendamentos_${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.status(200).send(csvWithBom);
});

// PATCH /api/v1/admin/appointments/:id
export const updateAdminAppointmentStatus = wrap(async (req: Request, res: Response) => {
  const id = String(req.params.id || "");
  if (!id) throw new AppError("ID do agendamento obrigatorio", 400);
  const parsed = updateStatusSchema.parse(req.body);
  const updated = await apptSvc.updateAppointmentStatus(id, parsed.status);
  res.status(200).json({ success: true, data: updated });
});

// GET /api/v1/admin/barbers (helper do painel: lista TODOS, com flag ativo)
export const listAdminBarbers = wrap(async (_req: Request, res: Response) => {
  const barbers = await prisma.barber.findMany({ orderBy: { name: "asc" } });
  res.status(200).json({ success: true, data: barbers });
});

// =============================================================
// GET /api/v1/admin/stream  (Server-Sent Events)
//
// Mantem uma conexao HTTP long-lived aberta com o painel admin e envia
// eventos de mudanca de agendamento (criacao, pagamento, status) em tempo
// real. O navegador usa EventSource nativo para escutar esta rota.
//
// Autenticacao: protegida por requireAuth (JWT admin) na rota. O token
// vai como query param (?token=...) porque EventSource NAO suporta
// headers customizados (limitacao da API EventSource do browser). O
// middleware requireAuth aceita token tanto em Authorization header
// quanto em ?token= query param (ver auth.ts).
//
// Headers SSE obrigatorios:
//   Content-Type: text/event-stream
//   Cache-Control: no-cache, no-transform (sem transformacao por proxy)
//   Connection: keep-alive
//   X-Accel-Buffering: no (desativa buffering no nginx — importante!)
//
// Heartbeat a cada 30s (comentario ":heartbeat ...") mantem a conexao viva
// e detecta clientes sumidos. EventSource no navegador reconecta sozinho se
// a conexao cair.
// =============================================================
export const streamAdminAppointments = (req: Request, res: Response): void => {
  // Cabecalhos SSE — semaphore "nao toque, e fluxo de eventos"
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  // Desativa buffering no nginx (se em prod atras de nginx) — obrigatorio
  // para SSE funcionar: sem isto o nginx bufferiza os chunks e so libera
  // quando fecha o buffer, quebrando o "tempo real".
  res.setHeader("X-Accel-Buffering", "no");
  // Marca que nao ha corpo finito (Express 4 nao tem res.flushHeaders auto).
  res.flushHeaders?.();

  // Evento inicial de "hello" — confirma pro navegador que a conexao abriu.
  // EventSource fires onopen ao receber o primeiro byte, mas enviar um
  // hello explicito ajuda no diagnostico (client loga "[sse] conectado").
  res.write(`data: ${JSON.stringify({
    type: "hello",
    message: "SSE conectado",
    timestamp: new Date().toISOString()
  })}\n\n`);

  // Anexa o stream: a partir daqui, cada broadcast() no backend vira um
  // res.write("data: ...\n\n") automaticamente. Heartbeat de 30s built-in.
  // Admin nao tem filtro de clientIdFilter (ouve TODOS os eventos).
  attachSSEStream(res, { kind: "admin", heartbeatIntervalMs: 30000 });

  // NAO chamar res.end() — a conexao fica aberta ate o cliente sair do
  // painel ou a rede cair. Express dispara 'close' no res quando isso
  // acontece, e o attachSSEStream limpa o listener no callback de close.
};

