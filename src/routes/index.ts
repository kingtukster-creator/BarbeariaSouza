// =============================================================
// Router principal da API v1
// =============================================================
import { Router } from "express";
import { listServices } from "../controllers/serviceController";
import { listBarbers } from "../controllers/barberController";
import { listAvailability } from "../controllers/availabilityController";
import {
  createAppointment,
  listAdminAppointments,
  updateAdminAppointmentStatus,
  listAdminBarbers,
  streamAdminAppointments,
  exportAdminAppointments
} from "../controllers/appointmentController";
import { login, refresh, logout } from "../controllers/authController";
import {
  register,
  login as clientLogin,
  refresh as clientRefresh,
  logout as clientLogout,
  myAppointments,
  me,
  updatePhone as clientUpdatePhone,
  updatePassword as clientUpdatePassword,
  streamClientAppointments
} from "../controllers/clientAuthController";
import { requireAuth, requireClient, optionalClient } from "../middleware/auth";
import { registerLimiter, loginLimiter } from "../middleware/rateLimiter";
import { createPix, pixWebhook, confirmPixPayment, verifyPixCredentials } from "../controllers/paymentController";
import {
  listPlans,
  createPreapproval,
  listMySubscriptions,
  checkMyQuota,
  subscriptionWebhook
} from "../controllers/subscriptionController";

const router = Router();

// --- Rotas publicas ---
router.get("/services", listServices);
router.get("/barbers", listBarbers);
router.get("/availability", listAvailability);
// GET /plans -> lista planos ativos do Clube VIP (publico, sem auth).
router.get("/plans", listPlans);
// POST /subscriptions/webhook -> webhook do MP para notificacoes de assinatura
router.post("/subscriptions/webhook", subscriptionWebhook);

// POST /appointments: se o cliente estiver logado (Bearer valido), vincula o client_id.
// Anonimo continua funcionando.
router.post("/appointments", optionalClient, createAppointment);

// --- Pagamentos (Pix via Mercado Pago) ---
// GET  /payments/verify   -> diagnostico isolado das credenciais MP (nao cria cobranca)
// POST /payments/pix      -> gera cobranca Pix p/ um rascunho (draft) de agendamento
// POST /payments/confirm  -> confirma pagamento (manual via botao "Ja fiz o pagamento"
//                            ou futuro webhook) e promove o draft a pending definitivo
// POST /payments/webhook  -> recebe notificacoes de pagamento do Mercado Pago
router.get("/payments/verify", verifyPixCredentials);
router.post("/payments/pix", createPix);
router.post("/payments/confirm", confirmPixPayment);
router.post("/payments/webhook", pixWebhook);

// --- Autenticacao ADMIN ---
router.post("/auth/login", loginLimiter, login);
router.post("/auth/refresh", refresh);
router.post("/auth/logout", requireAuth, logout);

// --- Autenticacao + area CLIENTE ---
router.post("/client/register", registerLimiter, register);
router.post("/client/login", loginLimiter, clientLogin);
router.post("/client/refresh", clientRefresh);
router.post("/client/logout", requireClient, clientLogout);
router.get("/client/me", requireClient, me);
router.get("/client/appointments", requireClient, myAppointments);
router.put("/client/phone", requireClient, clientUpdatePhone);
router.put("/client/password", requireClient, clientUpdatePassword);
// GET /client/stream -> SSE (Server-Sent Events) para area "Meus Agendamentos"
// do cliente em tempo real. Auth via ?token=<access_token> (EventSource nao
// suporta headers custom). Filtrado por clientIdFilter (cliente so ve seus
// eventos — ver realtime.ts).
router.get("/client/stream", requireClient, streamClientAppointments);

// --- Clube VIP (Assinaturas via Mercado Pago Preapproval) ---
// POST /subscriptions/preapproval  -> cria assinatura no MP (requer client logado)
// GET  /subscriptions/me           -> assinaturas do cliente logado
// GET  /subscriptions/quota        -> verifica cota do cliente (1 corte/semana)
router.post("/subscriptions/preapproval", requireClient, createPreapproval);
router.get("/subscriptions/me", requireClient, listMySubscriptions);
router.post("/subscriptions/quota", requireClient, checkMyQuota);

// --- Rotas administrativas (protegidas por JWT admin) ---
router.get("/admin/barbers", requireAuth, listAdminBarbers);
router.get("/admin/appointments", requireAuth, listAdminAppointments);
router.get("/admin/export", requireAuth, exportAdminAppointments);
router.patch("/admin/appointments/:id", requireAuth, updateAdminAppointmentStatus);
// GET /admin/stream -> SSE (Server-Sent Events) para painel admin em tempo real.
// Auth via ?token=<access_token> (EventSource nao suporta headers custom).
router.get("/admin/stream", requireAuth, streamAdminAppointments);

export default router;
