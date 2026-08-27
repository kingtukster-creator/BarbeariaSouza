// =============================================================
// Service: Tokens (access + refresh) para admin e cliente
// - Access token: JWT curto (15m), assinado com JWT_SECRET
// - Refresh token: string aleatoria longa, persistida em banco
//   (tabela refresh_tokens), com expiracao de 7 dias.
// Login devolve ambos; cliente envia access no Authorization.
// Quando o access expira, o front chama /auth/refresh ou
// /client/refresh enviando { refresh_token } e recebe novo par.
// Rotacao: refresh antigo e revogado e novo e emitido (reuse detection).
// =============================================================
import jwt, { JwtPayload } from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { AppError } from "../utils/AppError";

export type TokenKind = "admin" | "client";

export interface AccessPayload {
  sub: string;
  kind: TokenKind;
  [key: string]: unknown;
}

interface IssueInput {
  subjectId: string;
  kind: TokenKind;
  extra: Record<string, unknown>;
}

interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_at: number; // unix ms do access token
}

// --- Access token (JWT curto) ---
export function signAccessToken(input: IssueInput): { token: string; expires_at: number } {
  const payload: AccessPayload = {
    sub: input.subjectId,
    kind: input.kind,
    ...input.extra
  };
  const expiresIn = env.JWT_ACCESS_EXPIRES_IN as string;
  const token = jwt.sign(payload, env.JWT_SECRET, { expiresIn: expiresIn as any });
  const decoded = jwt.decode(token) as JwtPayload | null;
  const expires_at = decoded && typeof decoded.exp === "number" ? decoded.exp * 1000 : Date.now() + 15 * 60 * 1000;
  return { token, expires_at };
}

// --- Refresh token (string aleatoria persistida em banco) ---
function randomToken(): string {
  // 48 bytes aleatorios em base64url (~64 chars). Suficiente para anti-forca.
  const buf = require("crypto").randomBytes(48);
  return buf.toString("base64url");
}

export async function issueRefreshToken(subjectId: string, kind: TokenKind): Promise<string> {
  const raw = randomToken();
  // Hash leve: armazenamos o hash do refresh token p/ que um vazamento do banco nao seja imediatamente usavel.
  const hashed = await bcrypt.hash(raw, 10);
  const expires_at = new Date(Date.now() + parseDurationMs(env.JWT_REFRESH_EXPIRES_IN));
  await prisma.refreshToken.create({
    data: {
      token: hashed,
      kind,
      subject_id: subjectId,
      expires_at
    }
  });
  return raw;
}

// Emite o par (access + refresh) e devolve estrutura pronta para a resposta da API.
export async function issueTokenPair(input: IssueInput): Promise<TokenPair> {
  const access = signAccessToken(input);
  const refresh = await issueRefreshToken(input.subjectId, input.kind);
  return { access_token: access.token, refresh_token: refresh, expires_at: access.expires_at };
}

// --- Verificacao de access token (usado pelos middlewares) ---
export function verifyAccessToken(token: string, expectedKind: TokenKind): AccessPayload {
  let payload: JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
  } catch {
    throw new AppError("Token invalido ou expirado", 401);
  }
  if (!payload || !payload.sub || !payload.kind) {
    throw new AppError("Token malformado", 401);
  }
  if (payload.kind !== expectedKind) {
    throw new AppError("Token nao autorizado para este contexto", 401);
  }
  return payload as unknown as AccessPayload;
}

// --- Rotacao do refresh token ---
// Recebe o refresh bruto, localiza o hash correspondente (comparando por bcrypt
// em todas as entradas do subject - simples e seguro para volume deste projeto),
// revoga o antigo e emite novo par.
export async function rotateRefreshToken(raw: string, expectedKind: TokenKind): Promise<TokenPair & { subjectId: string; extra: Record<string, unknown> }> {
  if (!raw) throw new AppError("Refresh token ausente", 400);
  const candidates = await prisma.refreshToken.findMany({
    where: { kind: expectedKind, revoked: false, expires_at: { gt: new Date() } }
  });
  if (!candidates.length) throw new AppError("Refresh token invalido ou expirado", 401);

  let matched: { id: string; subject_id: string } | null = null;
  for (const c of candidates) {
    const ok = await bcrypt.compare(raw, c.token);
    if (ok) { matched = c; break; }
  }
  if (!matched) throw new AppError("Refresh token invalido ou expirado", 401);

  // Revoga o refresh antigo (rotacao uno-use)
  await prisma.refreshToken.update({ where: { id: matched.id }, data: { revoked: true } });

  // Busca dados do subject para popular o access token
  let extra: Record<string, unknown> = {};
  if (expectedKind === "admin") {
    const admin = await prisma.adminUser.findUnique({ where: { id: matched.subject_id } });
    if (!admin || !admin.is_active) throw new AppError("Conta admin inativa", 401);
    extra = { username: admin.username, name: admin.name, role: admin.role };
  } else {
    const client = await prisma.client.findUnique({ where: { id: matched.subject_id } });
    if (!client) throw new AppError("Conta cliente invalida", 401);
    extra = { email: client.email, name: client.name };
  }

  const pair = await issueTokenPair({ subjectId: matched.subject_id, kind: expectedKind, extra });
  return { ...pair, subjectId: matched.subject_id, extra };
}

// --- Logout: revoga refresh tokens ativos do subject ---
export async function revokeAllSubjectRefreshTokens(subjectId: string, kind: TokenKind): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { subject_id: subjectId, kind, revoked: false },
    data: { revoked: true }
  });
}

// --- Limpeza de tokens expirados/revogados antigos (opcional, pode ser cron) ---
export async function pruneExpiredRefreshTokens(): Promise<number> {
  const result = await prisma.refreshToken.deleteMany({
    where: { expires_at: { lt: new Date() } }
  });
  return result.count;
}

// Converte duracao tipo "7d", "15m", "8h" em milissegundos
function parseDurationMs(d: string): number {
  const m = /^(\d+)\s*([smhd])$/.exec((d || "").trim());
  if (!m) return 7 * 24 * 60 * 60 * 1000;
  const n = Number(m[1]);
  switch (m[2]) {
    case "s": return n * 1000;
    case "m": return n * 60 * 1000;
    case "h": return n * 60 * 60 * 1000;
    case "d": return n * 24 * 60 * 60 * 1000;
    default:  return 7 * 24 * 60 * 60 * 1000;
  }
}
