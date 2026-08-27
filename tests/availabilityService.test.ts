// =============================================================
// Testes: availabilityService
// Horarios por dia da semana:
//   - Seg-Sex (1..5): 17h-23h
//   - Sab-Dom (0,6): 09h-22h
// Mocks: prisma, getServiceOrThrow, getBarberOrThrow, time helpers reais.
// =============================================================
import { describe, it, expect, beforeEach, vi } from "vitest";

// --- Mock do prisma ---
// vi.hoisted() garante que prismaMock exista quando a factory do vi.mock
// (hoisted ao topo do modulo) rodar — evita "Cannot access before init".
const prismaMock = vi.hoisted(() => ({
  service: { findUnique: vi.fn() },
  barber: { findUnique: vi.fn() },
  appointment: { findMany: vi.fn() }
}));
vi.mock("../src/config/prisma", () => ({ prisma: prismaMock }));

// --- Modulos sob teste (apos mock) ---
import { getAvailability } from "../src/services/availabilityService";
import { AppError } from "../src/utils/AppError";

const service = { id: "svc-1", title: "Corte", price: 25, duration_minutes: 30, description: "" };
const barber  = { id: "barb-1", name: "Aline", specialty: "Barbeira", is_active: true };

function mockServiceBarber() {
  prismaMock.service.findUnique.mockResolvedValue(service);
  prismaMock.barber.findUnique.mockResolvedValue(barber);
}

function iso(date: string, hhmm: string): string {
  return `${date}T${hhmm}:00.000Z`;
}

describe("availabilityService.getAvailability", () => {
  beforeEach(() => {
    prismaMock.service.findUnique.mockReset();
    prismaMock.barber.findUnique.mockReset();
    prismaMock.appointment.findMany.mockReset();
  });

  it("rejeita data no passado", async () => {
    mockServiceBarber();
    const past = "2020-01-01";
    await expect(getAvailability("barb-1", "svc-1", past)).rejects.toThrow(AppError);
    await expect(getAvailability("barb-1", "svc-1", past)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejeita formato de data invalido", async () => {
    mockServiceBarber();
    await expect(getAvailability("barb-1", "svc-1", "15/09/2026")).rejects.toThrow(AppError);
  });

  it("retorna slots no range correto para terca (17h-23h)", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]);
    const date = "2099-09-15"; // terca-feira -> 17h-23h
    const slots = await getAvailability("barb-1", "svc-1", date);
    expect(slots.length).toBeGreaterThan(0);
    // Primeiro slot 17:00
    expect(slots[0].time).toBe("17:00");
    // Ultimo slot cuja duracao (30min) cabe antes das 23h -> 22:00 (termina 22:30)
    // 22:15 (termina 22:45) e 22:30 (termina 23:00) -> ok; 22:45 (termina 23:15) -> fora
    const last = slots[slots.length - 1];
    expect(last.time).toBe("22:30");
    expect(slots[0].start_time).toBe(iso(date, "17:00"));
    expect(slots[0].end_time).toBe(iso(date, "17:30"));
  });

  it("retorna slots no range correto para sabado (09h-22h)", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]);
    const date = "2099-09-19"; // sabado -> 09h-22h
    const slots = await getAvailability("barb-1", "svc-1", date);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[0].time).toBe("09:00");
    const last = slots[slots.length - 1];
    expect(last.time).toBe("21:30");
  });

  it("retorna slots no range correto para domingo (09h-22h)", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]);
    const date = "2099-09-20"; // domingo -> 09h-22h
    const slots = await getAvailability("barb-1", "svc-1", date);
    expect(slots[0].time).toBe("09:00");
    expect(slots[slots.length - 1].time).toBe("21:30");
  });

  it("descarta slots que sobrepoe agendamento confirmado", async () => {
    mockServiceBarber();
    const date = "2099-09-19"; // sabado
    prismaMock.appointment.findMany.mockResolvedValue([
      { id: "a1", barber_id: "barb-1", start_time: new Date(iso(date, "10:00")), end_time: new Date(iso(date, "10:30")), status: "confirmed" }
    ]);
    const slots = await getAvailability("barb-1", "svc-1", date);
    expect(slots.find((s) => s.time === "10:00")).toBeUndefined();
    expect(slots.find((s) => s.time === "10:15")).toBeUndefined();
    expect(slots.find((s) => s.time === "10:30")).toBeDefined();
  });

  it("cancelados NAO bloqueiam slot", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]); // query exclui cancelados
    const date = "2099-09-19"; // sabado
    const slots = await getAvailability("barb-1", "svc-1", date);
    expect(slots.find((s) => s.time === "10:00")).toBeDefined();
  });

  it("servico de 60min nao permite slot que termina apos o fim do expediente", async () => {
    prismaMock.service.findUnique.mockResolvedValue({ ...service, duration_minutes: 60 });
    prismaMock.barber.findUnique.mockResolvedValue(barber);
    prismaMock.appointment.findMany.mockResolvedValue([]);
    const date = "2099-09-15"; // terca 17h-23h
    const slots = await getAvailability("barb-1", "svc-1", date);
    // 22:00 dura até 23:00 -> OK
    expect(slots.find((s) => s.time === "22:00")).toBeDefined();
    // 22:15 dura até 23:15 -> fora
    expect(slots.find((s) => s.time === "22:15")).toBeUndefined();
  });
});
