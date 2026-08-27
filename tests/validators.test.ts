// =============================================================
// Testes: validators (Zod)
// Verifica regras criticas de validacao:
//   - senha forte (8+ chars, maiuscula, minuscula, numero, simbolo)
//   - createAppointmentSchema (uuids, telefone, start_time parseable)
//   - adminAppointmentsQuerySchema (range, status)
// =============================================================
import { describe, it, expect } from "vitest";
import {
  strongPasswordSchema,
  clientRegisterSchema,
  clientLoginSchema,
  createAppointmentSchema,
  adminAppointmentsQuerySchema,
  updateStatusSchema,
  refreshTokenSchema,
  availabilityQuerySchema
} from "../src/utils/validators";

describe("strongPasswordSchema", () => {
  it("aceita senha forte", () => {
    expect(() => strongPasswordSchema.parse("Senha@123")).not.toThrow();
    expect(() => strongPasswordSchema.parse("Abcd1234!")).not.toThrow();
  });
  it("rejeita curta", () => {
    expect(() => strongPasswordSchema.parse("Aa1!")).toThrow();
  });
  it("rejeita sem maiuscula", () => {
    expect(() => strongPasswordSchema.parse("senha@123")).toThrow();
  });
  it("rejeita sem minuscula", () => {
    expect(() => strongPasswordSchema.parse("SENHA@123")).toThrow();
  });
  it("rejeita sem numero", () => {
    expect(() => strongPasswordSchema.parse("Senha@!")).toThrow();
  });
  it("rejeita sem simbolo", () => {
    expect(() => strongPasswordSchema.parse("Senha123")).toThrow();
  });
});

describe("clientRegisterSchema", () => {
  const valid = { name: "Joao Silva", email: "joao@exemplo.com", phone: "(11) 99999-9999", password: "Senha@123" };
  it("aceita payload completo valido", () => {
    expect(() => clientRegisterSchema.parse(valid)).not.toThrow();
  });
  it("aceita sem telefone (vazio)", () => {
    expect(() => clientRegisterSchema.parse({ ...valid, phone: "" })).not.toThrow();
  });
  it("rejeita email invalido", () => {
    expect(() => clientRegisterSchema.parse({ ...valid, email: "nao-email" })).toThrow();
  });
  it("rejeita nome curto", () => {
    expect(() => clientRegisterSchema.parse({ ...valid, name: "J" })).toThrow();
  });
  it("rejeita senha fraca", () => {
    expect(() => clientRegisterSchema.parse({ ...valid, password: "12345678" })).toThrow();
  });
});

describe("clientLoginSchema", () => {
  it("aceita payload valido", () => {
    expect(() => clientLoginSchema.parse({ email: "a@b.com", password: "x" })).not.toThrow();
  });
  it("rejeita email invalido", () => {
    expect(() => clientLoginSchema.parse({ email: "x", password: "x" })).toThrow();
  });
  it("rejeita senha ausente", () => {
    expect(() => clientLoginSchema.parse({ email: "a@b.com", password: "" })).toThrow();
  });
});

describe("createAppointmentSchema", () => {
  const valid = {
    client_name: "Joao",
    client_phone: "(11) 99999-9999",
    service_id: "550e8400-e29b-41d4-a716-446655440000",
    barber_id: "550e8400-e29b-41d4-a716-446655440001",
    start_time: "2099-09-15T10:00:00.000Z"
  };
  it("aceita payload valido", () => {
    expect(() => createAppointmentSchema.parse(valid)).not.toThrow();
  });
  it("rejeita uuid invalido", () => {
    expect(() => createAppointmentSchema.parse({ ...valid, service_id: "nao-uuid" })).toThrow();
  });
  it("rejeita start_time invalido", () => {
    expect(() => createAppointmentSchema.parse({ ...valid, start_time: "nao-e-data" })).toThrow();
  });
  it("rejeita telefone com letras", () => {
    expect(() => createAppointmentSchema.parse({ ...valid, client_phone: "abc" })).toThrow();
  });
  it("rejeita nome curto", () => {
    expect(() => createAppointmentSchema.parse({ ...valid, client_name: "J" })).toThrow();
  });
  it("aplica default payment_method=IN_PERSON quando ausente", () => {
    expect(createAppointmentSchema.parse(valid).payment_method).toBe("IN_PERSON");
  });
  it("aceita payment_method=ONLINE explicito", () => {
    expect(createAppointmentSchema.parse({ ...valid, payment_method: "ONLINE" }).payment_method).toBe("ONLINE");
  });
  it("rejeita valor invalido de payment_method", () => {
    expect(() => createAppointmentSchema.parse({ ...valid, payment_method: "PIX" })).toThrow();
  });
});

describe("adminAppointmentsQuerySchema", () => {
  it("aceita vazio", () => {
    expect(() => adminAppointmentsQuerySchema.parse({})).not.toThrow();
  });
  it("aceita range=upcoming", () => {
    expect(() => adminAppointmentsQuerySchema.parse({ range: "upcoming" })).not.toThrow();
  });
  it("aceita status invalid rejeitado", () => {
    expect(() => adminAppointmentsQuerySchema.parse({ status: "x" })).toThrow();
  });
  it("aceita data YYYY-MM-DD", () => {
    expect(() => adminAppointmentsQuerySchema.parse({ date: "2099-09-15" })).not.toThrow();
  });
  it("rejeita data em outro formato", () => {
    expect(() => adminAppointmentsQuerySchema.parse({ date: "15/09/2099" })).toThrow();
  });
});

describe("updateStatusSchema", () => {
  it("aceita status validos", () => {
    for (const s of ["pending", "confirmed", "completed", "cancelled"]) {
      expect(() => updateStatusSchema.parse({ status: s })).not.toThrow();
    }
  });
  it("rejeita status invalido", () => {
    expect(() => updateStatusSchema.parse({ status: "x" })).toThrow();
  });
});

describe("refreshTokenSchema", () => {
  it("aceita token nao vazio", () => {
    expect(() => refreshTokenSchema.parse({ refresh_token: "abc" })).not.toThrow();
  });
  it("rejeita token vazio", () => {
    expect(() => refreshTokenSchema.parse({ refresh_token: "" })).toThrow();
  });
});

describe("availabilityQuerySchema", () => {
  it("aceita query valido", () => {
    expect(() => availabilityQuerySchema.parse({
      barber_id: "550e8400-e29b-41d4-a716-446655440000",
      service_id: "550e8400-e29b-41d4-a716-446655440001",
      date: "2099-09-15"
    })).not.toThrow();
  });
  it("rejeita data invalida", () => {
    expect(() => availabilityQuerySchema.parse({
      barber_id: "550e8400-e29b-41d4-a716-446655440000",
      service_id: "550e8400-e29b-41d4-a716-446655440001",
      date: "15/09/2099"
    })).toThrow();
  });
});
