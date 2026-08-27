// =============================================================
// Utilitarios de tempo / horario comercial
// Horarios por dia da semana:
//   - Segunda a Sexta (getUTCDay 1..5): 17:00 as 23:00
//   - Sabado e Domingo (getUTCDay 6 e 0): 09:00 as 22:00
// Os Date manipulados aqui sao sempre criados como
// "YYYY-MM-DDTHH:MM:00.000Z" (UTC) pelo availabilityService,
// portanto usamos getUTCHours/getUTCDay para consistencia.
// =============================================================
import { env } from "../config/env";

// Converte minutos (desde 00:00) para string HH:MM
export function minutesToHHMM(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Converte string HH:MM para minutos desde 00:00
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// Limites (em minutos desde 00:00) por dia da semana.
// getUTCDay: 0=domingo, 1=segunda, ..., 6=sabado.
// Seg-Sex: 17h-23h | Sab e Dom: 09h-22h
export function businessRangeForDay(weekDay: number): { startMin: number; endMin: number } {
  // 0=domingo, 6=sabado -> fim de semana
  if (weekDay === 0 || weekDay === 6) {
    return { startMin: 9 * 60, endMin: 22 * 60 };
  }
  // 1..5 -> segunda a sexta
  return { startMin: 17 * 60, endMin: 23 * 60 };
}

// Gera slots possiveis em intervalos de `slotStepMinutes` dentro do
// expediente do dia espec\u00edfico. Recebe o weekDay (0..6) para escolher o range.
export function generateBusinessSlots(weekDay: number, slotStepMinutes = 15): number[] {
  const { startMin, endMin } = businessRangeForDay(weekDay);
  const slots: number[] = [];
  for (let t = startMin; t < endMin; t += slotStepMinutes) {
    slots.push(t);
  }
  return slots;
}

// Verifica se uma janela [start, end) (Date em UTC) esta dentro do
// expediente do proprio dia (semana). Considera virada de dia quando
// o servico termina apos meia-noite (raro, mas correto): usa o dia de
// inicio para a regra de abertura e valida also que o fim nao'excede o
// range do mesmo dia.
export function isWithinBusinessHours(start: Date, end: Date): boolean {
  const startMin = start.getUTCHours() * 60 + start.getUTCMinutes();
  const endMin = end.getUTCHours() * 60 + end.getUTCMinutes();
  // Se o servico cruza meia-noite (endMin <= startMin), esta fora do expediente
  if (endMin <= startMin) return false;
  const range = businessRangeForDay(start.getUTCDay());
  return startMin >= range.startMin && endMin <= range.endMin;
}

// Sobreposicao de intervalos [aIni, aFim) e [bIni, bFim)
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

// Compara datas "YYYY-MM-DD" sem timezone. Retorna -1/0/1.
export function compareDateISO(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// Data de hoje como string "YYYY-MM-DD" no horario local do servidor
export function todayISO(): string {
  const n = new Date();
  const pad = (n2: number) => String(n2).padStart(2, "0");
  return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
}

// Localiza horario (YYYY-MM-DD) em UTC para queries com Prisma + SQLite
export function dayRangeInUTC(dateISO: string): { start: Date; end: Date } {
  const start = new Date(`${dateISO}T00:00:00.000Z`);
  const end = new Date(`${dateISO}T23:59:59.999Z`);
  return { start, end };
}

// Descritor textual do expediente para um dia da semana (usado no front).
// weekDay: 0=dom..6=sab. Retorna, por exemplo, "Seg-Sex 17h as 23h".
export function businessHoursLabel(weekDay: number): string {
  if (weekDay === 0 || weekDay === 6) return "Sábado e Domingo • 09h às 22h";
  return "Segunda a Sexta • 17h às 23h";
}

// Mantemos refer\u00eancia as env vars legadas (BUSINESS_HOUR_*) para nao quebrar
// imports externos, porem nao sao mais usadas pela logica de expediente.
export const _legacyEnv = env;
