// =============================================================
// Controller: Autenticacao e area do cliente
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import { clientRegisterSchema, clientLoginSchema, refreshTokenSchema, clientPhoneSchema, clientPasswordSchema } from "../utils/validators";
import * as clientService from "../services/clientService";
import { rotateRefreshToken, revokeAllSubjectRefreshTokens } from "../services/tokenService";
import { AppError } from "../utils/AppError";
import { attachSSEStream } from "../services/realtime";

// POST /api/v1/client/register
// Protegido por registerLimiter (3 cadastros/IP/24h) em routes/index.ts.
// BLINDAGEM DE MASS ASSIGNMENT:
//  - O Zod (clientRegisterSchema) descarta qualquer campo nao previsto
//    (ex.: "role", "is_active", "id"), deixando passar apenas name/email/
//    phone/password. Qualquer "role":"admin" enviado maliciosamente e
//    ignorado.
//  - O modelo Client (Prisma) NAO possui campo `role`; clientes publicos
//    sao sempre usuarios comuns, sem caminho de escalada para admin.
//  - Mesmo assim, repassamos apenas um allowlist explicito abaixo (defense
//    in depth) — nenhum dado de req.body e passado diretamente ao Prisma.
export const register = wrap(async (req: Request, res: Response) => {
  const parsed = clientRegisterSchema.parse(req.body);
  // Allowlist estrita: somente os 4 campos necessarios. Ignora todo o resto
  // de req.body (incluindo qualquer tentativa de "role").
  const payload = {
    name: parsed.name,
    email: parsed.email,
    phone: parsed.phone || undefined,
    password: parsed.password
  };
  const result = await clientService.registerClient(payload);
  res.status(201).json({ success: true, data: result });
});

// POST /api/v1/client/login
export const login = wrap(async (req: Request, res: Response) => {
  const parsed = clientLoginSchema.parse(req.body);
  const result = await clientService.loginClient(parsed.email, parsed.password);
  res.status(200).json({ success: true, data: result });
});

// POST /api/v1/client/refresh  body: { refresh_token }
export const refresh = wrap(async (req: Request, res: Response) => {
  const parsed = refreshTokenSchema.parse(req.body);
  const result = await rotateRefreshToken(parsed.refresh_token, "client");
  const client = await clientService.getClientById(result.subjectId);
  res.status(200).json({
    success: true,
    data: {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      expires_at: result.expires_at,
      client: client ? { id: client.id, name: client.name, email: client.email, phone: client.phone, role: client.role || "Membro" } : null
    }
  });
});

// POST /api/v1/client/logout  body: { refresh_token? }
export const logout = wrap(async (req: Request, res: Response) => {
  if (req.user && req.user.kind === "client") {
    await revokeAllSubjectRefreshTokens(req.user.sub, "client");
  }
  res.status(200).json({ success: true, message: "Logout efetuado" });
});

// GET /api/v1/client/appointments (protegido por requireClient)
export const myAppointments = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub) throw new AppError("Cliente nao autenticado", 401);
  const appointments = await clientService.listClientAppointments(req.user.sub);
  res.status(200).json({ success: true, data: appointments });
});

// GET /api/v1/client/me (protegido por requireClient)
export const me = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub) throw new AppError("Cliente nao autenticado", 401);
  const client = await clientService.getClientById(req.user.sub);
  if (!client) {
    res.status(404).json({ success: false, message: "Cliente nao encontrado" });
    return;
  }
  res.status(200).json({
    success: true,
    data: {
      id: client.id,
      name: client.name,
      email: client.email,
      phone: client.phone,
      role: client.role || "Membro"
    }
  });
});

// PUT /api/v1/client/phone (protegido por requireClient)
export const updatePhone = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub) throw new AppError("Cliente nao autenticado", 401);
  const parsed = clientPhoneSchema.parse(req.body);
  const client = await clientService.updatePhone(req.user.sub, parsed.phone);
  res.status(200).json({
    success: true,
    data: { id: client.id, name: client.name, email: client.email, phone: client.phone },
    message: "Telefone atualizado com sucesso"
  });
});

// PUT /api/v1/client/password (protegido por requireClient)
export const updatePassword = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub) throw new AppError("Cliente nao autenticado", 401);
  const parsed = clientPasswordSchema.parse(req.body);
  await clientService.updatePassword(req.user.sub, parsed.current_password, parsed.new_password);
  res.status(200).json({ success: true, message: "Senha atualizada com sucesso" });
});

// =============================================================
// GET /api/v1/client/stream  (Server-Sent Events)
//
// Mantem conexao HTTP long-lived aberta com a area "Meus
// Agendamentos" do cliente e envia eventos de mudanca dos
// PROPRIOS agendamentos do cliente em tempo real:
//   - appointment:created  -> o proprio cliente criou um agendamento
//   - appointment:payment  -> pagamento Pix confirmado (draft -> pending + PAID)
//   - appointment:status   -> admin confirmou/concluiu/cancelou um agendamento dele
//
// SEGURANCA (filtro multi-tenant):
//   O listener e registrado com clientIdFilter = req.user.sub (ID do cliente
//   extraido do JWT). O broadcast() no realtime.ts so repassa eventos cujo
//   summary.client_id bate com este filtro. Assim, o cliente A NUNCA recebe
//   eventos do cliente B via SSE — mesmo ambos conectados simultaneamente.
//
// Autenticacao: JWT client via query param ?token= (EventSource nao suporta
// headers custom — ver comentario em middleware/auth.ts).
// =============================================================
export const streamClientAppointments = (req: Request, res: Response): void => {
  if (!req.user || !req.user.sub || req.user.kind !== "client") {
    res.status(401).json({ success: false, message: "Cliente nao autenticado" });
    return;
  }
  const clientId = req.user.sub;

  // Cabecalhos SSE
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  // Hello inicial — confirma pro navegador que a conexao abriu.
  res.write(`data: ${JSON.stringify({
    type: "hello",
    message: "SSE cliente conectado",
    timestamp: new Date().toISOString()
  })}\n\n`);

  // Anexa o stream com FILTRO de cliente: so recebe eventos dos seus
  // agendamentos. Heartbeat de 30s mantem a conexao viva.
  attachSSEStream(res, { kind: "client", clientIdFilter: clientId, heartbeatIntervalMs: 30000 });

  // NAO chamar res.end() — conexao fica aberta ate o cliente sair da area
  // ou a rede cair. Express dispara 'close' no res quando isso acontece,
  // e o attachSSEStream limpa o listener no callback de close.
};
