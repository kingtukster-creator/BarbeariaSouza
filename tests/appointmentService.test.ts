// =============================================================
// Testes: appointmentService
// Verifica a logica central de criacao de agendamento:
//   - expediente (08h-19h, seg-sab; domingo rejeitado)
//   - rejeicao de data passada
//   - rejeicao de conflito (overbook) para mesmo barbeiro (409)
//   - criacao com sucesso quando sem conflito
// mocks: prisma, getServiceOrThrow, getBarberOrThrow (via prisma)
// =============================================================
import { describe, it, expect, beforeEach, vi } from "vitest";

// --- Mock do prisma ---
// vi.hoisted() garante que prismaMock exista quando a factory do vi.mock
// (hoisted ao topo do modulo) rodar — evita "Cannot access before init".
// Inclui $transaction em DUAS formas:
//   1) callback: prisma.$transaction(async (tx) => {...})  -> repassa prismaMock
//      como `tx` (usado por createAppointment para checagem+insercao atomica).
//   2) array:    prisma.$transaction([promise1, promise2]) -> Promise.all
//      (usado por listAdminAppointments para COUNT+FINDMANY no mesmo snapshot).
// Ambas as formas precisam ser suportadas pois o appointmentService usa as duas.
const prismaMock = vi.hoisted(() => ({
  service: { findUnique: vi.fn() },
  barber: { findUnique: vi.fn() },
  appointment: {
    findMany: vi.fn(),
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    count: vi.fn()
  },
  client: { findUnique: vi.fn() },
  $executeRaw: vi.fn(),
  $transaction: vi.fn(async (arg: unknown) => {
    // Forma callback: prisma.$transaction(async (tx) => { ... })
    if (typeof arg === "function") return arg(prismaMock);
    // Forma array: prisma.$transaction([p1, p2]) -> Promise.all
    if (Array.isArray(arg)) return Promise.all(arg);
    throw new Error("prismaMock.$transaction: forma nao suportada");
  })
}));
vi.mock("../src/config/prisma", () => ({ prisma: prismaMock }));

import { createAppointment, updateAppointmentStatus, listAdminAppointments } from "../src/services/appointmentService";
import { AppError } from "../src/utils/AppError";

const service = { id: "svc-1", title: "Corte", price: 60, duration_minutes: 30, description: "" };
const barber  = { id: "barb-1", name: "Diego", specialty: "Barba", is_active: true };

function mockServiceBarber() {
  prismaMock.service.findUnique.mockResolvedValue(service);
  prismaMock.barber.findUnique.mockResolvedValue(barber);
}

// Horario de expediente atual (src/utils/time.ts):
//   Seg-Sex: 17h-23h | Sab-Dom: 09h-22h (domingo e permitido).
// 2099-09-15 e terca-feira (dia util -> 17h-23h).
const baseInput = {
  client_name: "Joao Silva",
  client_phone: "(11) 99999-9999",
  service_id: "svc-1",
  barber_id: "barb-1",
  start_time: "2099-09-15T18:00:00.000Z" // terca-feira 18:00 UTC (dentro de 17h-23h)
};

describe("appointmentService.createAppointment", () => {
  beforeEach(() => {
    prismaMock.service.findUnique.mockReset();
    prismaMock.barber.findUnique.mockReset();
    prismaMock.appointment.findMany.mockReset();
    prismaMock.appointment.create.mockReset();
  });

  it("cria agendamento sem conflito", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]); // sem conflitos
    const created = {
      id: "appt-1",
      ...baseInput,
      barber_id: "barb-1",
      service_id: "svc-1",
      start_time: new Date(baseInput.start_time),
      end_time: new Date("2099-09-15T18:30:00.000Z"),
      status: "pending",
      service,
      barber,
      client: null
    };
    prismaMock.appointment.create.mockResolvedValue(created);

    const result = await createAppointment({ ...baseInput, client_id: null });
    expect(result.id).toBe("appt-1");
    expect(prismaMock.appointment.create).toHaveBeenCalledOnce();
    expect(prismaMock.appointment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        client_name: "Joao Silva",
        service_id: "svc-1",
        barber_id: "barb-1",
        status: "pending"
      })
    }));
  });

  it("persiste payment_method=IN_PERSON e payment_status=PENDING por default", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]);
    prismaMock.appointment.create.mockResolvedValue({
      id: "appt-p1", client_name: "Joao Silva", status: "pending",
      start_time: new Date(baseInput.start_time), end_time: new Date("2099-09-15T18:30:00.000Z")
    });
    await createAppointment({ ...baseInput, client_id: null }); // sem payment_method
    expect(prismaMock.appointment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        payment_method: "IN_PERSON",
        payment_status: "PENDING"
      })
    }));
  });

  it("persiste payment_method=ONLINE quando o cliente escolhe pagar no site", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([]);
    prismaMock.appointment.create.mockResolvedValue({
      id: "appt-p2", client_name: "Joao Silva", status: "pending",
      start_time: new Date(baseInput.start_time), end_time: new Date("2099-09-15T18:30:00.000Z")
    });
    await createAppointment({ ...baseInput, client_id: null, payment_method: "ONLINE" });
    expect(prismaMock.appointment.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        payment_method: "ONLINE",
        payment_status: "PENDING"
      })
    }));
  });

  it("rejeita conflito de horario (overbook) -> 409", async () => {
    mockServiceBarber();
    // Agendamento existente confirmado das 18:00 as 18:30 mesmo dia + barbeiro
    prismaMock.appointment.findMany.mockResolvedValue([
      {
        id: "a1",
        barber_id: "barb-1",
        start_time: new Date("2099-09-15T18:00:00.000Z"),
        end_time: new Date("2099-09-15T18:30:00.000Z"),
        status: "confirmed"
      }
    ]);
    // start_time candidata 18:15 (18:15-18:45 sobrepoe 18:00-18:30)
    await expect(createAppointment({ ...baseInput, start_time: "2099-09-15T18:15:00.000Z", client_id: null }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(prismaMock.appointment.create).not.toHaveBeenCalled();
  });

  it("permite agendamento encostado (18:30 logo apos 18:00 terminando 18:30)", async () => {
    mockServiceBarber();
    prismaMock.appointment.findMany.mockResolvedValue([
      { id: "a1", barber_id: "barb-1", start_time: new Date("2099-09-15T18:00:00.000Z"), end_time: new Date("2099-09-15T18:30:00.000Z"), status: "confirmed" }
    ]);
    prismaMock.appointment.create.mockResolvedValue({
      id: "appt-2", ...baseInput, start_time: new Date("2099-09-15T18:30:00.000Z"), end_time: new Date("2099-09-15T19:00:00.000Z"), status: "pending"
    });
    const result = await createAppointment({ ...baseInput, start_time: "2099-09-15T18:30:00.000Z", client_id: null });
    expect(result.id).toBe("appt-2");
    expect(prismaMock.appointment.create).toHaveBeenCalledOnce();
  });

  it("rejeita horario fora do expediente (antes das 08h)", async () => {
    mockServiceBarber();
    await expect(createAppointment({ ...baseInput, start_time: "2099-09-15T07:30:00.000Z", client_id: null }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejeita horario fora do expediente (depois do fim - apos 23h)", async () => {
    mockServiceBarber();
    await expect(createAppointment({ ...baseInput, start_time: "2099-09-15T23:30:00.000Z", client_id: null }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejeita domingo fora do expediente (antes das 09h)", async () => {
    mockServiceBarber();
    // 2099-09-20 e domingo -> expediente 09h-22h; 08:30 e antes da abertura
    await expect(createAppointment({ ...baseInput, start_time: "2099-09-20T08:30:00.000Z", client_id: null }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejeita data no passado", async () => {
    mockServiceBarber();
    await expect(createAppointment({ ...baseInput, start_time: "2020-01-01T11:00:00.000Z", client_id: null }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejeita start_time invalido", async () => {
    mockServiceBarber();
    await expect(createAppointment({ ...baseInput, start_time: "nao-e-data", client_id: null }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejeita barbeiro inexistente -> 404", async () => {
    prismaMock.service.findUnique.mockResolvedValue(service);
    prismaMock.barber.findUnique.mockResolvedValue(null);
    await expect(createAppointment({ ...baseInput, client_id: null })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejeita servico inexistente -> 404", async () => {
    prismaMock.service.findUnique.mockResolvedValue(null);
    prismaMock.barber.findUnique.mockResolvedValue(barber);
    await expect(createAppointment({ ...baseInput, client_id: null })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("appointmentService.updateAppointmentStatus", () => {
  beforeEach(() => {
    prismaMock.appointment.findMany.mockReset();
    prismaMock.appointment.findUnique.mockReset();
    prismaMock.appointment.update.mockReset();
  });

  it("atualiza status e devolve o atualizado", async () => {
    // O service le existing.service.title / barber.name / start_time / cliente
    // para disparar a notificacao (que e no-op em teste, sem SMTP/Twilio) e
    // para o broadcast() (que usa start_time.toISOString()).
    prismaMock.appointment.findUnique.mockResolvedValue({
      id: "appt-1",
      status: "pending",
      payment_method: "IN_PERSON",
      payment_status: "PENDING",
      client_name: "Joao Silva",
      client_phone: "(11) 99999-9999",
      client_id: null,
      start_time: new Date("2099-09-15T18:00:00.000Z"),
      service,
      barber,
      client: null
    });
    // O retorno do update precisa ter start_time (Date) para o broadcast()
    // chamar updated.start_time.toISOString() sem TypeError.
    prismaMock.appointment.update.mockResolvedValue({
      id: "appt-1",
      status: "confirmed",
      payment_method: "IN_PERSON",
      payment_status: "PENDING",
      client_name: "Joao Silva",
      client_id: null,
      start_time: new Date("2099-09-15T18:00:00.000Z"),
      service,
      barber,
      client: null
    });
    const updated = await updateAppointmentStatus("appt-1", "confirmed");
    expect(updated.status).toBe("confirmed");
    expect(prismaMock.appointment.update).toHaveBeenCalledOnce();
  });

  it("retorna 404 quando agendamento nao existe", async () => {
    prismaMock.appointment.findUnique.mockResolvedValue(null);
    await expect(updateAppointmentStatus("inexistente", "confirmed")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("appointmentService.listAdminAppointments", () => {
  beforeEach(() => {
    prismaMock.appointment.findMany.mockReset();
    prismaMock.appointment.count.mockReset();
  });

  it("filtra por data especifica", async () => {
    prismaMock.appointment.count.mockResolvedValue(0);
    prismaMock.appointment.findMany.mockResolvedValue([]);
    await listAdminAppointments({ date: "2099-09-15" });
    const arg = prismaMock.appointment.findMany.mock.calls[0][0];
    const where = arg.where;
    expect(where.start_time.gte.toISOString()).toContain("2099-09-15T00:00:00");
    expect(where.start_time.lte.toISOString()).toContain("2099-09-15T23:59:59");
  });

  it("usa intervalo de 30 dias quando range=upcoming", async () => {
    prismaMock.appointment.count.mockResolvedValue(0);
    prismaMock.appointment.findMany.mockResolvedValue([]);
    await listAdminAppointments({ range: "upcoming" });
    const arg = prismaMock.appointment.findMany.mock.calls[0][0];
    const startMs = arg.where.start_time.gte.getTime();
    const endMs = arg.where.start_time.lte.getTime();
    // ~30 dias em milissegundos (29-30 dias depende de horario de verao); aceitamos faixa.
    const delta = endMs - startMs;
    expect(delta).toBeGreaterThan(29 * 24 * 60 * 60 * 1000 - 1);
    expect(delta).toBeLessThan(31 * 24 * 60 * 60 * 1000);
  });

  it("filtra por barber_id e status", async () => {
    prismaMock.appointment.count.mockResolvedValue(0);
    prismaMock.appointment.findMany.mockResolvedValue([]);
    await listAdminAppointments({ barber_id: "barb-1", status: "confirmed" });
    const arg = prismaMock.appointment.findMany.mock.calls[0][0];
    expect(arg.where.barber_id).toBe("barb-1");
    expect(arg.where.status).toBe("confirmed");
  });
});
