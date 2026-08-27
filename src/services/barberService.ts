// =============================================================
// Service: Barbeiros (somente leitura publica / ativos)
// =============================================================
import { prisma } from "../config/prisma";
import { AppError } from "../utils/AppError";

export async function listActiveBarbers() {
  const barbers = await prisma.barber.findMany({
    where: { is_active: true },
    orderBy: { name: "asc" }
  });
  return barbers;
}

export async function getBarberOrThrow(id: string) {
  const barber = await prisma.barber.findUnique({ where: { id } });
  if (!barber || !barber.is_active) throw new AppError("Barbeiro nao encontrado ou inativo", 404);
  return barber;
}
