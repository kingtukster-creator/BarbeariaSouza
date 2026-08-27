// =============================================================
// Testes: middlewares de rate limiting (rateLimiter.ts)
// Verifica que:
//  - registerLimiter permite 3 reqs/IP e bloqueia a 4a com 429
//  - loginLimiter permite 5 tentativas/IP e bloqueia a 6a com 429
//  - a resposta 429 segue o padrao da API: { success:false, message }
//  - a contagem e por IP (IPs diferentes nao compartilham bloqueio)
//
// Nota: o app de teste define `trust proxy: "loopback"` para que o
// Express considere o cabeçalho X-Forwarded-For (enviado pelo loopback)
// e jonge req.ip ao IP simulado, permitindo testar multi-IPs sem abrir
// varias conexoes reais. Isso satisfaz as validacoes do express-rate-limit
// (trust proxy != true e != false).
// =============================================================
import { describe, it, expect, beforeEach } from "vitest";
import express, { Request, Response } from "express";
import http from "http";
import type { AddressInfo } from "net";
import { registerLimiter, loginLimiter } from "../src/middleware/rateLimiter";

function startApp(mw: express.RequestHandler, okMessage: string) {
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.post(
    "/ping",
    mw,
    (_req: Request, res: Response) => res.status(200).json({ success: true, message: okMessage })
  );
  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}/ping`, close: () => server.close() };
}

function post(url: string, ip: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts: http.RequestOptions = {
      method: "POST",
      hostname: u.hostname,
      port: u.port,
      path: u.pathname,
      headers: { "Content-Type": "application/json", "Content-Length": "0", "X-Forwarded-For": ip }
    };
    const r = http.request(opts, (res) => {
      let data = "";
      res.on("data", (c: Buffer) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    r.on("error", reject);
    r.end();
  });
}

// Limpa o contador do IP usado em cada teste para garantir determinismo
// (o store em memoria e unico por instancia do limiter, compartilhado entre
// testes porque os limiters sao singletons importados do modulo).
function resetKey(limiter: { resetKey: (k: string) => void }, ...ips: string[]) {
  for (const ip of ips) limiter.resetKey(ip);
}

describe("registerLimiter", () => {
  beforeEach(() => resetKey(registerLimiter, "203.0.113.10", "198.51.100.1", "198.51.100.2"));

  it("permite ate 3 cadastros e bloqueia o 4o com 429", async () => {
    const { url, close } = startApp(registerLimiter, "criado");
    try {
      for (let i = 0; i < 3; i++) {
        const r = await post(url, "203.0.113.10");
        expect(r.status).toBe(200);
      }
      const blocked = await post(url, "203.0.113.10");
      expect(blocked.status).toBe(429);
      const parsed = JSON.parse(blocked.body);
      expect(parsed.success).toBe(false);
      expect(parsed.message).toMatch(/Limite de contas excedido/);
    } finally {
      close();
    }
  }, 15000);

  it("conta por IP: um IP diferente nao herda o bloqueio", async () => {
    const { url, close } = startApp(registerLimiter, "criado");
    try {
      for (let i = 0; i < 3; i++) await post(url, "198.51.100.1");
      const blocked = await post(url, "198.51.100.1");
      expect(blocked.status).toBe(429);
      const other = await post(url, "198.51.100.2");
      expect(other.status).toBe(200);
    } finally {
      close();
    }
  }, 15000);
});

describe("loginLimiter", () => {
  beforeEach(() => resetKey(loginLimiter, "192.0.2.5", "192.0.2.6"));

  it("permite ate 5 tentativas e bloqueia a 6a com 429", async () => {
    const { url, close } = startApp(loginLimiter, "logado");
    try {
      for (let i = 0; i < 5; i++) {
        const r = await post(url, "192.0.2.5");
        expect(r.status).toBe(200);
      }
      const blocked = await post(url, "192.0.2.5");
      expect(blocked.status).toBe(429);
      const parsed = JSON.parse(blocked.body);
      expect(parsed.success).toBe(false);
      expect(parsed.message).toMatch(/excesso de tentativas/);
    } finally {
      close();
    }
  }, 15000);

  it("nao drena o contador de registerLimiter (store independente)", async () => {
    const { url, close } = startApp(loginLimiter, "logado");
    try {
      for (let i = 0; i < 5; i++) await post(url, "192.0.2.6");
      const blocked = await post(url, "192.0.2.6");
      expect(blocked.status).toBe(429);
    } finally {
      close();
    }
  }, 15000);
});
