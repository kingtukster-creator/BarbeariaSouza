// Script de diagnostico rapido: roda node debug-api.js e mostra o status das rotas.
const http = require("http");

const BASE = "http://localhost:3000";
let TOKEN = null;

function req(path, { method = "GET", body, token } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const opts = { method, hostname: url.hostname, port: url.port, path: url.pathname + url.search, headers: {} };
    if (token) opts.headers["Authorization"] = `Bearer ${token}`;
    if (body) {
      opts.headers["Content-Type"] = "application/json";
      opts.headers["Content-Length"] = Buffer.byteLength(body);
    }
    const r = http.request(opts, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, body: data.slice(0, 500) }));
    });
    r.on("error", reject);
    if (body) r.write(body);
    r.end();
  });
}

(async () => {
  console.log("\n=== 1) GET /health ===");
  try { const r = await req("/health"); console.log("status:", r.status, "| body:", r.body); }
  catch (e) { console.log("ERRO de conexao:", e.message); }

  console.log("\n=== 2) GET /api/v1/services ===");
  try { const r = await req("/api/v1/services"); console.log("status:", r.status, "| body:", r.body); }
  catch (e) { console.log("ERRO de conexao:", e.message); }

  console.log("\n=== 3) GET /api/v1/barbers ===");
  try { const r = await req("/api/v1/barbers"); console.log("status:", r.status, "| body:", r.body); }
  catch (e) { console.log("ERRO de conexao:", e.message); }

  console.log("\n=== 4) POST /api/v1/auth/login ===");
  try {
    const r = await req("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ username: "admin", password: "admin123" }) });
    console.log("status:", r.status, "| body:", r.body);
    try {
      const parsed = JSON.parse(r.body);
      if (parsed?.data?.token) TOKEN = parsed.data.token;
    } catch {}
  } catch (e) { console.log("ERRO de conexao:", e.message); }

  console.log("\n=== 5) GET /api/v1/admin/appointments (com token) ===");
  try {
    const r = await req("/api/v1/admin/appointments", { token: TOKEN });
    console.log("status:", r.status, "| body:", r.body);
  } catch (e) { console.log("ERRO de conexao:", e.message); }

  console.log("\n=== 6) GET /api/v1/admin/barbers (com token) ===");
  try {
    const r = await req("/api/v1/admin/barbers", { token: TOKEN });
    console.log("status:", r.status, "| body:", r.body);
  } catch (e) { console.log("ERRO de conexao:", e.message); }

  console.log("\nDiagnostico concluido.");
})();
