// =============================================================
// Service: Servicos (somente leitura publica)
// =============================================================
import { prisma } from "../config/prisma";
import { AppError } from "../utils/AppError";

export async function listServices() {
  const services = await prisma.service.findMany({ orderBy: { price: "asc" } });
  return services;
}

export async function getServiceOrThrow(id: string) {
  const service = await prisma.service.findUnique({ where: { id } });
  if (!service) throw new AppError("Servico nao encontrado", 404);
  return service;
}
