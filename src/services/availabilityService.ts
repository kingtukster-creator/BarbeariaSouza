// =============================================================
// Service: Disponibilidade
// Calcula dinamicamente os horarios livres para um barbeiro em
// um dia, respeitando o horario comercial (08h-19h) e a duracao
// do servico selecionado.
// =============================================================
import { prisma } from "../config/prisma";
import { getServiceOrThrow } from "./serviceService";
import { getBarberOrThrow } from "./barberService";
import { AppError } from "../utils/AppError";
import {
  dayRangeInUTC,
  generateBusinessSlots,
  isWithinBusinessHours,
  overlaps,
  todayISO
} from "../utils/time";

// Saida para o front: slots livres formatados HH:MM com datetime ISO
export interface AvailabilitySlot {
  time: string;       // "HH:MM"
  start_time: string; // ISO
  end_time: string;   // ISO
}

export async function getAvailability(barber_id: string, service_id: string, dateISO: string): Promise<AvailabilitySlot[]> {
  const barber = await getBarberOrThrow(barber_id);
  const service = await getServiceOrThrow(service_id);

  // Validacao da data (nao permitir datas no passado).
  // Comparacao feita em strings YYYY-MM-DD p/ evitar problemas de timezone.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) throw new AppError("Data invalida", 400);
  if (dateISO < todayISO()) throw new AppError("Nao e possivel agendar para datas passadas", 400);

  const dayDate = new Date(`${dateISO}T00:00:00.000Z`);
  const weekDay = dayDate.getUTCDay();

  // Buscar agendamentos confirmados OU pendentes do barbeiro naquele dia
  // (cancelados liberam o horario)
  const { start, end } = dayRangeInUTC(dateISO);
  const existing = await prisma.appointment.findMany({
    where: {
      barber_id: barber.id,
      status: { in: ["pending", "confirmed"] },
      start_time: { gte: start, lte: end }
    },
    orderBy: { start_time: "asc" }
  });

  // Para cada slot candidato (em minutos desde 00:00) verificar se o
  // servico completo "cabe" e nao sobrepoe a nenhum agendamento existente.
  // A grade agora depende do dia da semana (regras por dia).
  const slots = generateBusinessSlots(weekDay, 15);
  const durationMSC = service.duration_minutes * 60 * 1000;
  const nowMs = Date.now(); // timestamp atual UTC
  const isToday = (dateISO === todayISO());
  const result: AvailabilitySlot[] = [];

  for (const slotMin of slots) {
    const slotStart = new Date(`${dateISO}T${String(Math.floor(slotMin / 60)).padStart(2, "0")}:${String(slotMin % 60).padStart(2, "0")}:00.000Z`);
    const slotEnd = new Date(slotStart.getTime() + durationMSC);

    // Se for hoje, descarta slots que ja comecaram ou vao comecar em menos de 1h
    if (isToday && slotStart.getTime() < nowMs + 60 * 60 * 1000) continue;

    if (!isWithinBusinessHours(slotStart, slotEnd)) continue;

    let conflict = false;
    for (const apt of existing) {
      if (overlaps(slotStart, slotEnd, apt.start_time, apt.end_time)) {
        conflict = true;
        break;
      }
    }
    if (!conflict) {
      result.push({
        time: `${String(slotStart.getUTCHours()).padStart(2, "0")}:${String(slotStart.getUTCMinutes()).padStart(2, "0")}`,
        start_time: slotStart.toISOString(),
        end_time: slotEnd.toISOString()
      });
    }
  }

  return result;
}
