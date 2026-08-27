// =============================================================
// Service: Assinaturas de Clientes (Clube VIP) + Integração Mercado Pago
//
// FLUXO COMPLETO:
//   1. Cliente clica em "Assinar Plano VIP" no frontend.
//   2. Frontend chama POST /api/v1/subscriptions/preapproval { plan_id, payer_email }.
//   3. Backend cria preapproval no MP via SDK (PreApproval.create) com:
//      - reason, external_reference, payer_email
//      - auto_recurring { frequency, frequency_type, transaction_amount, currency_id, }
//      - back_url, status: "pending"
//   4. Backend persiste client_subscriptions (status="pending",
//      mp_preapproval_id, mp_init_point).
//   5. Backend retorna { init_point, subscription_id } para o frontend.
//   6. Frontend redireciona (window.location) para init_point.
//   7. Cliente paga no MP; MP ativa a assinatura e chama o webhook
//      (/subscriptions/webhook) -> backend atualiza status="authorized".
//
// REGRA DE COTA (1 corte por semana):
//   - checkQuotaAvailability(clientId) verifica:
//     a) Cliente tem assinatura status="authorized"? Se nao -> bloqueia.
//     b) Cliente ja usou 1 corte nesta semana (ISO week)? Se sim -> bloqueia.
//   - Usa quota_week_key="2026-W34" (ISO week) no appointment para rastrear.
//   - Ao criar appointment com payment_method="SUBSCRIPTION", seta
//     payment_status="PAID" + quota_week_key + status="pending" direto.
//
// WEBHOOK (inadimplencia):
//   - POST /subscriptions/webhook recebe notificacoes do MP.
//   - Se evento for "preapproval.payment_failed" ou "preapproval.cancelled":
//     -> marca client_subscriptions.status="cancelled" (ou "suspended").
//     -> proxima tentativa de checkQuotaAvailability bloqueia o corte.
// =============================================================
import { prisma } from "../config/prisma";
import { AppError } from "../utils/AppError";
import { getPlanOrThrow, calculatePlanPrice, CalculatedPlanPrice } from "./planService";
import { MercadoPagoConfig, PreApproval } from "mercadopago";
import { env } from "../config/env";

// Singleton do SDK do Mercado Pago (PreApproval).
function getMpClient(): PreApproval | null {
  const token = (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
  if (!token) return null;
  const cfg = new MercadoPagoConfig({ accessToken: token, options: { timeout: 15000 } });
  return new PreApproval(cfg);
}

export interface CreatePreapprovalResult {
  subscription_id: string;
  mp_preapproval_id: string | number | null;
  init_point: string | null;
  status: string;
}

// Cria a preapproval no MP com auto_recurring (cobranca recorrente automatica).
//
// NOVO FLUXO (Montagem Dinâmica):
//   - Recebe planId (Mensal/Trimestral) + serviceIds[] (serviços escolhidos)
//   - Chama calculatePlanPrice() (backend calcula com descontos combo+ciclo)
//   - Monta payload MP com: reason, transaction_amount (calculado), frequency
//   - Salva service_ids + service_names + calculated_price no DB
export async function createSubscriptionPreapproval(
  clientId: string,
  planId: string,
  serviceIds: string[],
  payerEmail?: string
): Promise<CreatePreapprovalResult> {
  // 1) Calcula o preço no BACKEND (nao confia no frontend).
  const calc = await calculatePlanPrice(planId, serviceIds);

  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, name: true, email: true }
  });
  if (!client) throw new AppError("Cliente nao encontrado", 404);

  const mpClient = getMpClient();
  if (!mpClient) {
    throw new AppError(
      "MERCADOPAGO_ACCESS_TOKEN ausente — nao e possivel criar assinatura.",
      500
    );
  }

  // Frequencia: Mensal (1 mes) ou Trimestral (3 meses)
  const frequency = calc.plan_cycle === "TRIMESTRAL" ? 3 : 1;
  const transactionAmount = calc.final_price;

  // ========================================================================
  // back_url: URL de retorno apos o cliente pagar a assinatura no MP.
  //
  // MP EXIGE uma URL PUBLICA valida com https:// (NAO aceita localhost!).
  // Mesmo em desenvolvimento, o MP rejeita http://localhost:3000 com erro
  // "Invalid value for back_url, must be a valid URL".
  //
  // Solucao: se CLIENT_BACK_URL for localhost ou invalida, usamos uma URL
  // publica placeholder (https://www.barbeariasouza.com.br) para o MP aceitar.
  // Em PRODUCAO, o admin DEVE setar CLIENT_BACK_URL=https://seu-dominio-real.com.
  // ========================================================================
  const rawBackUrl = process.env.CLIENT_BACK_URL || "";
  let backUrl = rawBackUrl.trim();

  // Se vazio, invalido, sem protocolo, OU localhost -> usa placeholder publico.
  // MP rejeita localhost explicitamente (mesmo http://localhost:3000 e invalido).
  const isLocalhost = backUrl.includes("localhost") || backUrl.includes("127.0.0.1") || backUrl.includes("0.0.0.0");
  const isValidPublic = backUrl.startsWith("https://") && !isLocalhost;

  if (!isValidPublic) {
    console.error(
      "[subscriptionService] CLIENT_BACK_URL invalida p/ MP! " +
      `valor bruto="${rawBackUrl}" | localhost=${isLocalhost} | ` +
      "MP REJEITA localhost. Usando placeholder publico https://www.barbeariasouza.com.br. " +
      "EM PRODUCAO, defina CLIENT_BACK_URL=https://seu-dominio.com no .env"
    );
    // Placeholder publico valido (MP so valida formato, nao acessibilidade).
    // O cliente sera redirecionado para ca apos pagar; o admin deve trocar
    // pelo dominio real em producao.
    backUrl = "https://www.barbeariasouza.com.br";
  }

  // Log diagnostico (sempre mostra qual URL final sera enviada ao MP):
  console.log("[subscriptionService] back_url enviada ao MP:", backUrl);

  let mpResult: { id?: string | number; init_point?: string; status?: string } | null = null;
  try {
    mpResult = await mpClient.create({
      body: {
        // reason dinamico: "Plano VIP Mensal (Cabelo + Barba)"
        reason: calc.reason,
        external_reference: `sub_${clientId}_${planId}`,
        payer_email: payerEmail || client.email,
        back_url: backUrl,
        status: "pending",
        auto_recurring: {
          frequency: frequency,
          frequency_type: "months",
          transaction_amount: transactionAmount,  // calculado no backend (com descontos)
          currency_id: "BRL"
        }
      }
    }) as { id?: string | number; init_point?: string; status?: string };
  } catch (err) {
    const anyErr = err as { status?: number; statusCode?: number; message?: string; name?: string };
    console.error("[subscriptionService] MP erro ao criar preapproval:", anyErr);
    const status = anyErr?.status ?? anyErr?.statusCode;
    if (status === 401 || status === 403) {
      throw new AppError(
        "Mercado Pago rejeitou as credenciais (401/403). Verifique MERCADOPAGO_ACCESS_TOKEN.",
        401
      );
    }
    throw new AppError(
      "Falha ao criar assinatura no Mercado Pago: " + (anyErr?.message || "erro desconhecido"),
      502
    );
  }

  const mpPreapprovalId = mpResult?.id ?? null;
  const initPoint = mpResult?.init_point ?? null;
  const mpStatus = mpResult?.status || "pending";

  if (!initPoint) {
    console.warn("[subscriptionService] MP nao retornou init_point — preapproval criada sem URL de checkout");
  }

  // Persiste a assinatura com os dados calculados (service_ids, nomes, preço final).
  const subscription = await prisma.clientSubscription.create({
    data: {
      client_id: clientId,
      plan_id: planId,
      service_ids: JSON.stringify(calc.service_ids),
      service_names: JSON.stringify(calc.service_names),
      calculated_price: calc.final_price,
      mp_preapproval_id: mpPreapprovalId ? String(mpPreapprovalId) : null,
      status: "pending",
      mp_init_point: initPoint
    }
  });

  console.log("[subscriptionService] assinatura criada:", {
    subscriptionId: subscription.id,
    planId, clientId, mpPreapprovalId, mpStatus,
    service_names: calc.service_names,
    final_price: calc.final_price,
    reason: calc.reason
  });

  return {
    subscription_id: subscription.id,
    mp_preapproval_id: mpPreapprovalId,
    init_point: initPoint,
    status: mpStatus
  };
}

// =============================================================
// VERIFICACAO DE COTA — 1 corte por semana (Clube VIP)
//
// Retornos:
//   { allowed: true }  -> cliente pode agendar usando o plano
//   { allowed: false, reason: "..." } -> bloqueado (sem assinatura ativa
//       ou ja usou o corte desta semana)
// =============================================================
export interface QuotaCheckResult {
  allowed: boolean;
  reason?: string;
  subscription_id?: string;
  plan_name?: string;
  week_key?: string;
}

// Calcula chave ISO da semana: "2026-W34"
function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7; // 1=Seg, 7=Dom
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, "0")}`;
}

export async function checkQuotaAvailability(clientId: string, appointmentDate: Date): Promise<QuotaCheckResult> {
  // 1) Busca assinatura autorizada do cliente (mais recente)
  const subscription = await prisma.clientSubscription.findFirst({
    where: {
      client_id: clientId,
      status: "authorized"
    },
    include: { plan: true },
    orderBy: { created_at: "desc" }
  });

  if (!subscription) {
    return {
      allowed: false,
      reason: "Voce nao tem um plano VIP ativo. Assine um plano para usar cortes ilimitados."
    };
  }

  // 2) Verifica cota semanal: ja usou 1 corte nesta semana?
  const weekKey = isoWeekKey(appointmentDate);

  const usedThisWeek = await prisma.appointment.count({
    where: {
      client_id: clientId,
      payment_method: "SUBSCRIPTION",
      quota_week_key: weekKey,
      status: { in: ["pending", "confirmed", "completed"] }
    }
  });

  if (usedThisWeek >= 1) {
    return {
      allowed: false,
      reason: `Voce ja usou seu corte desta semana (${weekKey}). Aguarde a proxima semana para agendar novamente com o plano VIP.`,
      subscription_id: subscription.id,
      plan_name: subscription.plan.name,
      week_key: weekKey
    };
  }

  return {
    allowed: true,
    subscription_id: subscription.id,
    plan_name: subscription.plan.name,
    week_key: weekKey
  };
}

// =============================================================
// WEBHOOK — Processa notificacoes do Mercado Pago sobre assinaturas
//
// CORRECAO CRITICA (B2/B3/B6): antes deste fix, um pagamento recorrente
// rejeitado fazia DOWNGRADE EM MASSA de TODOS os clientes VIP ativos no
// sistema (findMany status="authorized" + loop). Agora localizamos
// exatamente a assinatura dona do pagamento via:
//   1) external_reference do payment no MP (formato "sub_<clientId>_<planId>")
//   2) fallback pelo mp_preapproval_id se ouver
//   3) fallback final pelo clientId extraido do external_reference
//
// Eventos tratados:
//   - "preapproval" (status: "authorized") -> ativa a assinatura no DB + role=VIP
//   - "preapproval" (status: "cancelled"/"expired") -> suspende + role=Membro
//   - "preapproval" (status: "paused"/"pending") -> mantem pendente
//   - "payment" com status "rejected"/"cancelled" -> assinatura em
//     inadimplencia: SO a assinatura do cliente pagador e suspensa + role=Membro
//   - "payment" com status "approved" -> renovacao OK: renova expires_at
//     (+30 ou +90 dias) da assinatura correta
// =============================================================
export async function processSubscriptionWebhook(body: {
  type?: string;
  action?: string;
  data?: { id?: string | number };
  status?: string;
}): Promise<{ processed: boolean; action: string }> {
  const type = body.type || body.action || "";
  const id = body.data?.id;
  const status = body.status;

  console.log("[subscriptionService] webhook recebido:", { type, id, status });

  // Evento de PREAPPROVAL (assinatura criada/ativa/cancelada/pausada)
  if (type === "preapproval" || type === "preapproval_authorized" || type === "preapproval_created") {
    if (!id) return { processed: false, action: "no_id" };

    // Busca a assinatura no DB pelo mp_preapproval_id
    const sub = await prisma.clientSubscription.findFirst({
      where: { mp_preapproval_id: String(id) }
    });
    if (!sub) {
      console.warn("[subscriptionService] webhook: assinatura nao encontrada para mp_preapproval_id:", id);
      return { processed: false, action: "not_found" };
    }

    // Consulta o status real no MP (se possivel) — apenas para CONFIRMACAO.
    // IMPORTANTE: o status do body do webhook TEM PRIORIDADE. So consultamos
    // o MP se o body nao trouxer status (alguns webhooks do MP nao enviam).
    let mpStatus = status;
    if (!mpStatus) {
      try {
        const mpClient = getMpClient();
        if (mpClient && id) {
          const mpSub = await mpClient.get({ id: String(id) }) as { status?: string };
          mpStatus = mpSub.status || "pending";
        }
      } catch (err) {
        console.warn("[subscriptionService] webhook: falha ao consultar MP (fallback pending):", (err as Error).message);
        mpStatus = "pending";
      }
    }

    // Mapeia status do MP -> status interno
    let newStatus: string;
    let cancelledAt: Date | undefined;
    let expiresAt: Date | undefined;
    let newRole: string | undefined; // "VIP" ou "Membro" (upgrade/downgrade automatico)

    if (mpStatus === "authorized" || mpStatus === "active") {
      newStatus = "authorized";
      // proxima cobranca em 30 ou 90 dias dependendo do plano
      const plan = await prisma.subscriptionPlan.findUnique({ where: { id: sub.plan_id } });
      const days = plan?.duration_days || 30;
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      // UPGRADE: pagamento confirmado -> cliente vira VIP
      newRole = "VIP";
    } else if (mpStatus === "cancelled" || mpStatus === "expired") {
      newStatus = "cancelled";
      cancelledAt = new Date();
      // DOWNGRADE: assinatura cancelada/expirada -> cliente volta para Membro
      newRole = "Membro";
    } else if (mpStatus === "paused" || mpStatus === "pending") {
      newStatus = "pending"; // ainda nao confirmado ou pausado
      // Nao altera role aqui (so altera em authorized ou cancelled/expired)
    } else {
      newStatus = mpStatus || "pending";
    }

    // Atualiza a assinatura + role do cliente (se aplicavel)
    await prisma.clientSubscription.update({
      where: { id: sub.id },
      data: {
        status: newStatus,
        cancelled_at: cancelledAt,
        expires_at: expiresAt
      }
    });

    if (newRole) {
      await prisma.client.update({
        where: { id: sub.client_id },
        data: { role: newRole }
      });
      console.log("[subscriptionService] webhook: role do cliente atualizada:", { clientId: sub.client_id, newRole });
    }

    console.log("[subscriptionService] webhook: assinatura atualizada:", { subId: sub.id, newStatus, mpStatus, newRole });
    return { processed: true, action: `preapproval_${newStatus}` };
  }

  // Evento de PAYMENT (pagamento recorrente mensal)
  if (type === "payment") {
    if (!id) return { processed: false, action: "no_payment_id" };

    // Consulta o payment no MP p/ obter status + external_reference.
    // O external_reference e o ponteiro seguro para localizar a assinatura
    // correta (format: "sub_<clientId>_<planId>"). Sem isto cairiamos no
    // bug B2 (downgrade em massa de TODOS os VIPs ativos).
    let mpPaymentStatus = "";
    let externalReference = "";
    try {
      const { Payment } = await import("mercadopago");
      const paymentCfg = new MercadoPagoConfig({
        accessToken: (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim()
      });
      const paymentApi = new Payment(paymentCfg);
      const payment = await paymentApi.get({ id: Number(id) }) as {
        status?: string;
        external_reference?: string;
      };
      mpPaymentStatus = payment.status || "";
      externalReference = payment.external_reference || "";
    } catch (err) {
      console.warn("[subscriptionService] webhook: falha ao consultar payment no MP:", (err as Error).message);
    }

    // Localiza a assinatura correta via external_reference (formato "sub_<clientId>_<planId>")
    // ou, em fallback, pelo mp_preapproval_id informado.
    let targetSub: { id: string; client_id: string; plan_id: string; mp_preapproval_id: string | null } | null = null;

    if (externalReference) {
      // Tenta parsear o formato "sub_<clientId>_<planId>" (definido em createSubscriptionPreapproval).
      const m = /^sub_(.+)_(.+)$/.exec(externalReference);
      if (m) {
        const clientId = m[1];
        const planId = m[2];
        targetSub = await prisma.clientSubscription.findFirst({
          where: { client_id: clientId, plan_id: planId },
          select: { id: true, client_id: true, plan_id: true, mp_preapproval_id: true }
        });
      }
      // Se nao bateu pelo par clientId+planId, tenta pelo external_reference
      // direto (caso o MP tenha devolvido o literal sub_<...>_<...>).
      if (!targetSub) {
        targetSub = await prisma.clientSubscription.findFirst({
          where: { mp_preapproval_id: externalReference },
          select: { id: true, client_id: true, plan_id: true, mp_preapproval_id: true }
        });
      }
    }

    if (!targetSub) {
      console.warn("[subscriptionService] webhook: nao foi possivel localizar a assinatura dona do payment:", { paymentId: id, externalReference });
      return { processed: false, action: "subscription_not_located" };
    }

    // (A) Pagamento recorrente REJEITADO: suspende SOMENTE a assinatura dona
    // do payment + faz downgrade SOMENTE do cliente pagador. ANTES deste fix,
    // isto fazia downgrade em massa de TODOS os VIPs ativos no sistema.
    if (mpPaymentStatus === "rejected" || mpPaymentStatus === "cancelled") {
      console.warn("[subscriptionService] webhook: pagamento rejeitado — suspensao + downgrade do cliente pagador:", {
        paymentId: id, status: mpPaymentStatus, subId: targetSub.id, clientId: targetSub.client_id
      });

      await prisma.clientSubscription.update({
        where: { id: targetSub.id },
        data: { status: "cancelled", cancelled_at: new Date() }
      });
      await prisma.client.update({
        where: { id: targetSub.client_id },
        data: { role: "Membro" }
      });
      console.log("[subscriptionService] webhook: DOWNGRADE do cliente pagador -> Membro:", targetSub.client_id);
      return { processed: true, action: `payment_${mpPaymentStatus}_downgrade` };
    }

    // (B) Pagamento recorrente APROVADO: renovacao OK — atualiza expires_at
    // da assinatura correta (+30 ou +90 dias conforme plano). ANTES deste fix
    // este bloco apenas logava (nao renovava expires_at); tambem havia um
    // log duplicado. Agora renova de fato e mantem status=authorized.
    if (mpPaymentStatus === "approved") {
      const plan = await prisma.subscriptionPlan.findUnique({
        where: { id: targetSub.plan_id },
        select: { duration_days: true }
      });
      const days = plan?.duration_days || 30;
      const newExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      await prisma.clientSubscription.update({
        where: { id: targetSub.id },
        data: { status: "authorized", expires_at: newExpiresAt, cancelled_at: null }
      });
      // Garante role=VIP (renovacao confirmada = continua VIP)
      await prisma.client.update({
        where: { id: targetSub.client_id },
        data: { role: "VIP" }
      });
      console.log("[subscriptionService] webhook: pagamento aprovado — renovacao automatica OK:", {
        subId: targetSub.id, clientId: targetSub.client_id, newExpiresAt: newExpiresAt.toISOString()
      });
      return { processed: true, action: "payment_approved" };
    }

    return { processed: true, action: `payment_${mpPaymentStatus || "unknown"}` };
  }

  return { processed: false, action: `unknown_type_${type}` };
}

// Lista assinaturas do cliente logado (area "Minha Assinatura").
export async function listClientSubscriptions(clientId: string) {
  return prisma.clientSubscription.findMany({
    where: { client_id: clientId },
    include: { plan: { select: { id: true, name: true, plan_cycle: true, duration_days: true, discount_pct: true } } },
    orderBy: { created_at: "desc" }
  });
}
