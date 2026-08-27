// =============================================================
// Schemas de validacao com Zod (reutilizado nas controllers)
// =============================================================
import { z } from "zod";

const uuid = z.string().uuid("ID invalido (esperado UUID)");

export const availabilityQuerySchema = z.object({
  barber_id: uuid,
  service_id: uuid,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data deve estar no formato YYYY-MM-DD")
});

export const createAppointmentSchema = z.object({
  client_name: z.string().min(2, "Nome do cliente obrigatorio").max(120),
  client_phone: z.string().min(8, "Telefone invalido").max(30).regex(/^[+\d\s().-]+$/, "Telefone contem caracteres invalidos"),
  service_id: uuid,
  barber_id: uuid,
  start_time: z.string().refine((v) => !isNaN(Date.parse(v)), "start_time invalido"),
  // Metodo de pagamento: ONLINE (pagar no site / futuro gateway) ou
  // IN_PERSON (pagar no salao) ou SUBSCRIPTION (Clube VIP — 1 corte/semana).
  // Default IN_PERSON para nao quebrar clientes antigos que nao enviam o campo.
  payment_method: z.enum(["ONLINE", "IN_PERSON", "SUBSCRIPTION"]).default("IN_PERSON")
});

export const adminAppointmentsQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  range: z.enum(["upcoming"]).optional(),
  barber_id: uuid.optional(),
  // "draft" = aguardando pagamento Pix (NAO consome a agenda).
  // Admin pode querer ver todos (sem filtro) ou filtrar so drafts para limpeza.
  status: z.enum(["draft", "pending", "confirmed", "completed", "cancelled"]).optional(),
  // Busca global (Debounce no frontend): case-insensitive por client_name,
  // client_phone OU service.title (Prisma OR + contains + mode insensitive).
  search: z.string().min(1).max(120).optional(),
  // Paginacao: page (1-based, default 1), limit (default 10, max 100).
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10)
});

export const updateStatusSchema = z.object({
  status: z.enum(["pending", "confirmed", "completed", "cancelled"])
});

// --- Admin ---
export const loginSchema = z.object({
  username: z.string().min(1, "Usuario obrigatorio").max(60),
  password: z.string().min(1, "Senha obrigatoria").max(120)
});

// --- Cliente (cadastro/login) ---
// Senha forte: min 8 chars, pelo menos 1 maiuscula, 1 minuscula, 1 numero, 1 simbolo
export const strongPasswordSchema = z.string()
  .min(8, "Senha deve ter no minimo 8 caracteres")
  .max(120, "Senha muito longa")
  .regex(/[a-z]/, "Inclua uma letra minuscula")
  .regex(/[A-Z]/, "Inclua uma letra maiuscula")
  .regex(/\d/, "Inclua um numero")
  .regex(/[^A-Za-z0-9]/, "Inclua um caractere especial");

export const clientRegisterSchema = z.object({
  name: z.string().min(2, "Nome obrigatorio").max(120),
  email: z.string().email("Email invalido").max(180),
  phone: z.string().min(8, "Telefone invalido").max(30).regex(/^[+\d\s().-]+$/, "Telefone invalido").optional().or(z.literal("")),
  password: strongPasswordSchema
});

export const clientLoginSchema = z.object({
  email: z.string().email("Email invalido"),
  password: z.string().min(1, "Senha obrigatoria")
});

// --- Atualizacao de telefone (PUT /client/phone) ---
export const clientPhoneSchema = z.object({
  phone: z.string().min(8, "Telefone invalido").max(30).regex(/^[+\d\s().-]+$/, "Telefone invalido")
});

// --- Redefinicao de senha (PUT /client/password) ---
export const clientPasswordSchema = z.object({
  current_password: z.string().min(1, "Senha atual obrigatoria"),
  new_password: strongPasswordSchema
});

// --- Refresh token ---
export const refreshTokenSchema = z.object({
  refresh_token: z.string().min(1, "Refresh token obrigatorio").max(2048)
});

// --- Confirmacao de pagamento Pix ---
// Recebe o appointment_id (na verdade um DRAFT) e o promove para pending
// apos checagem atomica de conflito. Usado pelo botao "Já fiz o pagamento"
// no frontend e (futuramente) pelo webhook do Mercado Pago via external_reference.
export const confirmPaymentSchema = z.object({
  appointment_id: uuid
});
