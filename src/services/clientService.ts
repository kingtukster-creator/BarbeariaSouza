// =============================================================
// Service: Clientes (cadastro, login, area do cliente)
// Hash de senha com bcrypt, access token (curto) + refresh token
// (persistido em banco) com claim kind=client.
//
// CORRECAO DE SEGURANCA (defense-in-depth):
// - registerClient e getClientById usam `select` explicito SEM password,
//   garantindo que o hash bcrypt nunca entre em memoria nos fluxos que nao
//   precisam validacao (cadastro / consulta de perfil). Mesmo nao vazando
//   para o HTTP (controllers selecionam campos), evita exposicao em logs
//   acidentais e em qualquer futuro uso do objeto retornado.
// - loginClient e updatePassword precisam do hash para bcrypt.compare,
//   logo mantemos `password` apenas nesses dois fluxos controlados.
// =============================================================
import bcrypt from "bcryptjs";
import { prisma } from "../config/prisma";
import { AppError } from "../utils/AppError";
import { issueTokenPair } from "./tokenService";

export interface ClientAuthResult {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  client: { id: string; name: string; email: string; phone: string | null; role: string };
}

// Selecao explicita dos campos publicos do cliente (sem password).
const CLIENT_PUBLIC_SELECT = {
  select: { id: true, name: true, email: true, phone: true, role: true, created_at: true }
};

export async function registerClient(input: {
  name: string; email: string; password: string; phone?: string;
}): Promise<ClientAuthResult> {
  const email = input.email.trim().toLowerCase();
  const exists = await prisma.client.findUnique({ where: { email } });
  if (exists) throw new AppError("Email ja cadastrado", 409);

  // Hash bcrypt (custo 10) — a senha em texto puro nunca e persistida.
  const hashed = await bcrypt.hash(input.password, 10);
  // Mass assignment seguro: campo `role` NAO e aceito do req.body — clientes
  // publicos sao sempre criados como "Membro" (default do schema). Upgrade
  // para "VIP" so acontece via webhook do Mercado Pago (assinatura autorizada).
  // select explicito SEM password: o hash nao entra no objeto retornado.
  const client = await prisma.client.create({
    data: {
      name: input.name.trim(),
      email,
      password: hashed,
      role: "Membro", // explicit default (defense-in-depth; schema ja tem default)
      phone: (input.phone || "").trim() || null
    },
    ...CLIENT_PUBLIC_SELECT
  });

  return issueForClient(client);
}

export async function loginClient(email: string, password: string): Promise<ClientAuthResult> {
  const cleanEmail = email.trim().toLowerCase();
  // Login precisa do hash para bcrypt.compare — busca completa intencional.
  const client = await prisma.client.findUnique({ where: { email: cleanEmail } });
  if (!client) throw new AppError("Credenciais invalidas", 401);
  const ok = await bcrypt.compare(password, client.password);
  if (!ok) throw new AppError("Credenciais invalidas", 401);
  // Repassa apenas campos publicos para issueForClient (sem password).
  return issueForClient({
    id: client.id, name: client.name, email: client.email, phone: client.phone, role: client.role || "Membro"
  });
}

function issueForClient(client: { id: string; name: string; email: string; phone: string | null; role?: string }): Promise<ClientAuthResult> {
  return issueTokenPair({
    subjectId: client.id,
    kind: "client",
    extra: { email: client.email, name: client.name }
  }).then((pair) => ({
    access_token: pair.access_token,
    refresh_token: pair.refresh_token,
    expires_at: pair.expires_at,
    client: { id: client.id, name: client.name, email: client.email, phone: client.phone, role: client.role || "Membro" }
  }));
}

// Lista agendamentos do cliente logado, ordenados por start_time desc
export async function listClientAppointments(clientId: string) {
  const appointments = await prisma.appointment.findMany({
    where: { client_id: clientId },
    include: { service: true, barber: true },
    orderBy: { start_time: "desc" }
  });
  return appointments;
}

// Helper: busca cliente por id (usado pelo middleware p/ validar token kind=client
// e pelo controller /client/me). Usa select SEM password para garantir que o
// hash bcrypt nunca entre em memoria fora dos fluxos controlados de login/senha.
export async function getClientById(id: string) {
  return prisma.client.findUnique({ where: { id }, ...CLIENT_PUBLIC_SELECT });
}

// Atualiza o telefone do cliente logado.
export async function updatePhone(clientId: string, phone: string) {
  const client = await prisma.client.update({
    where: { id: clientId },
    data: { phone: phone.trim() || null },
    select: { id: true, name: true, email: true, phone: true }
  });
  return client;
}

// Redefine a senha do cliente logado. Exige senha atual valida (bcrypt.compare).
// Lanca AppError 400 se a senha atual nao bater com o hash salvo.
// Aqui o password precisa ser buscado para bcrypt.compare — busca controlada.
export async function updatePassword(clientId: string, currentPassword: string, newPassword: string) {
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) throw new AppError("Cliente nao encontrado", 404);
  const ok = await bcrypt.compare(currentPassword, client.password);
  if (!ok) throw new AppError("Senha atual incorreta", 400);
  const hashed = await bcrypt.hash(newPassword, 10);
  await prisma.client.update({
    where: { id: clientId },
    data: { password: hashed }
  });
  return { ok: true };
}
