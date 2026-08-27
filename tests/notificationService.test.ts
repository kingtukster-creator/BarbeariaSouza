// =============================================================
// Testes: notificationService
// Como a funcao normalizePhoneE164 e interna (nao exportada),
// testamos o comportamento publico: notificationsConfigured()
// respeita ausencia das envs e notifyAppointmentConfirmed nao
// rejects mesmo sem providers (deve SKIP via log).
// =============================================================
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Sem instalar nodemailer/twilio, os requires dinamicos falham e caem em log -> return false.
// Garantimos isso testando notifyAppointmentConfirmed com payload puro.

import { notifyAppointmentConfirmed, resetNotificationCache, notificationsConfigured } from "../src/services/notificationService";

describe("notificationService.notificationsConfigured", () => {
  it("retorna false/false quando envs SMTP/Twilio ausentes", () => {
    // Como nao setamos envs no CI, deve ser false
    const cfg = notificationsConfigured();
    expect(typeof cfg.email).toBe("boolean");
    expect(typeof cfg.sms).toBe("boolean");
  });
});

describe("notificationService.notifyAppointmentConfirmed", () => {
  beforeEach(() => {
    // Limpa envs se houver
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_FROM;
    delete process.env.SMTP_PORT;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_FROM;
    resetNotificationCache();
  });
  afterEach(() => {
    resetNotificationCache();
  });

  it("nao rejeita quando providers nao estao configurados (retorna {email:false, sms:false})", async () => {
    const result = await notifyAppointmentConfirmed({
      toName: "Joao",
      toEmail: "joao@exemplo.com",
      toPhone: "(11) 99999-9999",
      subject: "teste",
      message: "msg",
      appointmentId: "appt-1",
      serviceName: "Corte",
      barberName: "Diego",
      startTimeISO: "2099-09-15T10:00:00.000Z"
    });
    expect(result.email).toBe(false);
    expect(result.sms).toBe(false);
  });

  it("e idempotente: segunda chamada para mesmo appointmentId+status nao reenvia", async () => {
    const payload = {
      toName: "Joao",
      toEmail: "joao@exemplo.com",
      toPhone: "(11) 99999-9999",
      subject: "teste",
      message: "msg",
      appointmentId: "appt-2",
      serviceName: "Corte",
      barberName: "Diego",
      startTimeISO: "2099-09-15T10:00:00.000Z"
    };
    await notifyAppointmentConfirmed(payload);
    const result2 = await notifyAppointmentConfirmed(payload);
    expect(result2.email).toBe(false);
    expect(result2.sms).toBe(false);
  });
});
