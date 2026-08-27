// =============================================================
// Testes: utils/time.ts
// Horarios por dia da semana:
//   - Seg-Sex (1..5): 17h-23h
//   - Sab (6) e Dom (0): 09h-22h
// =============================================================
import { describe, it, expect } from "vitest";
import {
  isWithinBusinessHours,
  overlaps,
  dayRangeInUTC,
  minutesToHHMM,
  hhmmToMinutes,
  generateBusinessSlots,
  businessRangeForDay,
  businessHoursLabel,
  todayISO,
  compareDateISO
} from "../src/utils/time";

describe("businessRangeForDay", () => {
  it("domingo (0) -> 09h-22h", () => {
    expect(businessRangeForDay(0)).toEqual({ startMin: 9 * 60, endMin: 22 * 60 });
  });
  it("sabado (6) -> 09h-22h", () => {
    expect(businessRangeForDay(6)).toEqual({ startMin: 9 * 60, endMin: 22 * 60 });
  });
  it("segunda (1) -> 17h-23h", () => {
    expect(businessRangeForDay(1)).toEqual({ startMin: 17 * 60, endMin: 23 * 60 });
  });
  it("sexta (5) -> 17h-23h", () => {
    expect(businessRangeForDay(5)).toEqual({ startMin: 17 * 60, endMin: 23 * 60 });
  });
});

describe("isWithinBusinessHours", () => {
  it("aceita dentro do expediente de segunda (17h-23h)", () => {
    const start = new Date("2099-09-15T17:00:00.000Z"); // terca
    const end = new Date("2099-09-15T17:30:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(true);
  });
  it("rejeita antes das 17h em dia de semana", () => {
    const start = new Date("2099-09-15T14:00:00.000Z"); // terca
    const end = new Date("2099-09-15T14:30:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(false);
  });
  it("rejeita apos 23h em dia de semana", () => {
    const start = new Date("2099-09-15T22:30:00.000Z"); // terca
    const end = new Date("2099-09-15T23:30:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(false);
  });
  it("aceita sabado das 09h as 09h30", () => {
    // 2099-09-19 e sabado (getUTCDay=6)
    const start = new Date("2099-09-19T09:00:00.000Z");
    const end = new Date("2099-09-19T09:30:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(true);
  });
  it("aceita domingo das 21h30 as 22h00 (limite exato)", () => {
    // 2099-09-20 e domingo
    const start = new Date("2099-09-20T21:30:00.000Z");
    const end = new Date("2099-09-20T22:00:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(true);
  });
  it("rejeita domingo antes das 09h", () => {
    const start = new Date("2099-09-20T08:30:00.000Z");
    const end = new Date("2099-09-20T09:00:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(false);
  });
  it("rejeita sabado apos 22h", () => {
    const start = new Date("2099-09-19T21:30:00.000Z");
    const end = new Date("2099-09-19T22:30:00.000Z");
    expect(isWithinBusinessHours(start, end)).toBe(false);
  });
});

describe("overlaps", () => {
  it("nao sobrepoe quando sao adjacentes [10:00-10:30] e [10:30-11:00]", () => {
    const aS = new Date("2099-09-15T10:00:00.000Z");
    const aE = new Date("2099-09-15T10:30:00.000Z");
    const bS = new Date("2099-09-15T10:30:00.000Z");
    const bE = new Date("2099-09-15T11:00:00.000Z");
    expect(overlaps(aS, aE, bS, bE)).toBe(false);
  });
  it("sobrepoe totalmente", () => {
    const aS = new Date("2099-09-15T10:00:00.000Z");
    const aE = new Date("2099-09-15T11:00:00.000Z");
    const bS = new Date("2099-09-15T10:15:00.000Z");
    const bE = new Date("2099-09-15T10:45:00.000Z");
    expect(overlaps(aS, aE, bS, bE)).toBe(true);
  });
});

describe("dayRangeInUTC", () => {
  it("gera inicio as 00:00:00.000Z e fim as 23:59:59.999Z", () => {
    const { start, end } = dayRangeInUTC("2099-09-15");
    expect(start.toISOString()).toBe("2099-09-15T00:00:00.000Z");
    expect(end.toISOString()).toBe("2099-09-15T23:59:59.999Z");
  });
});

describe("minutesToHHMM / hhmmToMinutes", () => {
  it("converte minutos para HH:MM", () => {
    expect(minutesToHHMM(0)).toBe("00:00");
    expect(minutesToHHMM(60)).toBe("01:00");
    expect(minutesToHHMM(90)).toBe("01:30");
    expect(minutesToHHMM(23 * 60)).toBe("23:00");
  });
  it("round-trip ok", () => {
    expect(minutesToHHMM(hhmmToMinutes("17:45"))).toBe("17:45");
  });
});

describe("generateBusinessSlots", () => {
  it("gera de 15 em 15 min das 17h as 23h em dia de semana (terca=2)", () => {
    const slots = generateBusinessSlots(2, 15);
    // (23-17)*4 = 24 slots
    expect(slots.length).toBe(24);
    expect(slots[0]).toBe(17 * 60);   // 17:00
    expect(slots[slots.length - 1]).toBe(22 * 60 + 45); // 22:45
  });
  it("gera de 15 em 15 min das 09h as 22h no sabado (6)", () => {
    const slots = generateBusinessSlots(6, 15);
    // (22-9)*4 = 52 slots
    expect(slots.length).toBe(52);
    expect(slots[0]).toBe(9 * 60);   // 09:00
    expect(slots[slots.length - 1]).toBe(21 * 60 + 45); // 21:45
  });
  it("gera de 15 em 15 min das 09h as 22h no domingo (0)", () => {
    const slots = generateBusinessSlots(0, 15);
    expect(slots.length).toBe(52);
    expect(slots[0]).toBe(9 * 60);
  });
});

describe("businessHoursLabel", () => {
  it("domingo/sabado -> fim de semana", () => {
    expect(businessHoursLabel(0)).toContain("09h");
    expect(businessHoursLabel(6)).toContain("22h");
  });
  it("dia de semana -> seg-sex", () => {
    for (const d of [1, 2, 3, 4, 5]) {
      expect(businessHoursLabel(d)).toContain("17h");
      expect(businessHoursLabel(d)).toContain("23h");
    }
  });
});

describe("todayISO", () => {
  it("retorna string no formato YYYY-MM-DD", () => {
    const t = todayISO();
    expect(/^\d{4}-\d{2}-\d{2}$/.test(t)).toBe(true);
  });
});

describe("compareDateISO", () => {
  it("ordena lexicograficamente", () => {
    expect(compareDateISO("2026-01-01", "2026-01-02")).toBe(-1);
    expect(compareDateISO("2026-01-02", "2026-01-01")).toBe(1);
    expect(compareDateISO("2026-01-01", "2026-01-01")).toBe(0);
  });
});
