// =============================================================
// Controller: Clube VIP — Planos + Assinaturas + Webhook
//
// Rotas publicas:
//   GET  /api/v1/plans                          -> lista planos ativos
//   POST /api/v1/subscriptions/webhook           -> webhook do MP (notificacoes)
//
// Rotas protegidas (requireClient):
//   POST /api/v1/subscriptions/preapproval       -> cria assinatura no MP
//   GET  /api/v1/subscriptions/me                -> assinaturas do cliente logado
//   GET  /api/v1/subscriptions/quota             -> verifica cota do cliente (1 corte/semana)
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import { z } from "zod";
import { listActivePlans } from "../services/planService";
import {
  createSubscriptionPreapproval,
  listClientSubscriptions,
  processSubscriptionWebhook,
  checkQuotaAvailability
} from "../services/subscriptionService";
import { AppError } from "../utils/AppError";

const uuid = z.string().uuid("ID invalido (esperado UUID)");

// Schema do body: plan_id + service_ids[] (NAO recebe preço — backend calcula).
const preapprovalSchema = z.object({
  plan_id: uuid,
  service_ids: z.array(uuid).min(1, "Selecione pelo menos 1 servico"),
  payer_email: z.string().email().max(180).optional()
});

// GET /api/v1/plans — Lista planos ativos do Clube VIP (publico, sem auth).
export const listPlans = wrap(async (_req: Request, res: Response) => {
  const plans = await listActivePlans();
  res.status(200).json({ success: true, data: plans });
});

// POST /api/v1/subscriptions/preapproval
// Body: { plan_id, service_ids: [...], payer_email? }
// Backend calcula o preço (com descontos combo + ciclo) e cria a preapproval no MP.
export const createPreapproval = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub || req.user.kind !== "client") {
    throw new AppError("Cliente nao autenticado", 401);
  }
  const parsed = preapprovalSchema.parse(req.body);
  const result = await createSubscriptionPreapproval(
    req.user.sub,
    parsed.plan_id,
    parsed.service_ids,
    parsed.payer_email
  );
  res.status(201).json({ success: true, data: result });
});

// GET /api/v1/subscriptions/me — Assinaturas do cliente logado.
export const listMySubscriptions = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub || req.user.kind !== "client") {
    throw new AppError("Cliente nao autenticado", 401);
  }
  const subs = await listClientSubscriptions(req.user.sub);
  res.status(200).json({ success: true, data: subs });
});

// GET /api/v1/subscriptions/quota — Verifica cota do cliente logado (1 corte/semana).
// Body opcional: { appointment_date: "2026-08-26T18:00:00.000Z" } (default: agora)
// Retorna { allowed: true/false, reason?, plan_name?, week_key? }
export const checkMyQuota = wrap(async (req: Request, res: Response) => {
  if (!req.user || !req.user.sub || req.user.kind !== "client") {
    throw new AppError("Cliente nao autenticado", 401);
  }
  const body = (req.body || {}) as { appointment_date?: string };
  const apptDate = body.appointment_date ? new Date(body.appointment_date) : new Date();
  if (isNaN(apptDate.getTime())) throw new AppError("appointment_date invalido", 400);
  const result = await checkQuotaAvailability(req.user.sub, apptDate);
  res.status(200).json({ success: true, data: result });
});

// =============================================================
// POST /api/v1/subscriptions/webhook — Webhook do Mercado Pago
//
// Recebe notificacoes do MP sobre assinaturas (preapproval) e
// pagamentos recorrentes. Trata:
//   - preapproval authorized -> ativa assinatura + role=VIP
//   - preapproval cancelled   -> suspende assinatura + role=Membro
//   - payment rejected        -> assinatura em inadimplencia (suspende
//                                SOMENTE a assinatura dona do pagamento)
//
// Body do MP (eventos de preapproval):
//   { type: "preapproval", action: "...", data: { id: "..." } }
// Body do MP (eventos de payment):
//   { type: "payment", data: { id: 123456789 } }
//
// Validação defensiva com Zod (B7): descarta payloads malformados sem
// derrubar o handler — sempre responde 200 para o MP nao reenviar.
// =============================================================
const subscriptionWebhookSchema = z.object({
  type: z.string().max(60).optional(),
  action: z.string().max(60).optional(),
  data: z.object({
    id: z.union([z.string(), z.number()]).optional()
  }).optional(),
  status: z.string().max(60).optional()
}).passthrough();

export const subscriptionWebhook = wrap(async (req: Request, res: Response) => {
  // Validacao defensiva: se o body nao for um objeto reconhecido, loga e
  // responde 200 (MP nao reenvia). Evita erros 500 em payloads malformados.
  let parsed: z.infer<typeof subscriptionWebhookSchema>;
  try {
    parsed = subscriptionWebhookSchema.parse(req.body || {});
  } catch (err) {
    console.warn("[subscriptionWebhook] payload invalido (descartado):", (err as Error).message);
    res.status(200).json({ success: true, data: { processed: false, action: "invalid_payload" } });
    return;
  }
  const body = parsed as {
    type?: string; action?: string;
    data?: { id?: string | number };
    status?: string;
  };

  console.log("[subscriptionWebhook] notificacao recebida:", JSON.stringify(body));

  try {
    const result = await processSubscriptionWebhook(body);
    console.log("[subscriptionWebhook] processado:", result);
    res.status(200).json({ success: true, data: result });
  } catch (err) {
    // Mesmo em erro, responde 200 p/ MP nao reenviar infinitamente
    console.error("[subscriptionWebhook] erro ao processar:", (err as Error).message);
    res.status(200).json({ success: true, data: { processed: false, action: "error" } });
  }
});

