// =============================================================
// Service: Autenticacao do painel admin
// Login com username/senha (bcrypt) e emicao de access token (curto)
// + refresh token (persistido em banco).
// =============================================================
import bcrypt from "bcryptjs";
import { prisma } from "../config/prisma";
import { AppError } from "../utils/AppError";
import { issueTokenPair } from "./tokenService";

export interface LoginResult {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; username: string; name: string; role: string };
}

// Faz o login: valida credenciais, gera par access+refresh.
export async function login(username: string, password: string): Promise<LoginResult> {
  const user = await prisma.adminUser.findUnique({ where: { username } });
  if (!user || !user.is_active) {
    throw new AppError("Credenciais invalidas", 401);
  }
  const ok = await bcrypt.compare(password, user.password);
  if (!ok) throw new AppError("Credenciais invalidas", 401);

  const pair = await issueTokenPair({
    subjectId: user.id,
    kind: "admin",
    extra: { username: user.username, name: user.name, role: user.role }
  });

  return {
    access_token: pair.access_token,
    refresh_token: pair.refresh_token,
    expires_at: pair.expires_at,
    user: { id: user.id, username: user.username, name: user.name, role: user.role }
  };
}

// Cria um novo admin (usado pelo seed). Faz o hash da senha.
export async function createAdmin(username: string, password: string, name: string, role = "admin") {
  const hashed = await bcrypt.hash(password, 10);
  return prisma.adminUser.create({
    data: { username, password: hashed, name, role }
  });
}
