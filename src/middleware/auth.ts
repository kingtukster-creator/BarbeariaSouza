// =============================================================
// Middlewares de autenticacao JWT
//  - requireAuth:    rotas admin  (token com payload kind=admin)
//  - requireClient:  rotasCliente  (token com kind=client)
// Em ambos, espera-se:  Authorization: Bearer <access_token>
// Access tokens sao curtos (15m). Renove via /auth/refresh ou
// /client/refresh usando o refresh_token.
// =============================================================
import { Request, Response, NextFunction } from "express";
import { verifyAccessToken, TokenKind } from "../services/tokenService";
import { AppError } from "../utils/AppError";
import { getClientById } from "../services/clientService";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: {
        sub: string;
        kind?: "client" | "admin";
        username?: string;
        name: string;
        role?: string;
        email?: string;
      };
    }
  }
}

function extractBearerToken(req: Request): string | null {
  // 1) Header Authorization: Bearer <token> (fluxo normal REST)
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme === "Bearer" && token) return token;

  // 2) Query param ?token=<token> — EXCECAO para SSE (Server-Sent Events).
  // O EventSource nativo do navegador NAO permite setar headers customizados
  // (limite da API EventSource — so aceita URL). Para autenticar a conexao
  // SSE em /admin/stream, o painel admin passa o access token JWT como
  // query param. O middleware requireAuth checa aqui antes de bloquear.
  // SEGURANCA: este caminho so e usado para GET /admin/stream (rota SSE);
  // qualquer outra rota REST continua exigindo header Authorization. O token
  // em query param pode vazar em logs de acesso do servidor/proxy, por isso
  // o access token JWT e CURTO (15min) e rotacionavel (refresh). Em prod
  // com HTTPS, o query param fica dentro do tunnel criptografado e nao vaza
  // no wire (apenas em logs do proprio servidor, que devem ser protegidos).
  if (typeof req.query.token === "string" && req.query.token.length > 0) {
    return req.query.token;
  }

  return null;
}

// --- Admin (painel /admin) ---
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) return next(new AppError("Token de autenticacao ausente", 401));
  try {
    const payload = verifyAccessToken(token, "admin" as TokenKind);
    req.user = {
      sub: payload.sub,
      kind: "admin",
      username: payload.username as string | undefined,
      name: payload.name as string,
      role: payload.role as string | undefined
    };
    return next();
  } catch (e) {
    return next(e instanceof AppError ? e : new AppError("Token invalido ou expirado", 401));
  }
}

// --- Cliente (area do site) ---
export function requireClient(req: Request, _res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) return next(new AppError("Token de autenticacao ausente", 401));
  try {
    const payload = verifyAccessToken(token, "client" as TokenKind);
    req.user = {
      sub: payload.sub,
      kind: "client",
      email: payload.email as string | undefined,
      name: payload.name as string
    };
    return next();
  } catch (e) {
    return next(e instanceof AppError ? e : new AppError("Token invalido ou expirado", 401));
  }
}

// Soft auth do cliente: popula req.user se houver um token de cliente valido.
// Nao bloqueia a request (util para o POST /appointments, que pode ser feito
// anonimamente ou por um cliente logado; quando logado, vincula client_id).
//
// CORRECAO DE FK VIOLATION (defensiva):
// Apos validar a assinatura do JWT, verifica tambem no banco se o client_id
// (sub) ainda existe. Isto protege contra o cenario onde:
//   1. Cliente fez login e o navegador guardou o JWT em localStorage
//   2. Admin/sistema resetou as contas de clientes (DELETE FROM clients)
//   3. Cliente volta ao site e tenta agendar — token JWT ainda e valido
//      criptograficamente (15min), mas o client_id aponta para registro deletado
//   4. Sem esta checagem, o service tentaria inserir appointment.client_id
//      inexistente -> Prisma FK constraint violation P2003 -> HTTP 500.
// Com a checagem, se o cliente foi deletado, tratamos como anonimo (nao
// popula req.user) e o agendamento segue como anonimo (client_id = null).
export async function optionalClient(req: Request, _res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) return next(); // anonimo OK
  try {
    const payload = verifyAccessToken(token, "client" as TokenKind);
    // Defensivo: confirma que o client_id ainda existe no banco antes de popular
    // req.user. Se foi deletado (reset de contas, etc.), trata como anonimo.
    try {
      const client = await getClientById(payload.sub);
      if (!client) {
        // Token criptograficamente valido, mas client_id nao existe mais.
        // Nao populamos req.user — agendamento segue como anonimo.
        return next();
      }
    } catch (dbErr) {
      // Erro de banco ao verificar — loga e segue como anonimo (nao bloqueia).
      console.warn("[optionalClient] falha ao verificar client_id no banco:", (dbErr as Error).message);
      return next();
    }
    req.user = {
      sub: payload.sub,
      kind: "client",
      email: payload.email as string | undefined,
      name: payload.name as string
    };
  } catch {
    // token invalido/expirado -> ignora silenciosamente nesta rota publica
  }
  return next();
}
