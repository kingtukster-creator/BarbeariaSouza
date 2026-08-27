// =============================================================
// Middlewares de rate limiting (express-rate-limit)
// Protegem against abuso/spam em rotas de autenticacao.
//  - registerLimiter : max 3 cadastros  / IP / 24h  (anti-spam de contas)
//  - loginLimiter    : max 5 tentativas / IP / 15min (anti forca bruta)
//  ambas respondem 429 com { success:false, message } no padrao da API.
// =============================================================
import rateLimit from "express-rate-limit";
import type { Request, Response } from "express";

interface RateLimitBody {
  success: false;
  message: string;
}

// --- Cadastro de cliente: 3 req / IP / 24h ---
export const registerLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 3,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  statusCode: 429,
  message: "Limite de contas excedido para esta rede. Tente novamente amanha.",
  handler: (_req, res) => {
    res.status(429).json({
      success: false,
      message: "Limite de contas excedido para esta rede. Tente novamente amanha."
    } satisfies RateLimitBody);
  },
  // // keys por IP ja e o default; explicito p/ legibilidade
  keyGenerator: (req: Request) => req.ip ?? "unknown"
});

// --- Login (admin e cliente): 5 tentativas / IP / 15min ---
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  statusCode: 429,
  message: "IP bloqueado temporariamente por excesso de tentativas. Tente novamente em 15 minutos.",
  handler: (_req: Request, res: Response) => {
    const body: RateLimitBody = {
      success: false,
      message: "IP bloqueado temporariamente por excesso de tentativas. Tente novamente em 15 minutos."
    };
    res.status(429).json(body);
  },
  keyGenerator: (req: Request) => req.ip ?? "unknown",
  // Conta apenas tentativas que chegam ao controller (validacao de schema
  // aprovada). Tentativas com payload malformado que falham no Zod tambem
  // gastam o contador, o que e desejavel contra enumeracao/forca bruta.
  skipSuccessfulRequests: false
});
