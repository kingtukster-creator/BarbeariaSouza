// =============================================================
// PRELOAD de variaveis de ambiente (dotenv)
//
// Este modulo serve como ponto UNICO de carregamento do dotenv e deve
// ser o PRIMEIRO import em qualquer ponto de entrada do servidor
// (server.ts, scripts de seed/migrate, etc.). Garante que process.env.* 
// esteja populado ANTES de qualquerservico (incluindo paymentService,
// que precisa de MERCADOPAGO_ACCESS_TOKEN) ser avaliado.
//
// Em ES modules / CommonJS, a ordem de avaliacao dos imports segue a
// ordem declarada no arquivo. Importar este modulo no topo de server.ts
// antes de `import apiRouter from "./routes"` (que indiretamente importa
// paymentService) garante que o dotenv rode primeiro.
//
// Nota: env.ts tambem chama dotenv.config() por seguranca (defense in
// depth), mas este modulo e o responsavel "oficial" por isso. O dotenv
// e idempotente — chamar duas vezes nao causa problemas.
// =============================================================
import dotenv from "dotenv";
import path from "path";

const result = dotenv.config({ path: path.resolve(process.cwd(), ".env") });

if (result.error) {
  console.warn("[dotenv] Nao foi possivel carregar .env:", result.error.message);
  console.warn(`[dotenv] Path tentado: ${path.resolve(process.cwd(), ".env")}`);
} else {
  const count = Object.keys(result.parsed || {}).length;
  console.log(`[dotenv] Carregado com sucesso | ${count} variavel(is) lida(s) de ${path.resolve(process.cwd(), ".env")}`);
}

export default result;
