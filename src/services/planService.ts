// =============================================================
// Service: Planos de Assinatura (Clube VIP) — Montagem Dinâmica
//
// NOVO FLUXO:
//   - Cliente escolhe o ciclo (Mensal ou Trimestral)
//   - Cliente marca os serviços que quer incluir na visita semanal
//   - Backend CALCULA o preço final com descontos (combo + ciclo)
//   - Frontend NUNCA envia o preço — só a lista de service_ids + ciclo
//
// REGRA DE PREÇOS (backend é a fonte da verdade):
//   1. Soma dos preços base dos serviços escolhidos (do DB `services.price`)
//   2. Desconto COMBO: 2+ serviços → aplica combo_discount_pct (default 15%)
//   3. Desconto CICLO: se TRIMESTRAL, aplica plan.discount_pct (default 10%)
//   4. O resultado é o `calculated_price` (mensal) enviado ao MP.
// =============================================================
import { prisma } from "../config/prisma";
import { AppError } from "../utils/AppError";

export interface PlanPublicView {
  id: string;
  name: string;
  plan_cycle: string;        // "MENSAL" | "TRIMESTRAL"
  description: string | null;
  duration_days: number;
  discount_pct: number;       // ex: 0.10 = 10% OFF no ciclo trimestral
  sort_order: number;
}

function toPublicView(p: {
  id: string; name: string; plan_cycle: string; description: string | null;
  duration_days: number; discount_pct: number; sort_order: number;
}): PlanPublicView {
  return {
    id: p.id, name: p.name, plan_cycle: p.plan_cycle, description: p.description,
    duration_days: p.duration_days, discount_pct: p.discount_pct, sort_order: p.sort_order
  };
}

// Lista planos ativos (templates MENSAL/TRIMESTRAL), ordenados por sort_order.
// Publico (sem auth) — usado pelo frontend do cliente na secao "Clube VIP".
export async function listActivePlans(): Promise<PlanPublicView[]> {
  const plans = await prisma.subscriptionPlan.findMany({
    where: { is_active: true },
    orderBy: [{ sort_order: "asc" }]
  });
  return plans.map(toPublicView);
}

export async function getPlanOrThrow(planId: string) {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
  if (!plan || !plan.is_active) throw new AppError("Plano de assinatura nao encontrado ou inativo", 404);
  return plan;
}

// =============================================================
// CALCULA PREÇO DO PLANO (backend = source of truth)
//
// NOVA FÓRMULA MATEMÁTICA:
//   1. Soma os valores base dos serviços selecionados (do DB).
//   2. Multiplica pela quantidade de semanas do ciclo:
//        - Mensal:    multiplicador = 4  (4 semanas)
//        - Trimestral: multiplicador = 13 (13 semanas)
//      Resultado = Subtotal.
//   3. Desconto Combo: se 2+ serviços, aplica 5% OFF sobre o Subtotal.
//   4. Valor Final (líquido) = Subtotal - Desconto Combo.
//      Este é o valor exato injetado no transaction_amount do MP.
//
// Exemplo (Cabelo+Barba, Mensal):
//   Soma base: 25 + 15 = 40
//   × 4 semanas = 160 (Subtotal)
//   5% de 160 = 8 (Desconto)
//   Final: 160 - 8 = R$ 152,00
// =============================================================
export interface CalculatedPlanPrice {
  plan_id: string;
  plan_cycle: string;
  duration_days: number;
  multiplier: number;             // 4 (mensal) ou 13 (trimestral)
  service_ids: string[];
  service_names: string[];
  base_price: number;             // soma dos preços unitários (1 semana)
  subtotal: number;               // base_price × multiplier
  combo_discount_pct: number;     // 0.05 se 2+ serviços, senao 0
  combo_discount_amount: number;  // subtotal × combo_discount_pct
  final_price: number;            // subtotal - combo_discount_amount (enviado ao MP)
  reason: string;
}

// Multiplicador de semanas por ciclo:
// - Mensal (30 dias)     ≈ 4 semanas  (multiplicador 4)
// - Trimestral (90 dias) ≈ 13 semanas (multiplicador 13)
const CYCLE_MULTIPLIER: Record<string, number> = {
  MENSAL: 4,
  TRIMESTRAL: 13
};

// Desconto Combo: 5% OFF quando 2+ serviços
const COMBO_DISCOUNT_PCT = 0.05;

export async function calculatePlanPrice(
  planId: string,
  serviceIds: string[]
): Promise<CalculatedPlanPrice> {
  const plan = await getPlanOrThrow(planId);

  if (!serviceIds || serviceIds.length === 0) {
    throw new AppError("Selecione pelo menos 1 servico para montar seu plano.", 400);
  }

  // Busca precos REAIS no banco (nao confia no frontend).
  const uniqueIds = Array.from(new Set(serviceIds));
  const services = await prisma.service.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, title: true, price: true }
  });

  if (services.length !== uniqueIds.length) {
    throw new AppError("Um ou mais servicos selecionados sao invalidos.", 400);
  }

  // 1) Soma precos base (valor de 1 semana)
  const basePrice = services.reduce((acc, s) => acc + (s.price || 0), 0);
  const serviceNames = services.map(s => s.title);

  // 2) Multiplicacao do ciclo (4 mensal / 13 trimestral) -> Subtotal
  const multiplier = CYCLE_MULTIPLIER[plan.plan_cycle] || 4;
  const subtotal = basePrice * multiplier;

  // 3) Desconto Combo: 5% OFF sobre o Subtotal se 2+ serviços
  const comboDiscountPct = uniqueIds.length >= 2 ? COMBO_DISCOUNT_PCT : 0;
  const comboDiscountAmount = subtotal * comboDiscountPct;

  // 4) Valor Final (líquido) = Subtotal - Desconto
  const finalPrice = Math.round((subtotal - comboDiscountAmount) * 100) / 100;

  // Motivo exibido no MP e no DB
  const reason = `Plano ${plan.name} (${serviceNames.join(" + ")})`;

  console.log("[planService] calculo de plano (NOVA FORMULA):", {
    plan: plan.name, cycle: plan.plan_cycle, multiplier,
    services: serviceNames, basePrice,
    subtotal, comboDiscountPct, comboDiscountAmount,
    finalPrice, reason
  });

  return {
    plan_id: plan.id,
    plan_cycle: plan.plan_cycle,
    duration_days: plan.duration_days,
    multiplier,
    service_ids: uniqueIds,
    service_names: serviceNames,
    base_price: basePrice,
    subtotal,
    combo_discount_pct: comboDiscountPct,
    combo_discount_amount: comboDiscountAmount,
    final_price: finalPrice,
    reason
  };
}
