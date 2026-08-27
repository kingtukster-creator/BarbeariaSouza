// =============================================================
// Service: Notificacoes (e-mail + SMS)
// Dispara mensagens ao cliente quando o status do agendamento
// muda para "confirmed" (ou outros se configurado).
//
// Providers sao OPCIONAIS:
//  - SMTP via nodemailer (se SMTP_HOST/USER/PASS configurados)
//  - SMS via twilio (se TWILIO_ACCOUNT_SID/AUTH_TOKEN/FROM configurados)
//
// Sem credenciais: log informativo apenas (nao quebra a app).
// Usamos require() dinâmico (try/catch) para que a ausencia dos
// pacotes `nodemailer`/`twilio` nao derrube o boot.
// =============================================================
import { env } from "../config/env";

export interface NotificationPayload {
  toName: string;
  toEmail?: string;
  toPhone?: string;
  subject: string;
  message: string;
  appointmentId: string;
  serviceName: string;
  barberName: string;
  startTimeISO: string;
}

type SmtpConfig = {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
};

type TwilioConfig = {
  accountSid: string;
  authToken: string;
  fromNumber: string;
};

let _smtp: SmtpConfig | null = null;
let _twilio: TwilioConfig | null = null;
let _notifiedKeys: Set<string> = new Set();

function parseSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM;
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  return { host, port, user, pass, from: from || `"Barbearia Souza" <no-reply@barbearia.com>` };
}

function parseTwilioConfig(): TwilioConfig | null {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const fromNumber = process.env.TWILIO_FROM;
  if (!accountSid || !authToken || !fromNumber) return null;
  return { accountSid, authToken, fromNumber };
}

async function sendEmail(payload: NotificationPayload): Promise<boolean> {
  if (!_smtp) _smtp = parseSmtpConfig();
  if (!_smtp || !payload.toEmail) {
    console.log(`[notify] e-mail SKIPPED (sem config SMTP ou sem email do cliente): "${payload.subject}"`);
    return false;
  }
  try {
    // require dinamico para nao quebrar a app se nodemailer nao estiver instalado
    const nodemailer = require("nodemailer");
    const transporter = nodemailer.createTransport({
      host: _smtp.host,
      port: _smtp.port,
      secure: _smtp.port === 465,
      auth: { user: _smtp.user, pass: _smtp.pass }
    });
    await transporter.sendMail({
      from: _smtp.from,
      to: `${payload.toName} <${payload.toEmail}>`,
      subject: payload.subject,
      text: payload.message,
      html: buildEmailHtml(payload)
    });
    console.log(`[notify] e-mail enviado para ${payload.toEmail} -> "${payload.subject}"`);
    return true;
  } catch (e) {
    console.warn(`[notify] falha ao enviar e-mail para ${payload.toEmail}:`, (e as Error).message);
    return false;
  }
}

async function sendSms(payload: NotificationPayload): Promise<boolean> {
  if (!_twilio) _twilio = parseTwilioConfig();
  if (!_twilio || !payload.toPhone) {
    console.log(`[notify] SMS SKIPPED (sem config Twilio ou sem telefone do cliente)`);
    return false;
  }
  try {
    const twilio = require("twilio");
    const client = twilio(_twilio.accountSid, _twilio.authToken);
    const phoneE164 = normalizePhoneE164(payload.toPhone);
    await client.messages.create({
      from: _twilio.fromNumber,
      to: phoneE164,
      body: `${payload.subject} - ${payload.message}`
    });
    console.log(`[notify] SMS enviado para ${phoneE164}`);
    return true;
  } catch (e) {
    console.warn(`[notify] falha ao enviar SMS para ${payload.toPhone}:`, (e as Error).message);
    return false;
  }
}

// Normaliza telefone brasileiro para E.164 (ex.: "(11) 99999-9999" -> "+5511999999999")
function normalizePhoneE164(phone: string): string {
  let d = String(phone || "").replace(/\D/g, "");
  if (!d.startsWith("+")) {
    if (d.length === 11 || d.length === 10) d = "55" + d;       // assumed Brasil
    else if (d.length === 13 && d.startsWith("55")) { /* ja */
    } else if (d.length === 12 && d.startsWith("55")) { /* ja 55+DDD+8 */
    }
    d = "+" + d;
  }
  return d;
}

function buildEmailHtml(p: NotificationPayload): string {
  const dt = new Date(p.startTimeISO);
  const dataHora = dt.toLocaleString("pt-BR", { dateStyle: "long", timeStyle: "short" });
  return `
    <div style="font-family:Inter,Arial,sans-serif;background:#0a0a0b;padding:24px;color:#e8e8ec">
      <div style="max-width:520px;margin:0 auto;background:#151518;border:1px solid #2a2a30;border-radius:14px;overflow:hidden">
        <div style="background:linear-gradient(135deg,#d4af37,#f5c451);padding:18px 24px;color:#0a0a0b;font-weight:700;font-size:18px">
          Barbearia Souza
        </div>
        <div style="padding:24px">
          <h2 style="margin:0 0 8px;color:#d4af37">${escapeHtmlText(p.subject)}</h2>
          <p style="color:#8b8b95;margin:0 0 16px">Ola ${escapeHtmlText(p.toName)}, seu agendamento foi confirmado:</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px">
            <tr><td style="color:#8b8b95;padding:6px 0">Servico</td><td style="padding:6px 0;color:#e8e8ec">${escapeHtmlText(p.serviceName)}</td></tr>
            <tr><td style="color:#8b8b95;padding:6px 0">Profissional</td><td style="padding:6px 0">${escapeHtmlText(p.barberName)}</td></tr>
            <tr><td style="color:#8b8b95;padding:6px 0">Data/Hora</td><td style="padding:6px 0">${escapeHtmlText(dataHora)}</td></tr>
          </table>
          <p style="color:#8b8b95;margin-top:18px;font-size:12px">ID: ${escapeHtmlText(p.appointmentId)}</p>
          <p style="color:#e8e8ec;margin-top:8px">${escapeHtmlText(p.message)}</p>
        </div>
      </div>
    </div>`;
}

function escapeHtmlText(s: string): string {
  // Entidades HTML corretas (defense-in-depth contra XSS no template de e-mail).
  // Antes tinha entidades malformadas ('<': '<', '>': '>', '"': 'quot;', "'": '#39;')
  // que NAO escapavam os caracteres —🐛 XSS potencial no HTML do e-mail.
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  return String(s ?? "").replace(/[&<>"']/g, (c) => map[c]);
}

// --- Disparo combinado ---
// Idempotente por appointmentId+status para nao reenviar ao reexecutar
// a mesma transicao.
export async function notifyAppointmentConfirmed(payload: NotificationPayload): Promise<{ email: boolean; sms: boolean }> {
  const key = `${payload.appointmentId}:confirmed`;
  if (_notifiedKeys.has(key)) {
    console.log(`[notify] "${key}" ja notificado, pulando`);
    return { email: false, sms: false };
  }
  const [email, sms] = await Promise.all([sendEmail(payload), sendSms(payload)]);
  if (email || sms) _notifiedKeys.add(key);
  return { email, sms };
}

// Reset do cache de notificacao (exposicao util para testes).
export function resetNotificationCache(): void {
  _notifiedKeys = new Set();
}

// Detecta se a feature esta ativa (algum provider configurado)
export function notificationsConfigured(): { email: boolean; sms: boolean } {
  return {
    email: !!parseSmtpConfig(),
    sms:  !!parseTwilioConfig()
  };
}
