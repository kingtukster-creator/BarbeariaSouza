// =============================================================
// Configuracao central de variaveis de ambiente
//
// CORRECAO DE ORDEM DE CARREGAMENTO (bug do 401 do Mercado Pago):
// O objeto `env` ANTES capturava os valores de process.env em snapshot
// (uma unica vez no module load). Se o servidor fosse iniciado ANTES
// do .env conter o MERCADOPAGO_ACCESS_TOKEN, o snapshot ficava ""
// para sempre — mesmo que o .env fosse atualizado depois, o `env`
// continuava vazio (log "MP rejeitou as credenciais 401" soava
// contraditorio, pois o token ja estava no .env).
//
// AGORA: os campos MERCADOPAGO_* sao GETTERS que leem process.env em
// tempo real a cada acesso. Assim, sempre refletem o estado atual do
// process.env, independentemente da ordem de importacao dos modulos.
// Os demais campos (JWT, PORT, etc.) permanecem snapshot — saofixos
// apos startup e nao precisam de reatividade.
//
// Alem disso, o dotenv.config() e feito AQUI (logo no topo) para
// garantir que process.env esteja populado antes de qualquer getter
// ser chamado. Como Este modulo e importado por todos os services,
// ele obrigatoriamente roda antes do paymentService.
// =============================================================
import dotenv from "dotenv";
import path from "path";

const dotenvResult = dotenv.config({ path: path.resolve(process.cwd(), ".env") });

// Log de debug do carregamento do .env (so em dev para nao poluir prod)
if (process.env.NODE_ENV !== "production") {
  if (dotenvResult.error) {
    console.warn("[env] Aviso: nao foi possivel ler .env:", dotenvResult.error.message);
    console.warn(`[env] Path tentado: ${path.resolve(process.cwd(), ".env")}`);
  } else {
    const count = Object.keys(dotenvResult.parsed || {}).length;
    const mpPresent = !!dotenvResult.parsed?.MERCADOPAGO_ACCESS_TOKEN;
    const mpLen = dotenvResult.parsed?.MERCADOPAGO_ACCESS_TOKEN?.length ?? 0;
    const mpPrefix = dotenvResult.parsed?.MERCADOPAGO_ACCESS_TOKEN?.slice(0, 4) ?? "";
    console.log(
      `[env] .env carregado | ${count} var(s) | MP token: ${mpPresent ? `SIM (${mpLen} chars, prefix="${mpPrefix}")` : "NAO"}`
    );
  }
}

function parseHourMinute(raw: string, fallback: [number, number]): [number, number] {
  const match = /^(\d{1,2}):(\d{2})$/.exec((raw || "").trim());
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallback;
  return [h, m];
}

const start = parseHourMinute(process.env.BUSINESS_HOUR_START || "08:00", [8, 0]);
const end = parseHourMinute(process.env.BUSINESS_HOUR_END || "19:00", [19, 0]);

// PROD/SNDBOX DETECTION para o log de startup
function mpKind(): string {
  const t = (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
  if (!t) return "AUSENTE";
  if (t.startsWith("APP_USR-")) return "PRODUCAO";
  if (t.startsWith("TEST-")) return "SANDBOX";
  return "DESCONHECIDO";
}

export const env = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: Number(process.env.PORT) || 3000,
  DATABASE_URL: process.env.DATABASE_URL || "file:./dev.db",
  BUSINESS_HOUR_START_MIN: start[0] * 60 + start[1], // minutos desde 00:00
  BUSINESS_HOUR_END_MIN: end[0] * 60 + end[1],
  JWT_SECRET: process.env.JWT_SECRET || "dev-insecure-secret-change-me-1234567890",
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "8h", // legacy (acesso longo) - mantido p/ compat
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || "7d",
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || "dev-insecure-refresh-secret-change-me-0987654321",
  // Mercado Pago (Pix) — GETTERS reativos ao process.env (correção do bug 401):
  // leem o valor atual em cada acesso, nao snapshot do module load.
  // Em dev, se vazio, o paymentService mock o QR Code.
  get MERCADOPAGO_ACCESS_TOKEN(): string {
    return (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
  },
  get MERCADOPAGO_PUBLIC_KEY(): string {
    return (process.env.MERCADOPAGO_PUBLIC_KEY || "").trim();
  },
  get MERCADOPAGO_CLIENT_ID(): string {
    return (process.env.MERCADOPAGO_CLIENT_ID || "").trim();
  },
  get MERCADOPAGO_CLIENT_SECRET(): string {
    return (process.env.MERCADOPAGO_CLIENT_SECRET || "").trim();
  },
  get MERCADOPAGO_NOTIFICATION_URL(): string {
    return (process.env.MERCADOPAGO_NOTIFICATION_URL || "").trim();
  },
  // CLIENT_BACK_URL: URL pública base do frontend (redirecionamentos do MP).
  // MP EXIGE URL absoluta valida com http:// ou https://. Em dev:
  // http://localhost:3000. Em prod: https://seudominio.com (obrigatoriamente https).
  get CLIENT_BACK_URL(): string {
    const raw = (process.env.CLIENT_BACK_URL || "").trim();
    if (!raw) return "http://localhost:3000"; // fallback dev
    // Garante que tem protocolo valido (MP rejeita URLs sem http:// ou https://)
    if (!/^https?:\/\//i.test(raw)) return `http://${raw}`;
    return raw;
  },
  get MERCADOPAGO_KIND(): string {
    return mpKind();
  }
};
