// =============================================================
// Servidor Express - Barbearia Souza
// =============================================================
// PRELOAD do dotenv: DEVE ser o primeiro import para que process.env.*
// estejam populados antes de qualquer service (paymentService,
// prisma, auth) ser avaliado. Sem isto, em algumas ordens de import
// o env.MERCADOPAGO_ACCESS_TOKEN chegava vazio ao paymentService.
import "./config/dotenv";
import express, { Request, Response } from "express";
import path from "path";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
import { errorHandler } from "./middleware/errorHandler";
import { notFound } from "./middleware/notFound";
import apiRouter from "./routes";

const app = express();

// --- trust proxy (1 hop): atras de nginx/render/vercel Express encherga o IP
// real do cliente em req.ip (via X-Forwarded-For). Essencial para os rate
// limiters do auth (register/login) funcionarem por IP real e nao pelo IP do
// proxy. "1" = confia apenas no primeiro hop (seguro em producao).
app.set("trust proxy", 1);

// --- Seguranca / utilitarios ---
app.use(helmet({ contentSecurityPolicy: false })); // CSP off p/ permitir Tailwind CDN
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
if (env.NODE_ENV !== "test") app.use(morgan("dev"));

// --- Arquivos estaticos (frontend) ---
const publicDir = path.join(__dirname, "public");
// Em desenvolvimento, desativa cache p/ o navegador sempre pegar a versao nova.
app.use((req, _res, next) => {
  if (env.NODE_ENV !== "production") {
    _res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    _res.setHeader("Pragma", "no-cache");
    _res.setHeader("Expires", "0");
  }
  next();
});
app.use(express.static(publicDir));

// --- API REST ---
app.use("/api/v1", apiRouter);

// --- Health check ---
app.get("/health", (_req: Request, res: Response) => res.json({ status: "ok" }));

// --- Painel administrativo ---
app.get("/admin", (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, "admin.html"));
});

// --- SPA: raiz ---
app.get("/", (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

// --- Login (pagina estatica) ---
app.get("/login", (_req: Request, res: Response) => {
  res.sendFile(path.join(publicDir, "login.html"));
});

// --- 404 + erros ---
app.use(notFound);
app.use(errorHandler);

app.listen(env.PORT, () => {
  // Log de diagnostico do token do Mercado Pago (jamais exibe o token completo).
  // Apenas prefix + tamanho, para confirmar que o .env foi lido corretamente.
  const mpToken = env.MERCADOPAGO_ACCESS_TOKEN;
  const mpStatus = mpToken
    ? `CARREGADO (${mpToken.length} chars, prefix="${mpToken.slice(0, 4)}", tipo=${env.MERCADOPAGO_KIND})`
    : "AUSENTE (modo mock ativo)";
  console.log("\n============================================");
  console.log("  Barbearia Souza - API rodando");
  console.log("  Cliente : http://localhost:" + env.PORT);
  console.log("  Admin   : http://localhost:" + env.PORT + "/admin");
  console.log("  API     : http://localhost:" + env.PORT + "/api/v1");
  console.log("  MP Token: " + mpStatus);
  console.log("  Back URL: " + env.CLIENT_BACK_URL);
  console.log("============================================\n");
});

export default app;
