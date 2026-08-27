// =============================================================
// Service: Pagamentos (Mercado Pago - Pix)
// Gera uma cobranca Pix via SDK oficial mercadopago e retorna o
// qr_code (string "Copia e Cola") + qr_code_base64 (imagem).
//
// Em desenvolvimento (sem MERCADOPAGO_ACCESS_TOKEN), retorna um
// mock deterministico para nao depender de credenciais reais.
// =============================================================
import { MercadoPagoConfig, Payment } from "mercadopago";
import path from "path";
import { AppError } from "../utils/AppError";

export interface PixInput {
  transaction_amount: number;   // valor em BRL (ex.: 60.00)
  description: string;           // ex.: "Corte - Diego"
  external_reference: string;    // id do agendamento (UUID) p/ conciliacao
  payer_first_name?: string;     // nome do cliente
  payer_last_name?: string;
  payer_email?: string;          // email do cliente (se houver)
}

export interface PixResult {
  payment_id: number;            // id da cobranca no Mercado Pago
  qr_code: string;               // string "Copia e Cola"
  qr_code_base64: string;        // imagem base64 (data:image/png;base64,...)
  status: string;                // status inicial (ex.: "pending")
  expires_at?: string;           // data de expiracao ( quando informada )
}

// CORRECAO DE AUTENTICACAO (MPAuthenticationError: 401):
// 1) Token e trim()'d (whitespace a mais no .env quebra o header Authorization).
// 2) O client do SDK e instanciado FRESH a cada chamada (nao cached em singleton).
//    Isso absorve mudancas no .env em dev (sem precisar reiniciar o servidor para
//    re-lancar a variavel) e descarta qualquer estado interno obsoleto do SDK.
// 3) Log do tamanho/prefixo do token (jamais o token completo) para debug.
// 4) Erro 401 do MP identificado no catch -> mensagem amigavel ao desenvolvedor.
// 5) DEFENSE-IN-DEPTH: le direto de process.env (nao do objeto `env`), para ser
//    robusto a qualquer ordem de importacao de modulos. Como env.ts agora expoe
//    MERCADOPAGO_ACCESS_TOKEN como getter, ambos os caminhos sao equivalentes —
//    mas ler direto do process.env elimina qualquer dependencia de ordem de
//    avaliacao de modulos e protege contra cenários onde `env` ainda nao foi
//    avaliado quando paymentService e importado.

function getAccessToken(): string {
  // Le direto de process.env (nao do `env` cacheado) para evitar qualquer
  // problema de ordem de carregamento do dotenv.
  const raw = (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
  if (raw) {
    const prefix = raw.slice(0, 4); // "APP_" ou "TEST"
    const isApp = raw.startsWith("APP_USR-");
    const isTest = raw.startsWith("TEST-");
    const kind = isApp ? "PRODUCAO" : isTest ? "SANDBOX" : "DESCONHECIDO";
    console.log(
      `[paymentService] MP access token presente | tamanho=${raw.length} prefix="${prefix}" (${kind})`
    );
  }
  return raw;
}

// Retorna client do Payment do SDK se houver token, ou null (modo mock).
function getClient(): Payment | null {
  const token = getAccessToken();
  if (!token) return null; // modo mock
  try {
    const cfg = new MercadoPagoConfig({
      accessToken: token,
      options: { timeout: 15000 }
    });
    return new Payment(cfg);
  } catch (err) {
    console.error("[paymentService] falha ao instanciar MercadoPagoConfig:", err);
    throw new AppError("Falha de configuracao do SDK do Mercado Pago.", 500);
  }
}

// Consulta o status real de uma cobranca no MP (para uso no futuro webhook e na
// rota de confirmacao). Em dev sem token, retorna "approved" (mock).
// (Atualmente nao utilizado pelo fluxo atual — confirmacao e manual — mas fica
//  disponivel para quando integrar webhook.)
export async function getPixPaymentStatus(payment_id: number | string): Promise<string> {
  const client = getClient();
  if (!client) {
    console.warn("[paymentService] getPixPaymentStatus sem token -> mock 'approved'");
    return "approved";
  }
  const numId = typeof payment_id === "string" ? Number(payment_id) : payment_id;
  if (!numId || numId < 0) return "approved"; // mocks (payment_id = -1)
  try {
    const response = await client.get({ id: numId });
    return response.status || "unknown";
  } catch (err) {
    console.error("[paymentService] erro ao buscar status do pagamento:", err);
    throw new AppError("Falha ao consultar status do pagamento no Mercado Pago.", 502);
  }
}

// =============================================================
// Verificacao isolada das credenciais do Mercado Pago.
//
// Faz uma chamada "leve" ao MP (Payment.get com id ficticio 1) apenas para
// observar o tipo de resposta:
//   - 401/403 UNAUTHORIZED + "authorization value not present" -> token invalido/ausente
//   - 401/403 + "At least one policy returned UNAUTHORIZED"    -> token valido MAS aplicacao sem escopo
//   - 404 (not found)                                          -> token valido e aplicacao com escopo OK
//                                                                (o id 1 simplesmente nao existe)
//   - 400/422                                                  -> token valido, erro de validacao
//
// Usado pelo endpoint GET /api/v1/payments/verify para diagnostico rapido
// sem precisar criar cobranca real. Retorna um diagnostico estruturado.
// =============================================================
export interface VerifyResult {
  token_present: boolean;
  token_prefix: string;       // ex.: "APP_"
  token_kind: string;         // "PRODUCAO" | "SANDBOX" | "DESCONHECIDO" | "AUSENTE"
  token_length: number;
  http_status: number | null; // status retornado pelo MP na chamada de teste
  mp_message: string | null;
  diagnosis: "OK" | "INVALID_TOKEN" | "POLICY_UNAUTHORIZED" | "PENDING_PRODUCTION_ACTIVATION" | "NO_TOKEN" | "UNKNOWN_ERROR";
  recommendation: string;
}

export async function verifyCredentials(): Promise<VerifyResult> {
  const token = getAccessToken();
  const base: VerifyResult = {
    token_present: !!token,
    token_prefix: token ? token.slice(0, 4) : "",
    token_kind: token
      ? (token.startsWith("APP_USR-") ? "PRODUCAO"
        : token.startsWith("TEST-") ? "SANDBOX" : "DESCONHECIDO")
      : "AUSENTE",
    token_length: token.length,
    http_status: null,
    mp_message: null,
    diagnosis: "NO_TOKEN",
    recommendation: ""
  };

  if (!token) {
    base.diagnosis = "NO_TOKEN";
    base.recommendation = "MERCADOPAGO_ACCESS_TOKEN esta vazio no .env. Adicione um Access Token valido (producao APP_USR-... ou sandbox TEST-...).";
    return base;
  }

  const client = getClient();
  if (!client) {
    // Nao deve acontecer se token existe, mas protege
    base.diagnosis = "INVALID_TOKEN";
    base.recommendation = "Falha ao instanciar client do SDK com o token. Verifique formato do token.";
    return base;
  }

  // Tenta buscar um payment com id ficticio 1 (apenas para testar autenticacao).
  // Esperamos 404 (token OK, id nao existe) ou 401/403 (token/escopo invalido).
  try {
    await client.get({ id: 1 });
    // Se chegou aqui sem erro, o id 1 existe (muito improvavel) — token valido.
    base.http_status = 200;
    base.mp_message = "GET inesperadamente OK (token valido; id existe)";
    base.diagnosis = "OK";
    base.recommendation = "Token valido e aplicacao tem escopo de leitura de payments.";
    return base;
  } catch (err) {
    const anyErr = err as {
      status?: number; statusCode?: number; message?: string; name?: string;
      response?: { status?: number; statusText?: string; data?: { message?: string } };
    };
    const status = anyErr?.status ?? anyErr?.statusCode ?? anyErr?.response?.status;
    const msg = String(anyErr?.message ?? anyErr?.response?.data?.message ?? anyErr?.name ?? "");
    base.http_status = typeof status === "number" ? status : null;
    base.mp_message = msg;

    if (status === 404) {
      // 404 = token valido, aplicacao autorizada, apenas o id 1 nao existe.
      base.diagnosis = "OK";
      base.recommendation = "Token valido e aplicacao tem escopo para consultar payments. Autenticacao OK; o problema (se houver) nao sera mais credenciais.";
      return base;
    }

    if (status === 400 || status === 422) {
      // Token valido, erro de validacao de parametro (esperado para id=1 invalido).
      base.diagnosis = "OK";
      base.recommendation = "Token valido (MP aceitou a autenticacao e devolveu erro de validacao do parametro; autenticacao OK).";
      return base;
    }

    if (/policy.*unauthorized|unauthorized.*policy/i.test(msg)) {
      // 403 MPForbiddenError + "At least one policy returned UNAUTHORIZED":
      // token valido mas politica bloqueou. Distinto de 401 (token invalido).
      const causesRaw = (anyErr as { causes?: unknown[] }).causes;
      const causesEmpty = !causesRaw || !Array.isArray(causesRaw) || causesRaw.length === 0;
      if (causesEmpty && status === 403) {
        // Cenario especifico: aplicacao PENDENTE DE ATIVACAO PRODUTIVA.
        // O MP exige receber um pagamento real primeiro e aguarda ate 24h.
        base.diagnosis = "PENDING_PRODUCTION_ACTIVATION";
        base.recommendation =
          "Access Token valido e autenticado (403 + causes vazias). A aplicacao no MP esta PENDENTE DE ATIVACAO PRODUTIVA " +
          "(o MP exige receber um 'pagamento real' primeiro e aguarda ate 24h para liberar a API em producao). " +
          "Acao: 1) No painel do MP (merchant/empresa), gere manualmente uma cobranca Pix ou link de pagamento e pague com outro banco. " +
          "2) Aguarde ate 24h para a ativacao automatica. 3) Apos a ativacao, esta API funcionara sem mudancas de codigo.";
        return base;
      }
      base.diagnosis = "POLICY_UNAUTHORIZED";
      base.recommendation =
        `Token valido, mas a aplicacao no painel do MP NAO tem escopo/permissao (causes: ${JSON.stringify(causesRaw)}). ` +
        "Acesse https://www.mercadopago.com.br/developers/panel/app, selecione sua aplicacao, " +
        "verifique em 'Permissoes' se 'Payments' esta habilitado e que a aplicacao esta em status 'Em producao'.";
      return base;
    }

    if (status === 401 || status === 403 || /unauthoriz|forbidden|invalid token|authorization value not present/i.test(msg)) {
      base.diagnosis = "INVALID_TOKEN";
      base.recommendation =
        "Token recusado pelo MP. Verifique se MERCADOPAGO_ACCESS_TOKEN no .env contem o Access Token (nao a Public Key). " +
        "Access Tokens de producao tem formato 'APP_USR-{client_id}-{data}-{secret32hex}-{ts}' (~74 chars). " +
        "Reinicie o servidor apos editar o .env.";
      return base;
    }

    base.diagnosis = "UNKNOWN_ERROR";
    base.recommendation = `Erro inesperado do MP (status ${status ?? "?"}): ${msg}`;
    return base;
  }
}

// Gera QR Code Pix (mock) para desenvolvimento sem credenciais.
// Retorna string copia-e-cola fake + imagem base64 de um QR placeholder.
function mockPix(input: PixInput): PixResult {
  const fakeCode = `00020126360014BR.GOV.BCB.PIX0114mock@barbearia5204000053039865802BR5913BARBEARIA SOUZA6009SAO PAULO62${String(input.external_reference).slice(0, 8).toUpperCase()}6304ABCD`;
  // QR Code base64 minimo (placeholder 1x1 transparente) para o front renderizar
  const fakeBase64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  return {
    payment_id: -1,
    qr_code: fakeCode,
    qr_code_base64: fakeBase64,
    status: "pending",
    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString()
  };
}

// Gera cobranca Pix via API do Mercado Pago.
// Doc: https://www.mercadopago.com/developers/pt/docs/checkout-api/integration-configuration/integrate-payments
export async function createPixPayment(input: PixInput): Promise<PixResult> {
  // Validacoes minimas
  if (!input.transaction_amount || input.transaction_amount <= 0) {
    throw new AppError("Valor do pagamento invalido", 400);
  }
  if (!input.external_reference) {
    throw new AppError("Referencia externa (id do agendamento) obrigatoria", 400);
  }

  // --- Modo dev sem token: mock ---
  const client = getClient();
  if (!client) {
    console.warn("[paymentService] MERCADOPAGO_ACCESS_TOKEN ausente -> retornando Pix MOCK");
    return mockPix(input);
  }

  // --- Producao: chama a API real ---
  try {
    // Constroi o objeto payer SEM campos undefined/null (MP rejeita payer nil).
    // Para Pix, o MP exige pelo menos um email valido.
    const payerEmail = (input.payer_email && input.payer_email.trim())
      || "cliente@barbeariasouza.com.br"; // default: email da barbearia (placeholder)
    const payer: { email: string; first_name?: string; last_name?: string } = { email: payerEmail };
    if (input.payer_first_name && input.payer_first_name.trim()) {
      payer.first_name = input.payer_first_name.trim();
    }
    if (input.payer_last_name && input.payer_last_name.trim()) {
      payer.last_name = input.payer_last_name.trim();
    }

    const response = await client.create({
      body: {
        transaction_amount: input.transaction_amount,
        description: input.description,
        payment_method_id: "pix",
        external_reference: input.external_reference,
        notification_url: (process.env.MERCADOPAGO_NOTIFICATION_URL || "").trim() || undefined,
        payer: payer
      }
    });

    const txData = response.point_of_interaction?.transaction_data;
    const qr_code = txData?.qr_code;
    const qr_code_base64 = txData?.qr_code_base64;

    if (!qr_code || !qr_code_base64) {
      throw new AppError("Mercado Pago nao retornou o QR Code Pix", 502);
    }

    return {
      payment_id: response.id ?? 0,
      qr_code,
      qr_code_base64,
      status: response.status ?? "pending",
      expires_at: response.date_of_expiration
    };
  } catch (err) {
    // Erros do proprio AppError passam direto
    if (err instanceof AppError) throw err;

    // === Diagnostico COMPLETO do erro do SDK do Mercado Pago ===
    // O SDK do MP tipicamente encapsula erros em objetos com varias formas
    // (depends da versao). Para nao perder nenhum detalhe, extraimos todos
    // os campos provaveis de conter informacao de erro do MP.
    const anyErr = err as {
      status?: number;
      statusCode?: number;
      message?: string;
      name?: string;
      code?: string | number;
      cause?: unknown;
      response?: { status?: number; statusText?: string; data?: unknown; headers?: unknown };
      error?: string | { message?: string; cause?: unknown; status?: number };
      details?: unknown;
      [key: string]: unknown;
    };

    const status = anyErr?.status ?? anyErr?.statusCode ?? anyErr?.response?.status;
    const msg = String(anyErr?.message ?? anyErr?.name ?? "");
    const errCode = anyErr?.code;
    const nestedErr = typeof anyErr?.error === "object" ? anyErr.error : undefined;
    const nestedMsg = typeof anyErr?.error === "string" ? anyErr.error : nestedErr?.message;
    const response = anyErr?.response;

    // Log detalhado (jamais expondo o token) para diagnostico no console:
    console.error("=== [paymentService] ERRO Mercado Pago (detalhado) ===");
    console.error("  status           :", status);
    console.error("  name             :", anyErr?.name);
    console.error("  message          :", msg);
    console.error("  code             :", errCode);
    console.error("  nestedMsg        :", nestedMsg);
    if (anyErr?.cause !== undefined) {
      try { console.error("  cause (JSON)     :", JSON.stringify(anyErr.cause, null, 2)); }
      catch { console.error("  cause (raw)      :", anyErr.cause); }
    }
    if (anyErr?.details !== undefined) {
      try { console.error("  details (JSON)   :", JSON.stringify(anyErr.details, null, 2)); }
      catch { console.error("  details (raw)    :", anyErr.details); }
    }
    if (response) {
      console.error("  response status  :", response.status, response.statusText);
      try { console.error("  response data    :", JSON.stringify(response.data, null, 2)); }
      catch { console.error("  response data    :", response.data); }
      if (response.headers) {
        try { console.error("  response headers :", JSON.stringify(response.headers, null, 2)); }
        catch { console.error("  response headers :", response.headers); }
      }
    }
    // Dump todas as demais propriedades enumeraveis (exceto as ja listadas e a
    // pilha), para capturar campos extras do SDK que possam ter info de erro.
    const alreadyLogged = new Set(["status","statusCode","message","name","code","cause","response","error","details","stack"]);
    const extras: Record<string, unknown> = {};
    for (const k of Object.keys(anyErr)) {
      if (alreadyLogged.has(k)) continue;
      try { extras[k] = JSON.parse(JSON.stringify((anyErr as Record<string, unknown>)[k])); }
      catch { extras[k] = String((anyErr as Record<string, unknown>)[k]); }
    }
    if (Object.keys(extras).length > 0) {
      console.error("  extras (JSON)    :", JSON.stringify(extras, null, 2));
    }
    console.error("=================================================");

    // Identifica tipo de rejeicao para mensagem ao cliente:
    //   - 401 + "authorization value not present" / "invalid token" -> TOKEN INVALIDO/AUSENTE
    //   - 403 MPForbiddenError + "policy returned UNAUTHORIZED"     -> POLITICA/ESCOPO
    //     (distinto de 401: o token FOI autenticado, mas uma CAMADA DE POLITICA bloqueou)
    //   - 403 MPForbiddenError + causes: [] (vazio)                -> PENDENTE ATIVACAO EM PRODUCAO
    //     (aplicacao existe e tem escopo, mas o MP exige receber um "pagamento real" primeiro
    //      e aguarda ate 24h para ativar a integracao — ver mensagem do painel do MP)
    const isPolicyUnauthorized = (status === 403 || status === 401)
      && (/policy.*unauthorized|unauthorized.*policy/i.test(msg)
          || /policy.*unauthorized|unauthorized.*policy/i.test(nestedMsg || ""));
    const isInvalidToken = status === 401
      && /unauthoriz|forbidden|invalid token|authentication|authorization value not present/i.test(msg + " " + (nestedMsg || ""));

    if (isPolicyUnauthorized) {
      // Rejeicao por POLITICA/SCOPO: a aplicacao no painel do MP nao tem permissao
      // para esta operacao (provavelmente Pagamentos Pix nao habilitados). Nao e
      // um problema de token — e um problema de CONFIGURACAO da aplicacao no MP.
      const tokenNow = (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
      // Detecta especificamente o cenario "causes: []" (MPForbiddenError 403 sem
      // causa granular) que indica aplicacao PENDENTE DE ATIVACAO PRODUTIVA — o MP
      // exige receber um "pagamento real" primeiro e aguarda ate 24h para ativar.
      const causesRaw = (anyErr as { causes?: unknown[] }).causes;
      const causesEmpty = !causesRaw || !Array.isArray(causesRaw) || causesRaw.length === 0;
      const isPendingActivation = causesEmpty && status === 403;

      console.error(
        `[paymentService] POLITICA UNAUTHORIZED | token len=${tokenNow.length} (valido) | ` +
        `aplicacao sem escopo de permissao / pendente ativacao. ` +
        `causes=${JSON.stringify(causesRaw)} | pending_activation=${isPendingActivation}`
      );

      if (isPendingActivation) {
        // Aplicacao existe, token valido, mas MP exige "receber um pagamento real"
        // primeiro para ativar a integracao em producao. Mensagem do painel:
        // "Aguarde ate 24 horas para que [o pagamento] seja identificado
        //  automaticamente e sua integracao estara pronta."
        throw new AppError(
          "Mercado Pago: aplicacao PENDENTE DE ATIVACAO PRODUTIVA. " +
          "O Access Token e valido (autenticado com 403 Forbidden + causes vazias), " +
          "mas o MP exige que a integracao RECEBA UM PAGAMENTO REAL primeiro para ser ativada em producao, " +
          "e aguarda ate 24 horas apos o pagamento para liberar a API em producao. " +
          "Acao: 1) No painel do MP (versao merchant / empresa), gere manualmente uma cobranca Pix ou link " +
          "de pagamento e pague com outro banco para que o MP detecte um pagamento real entrando. " +
          "2) Aguarde ate 24h para a ativacao automatica da integracao. " +
          "3) Apos a ativacao, esta API funcionara sem mudancas de codigo.",
          403
        );
      }

      // Caso causes NAO seja vazio: a aplicacao tem um escopo granular faltando
      // (ex.: 'payments:write' desabilitado). O proprio MP retorna em causes os
      // codigos/descricoes do que esta bloqueando.
      throw new AppError(
        "Mercado Pago rejeitou por POLITICA/PERMISSAO (At least one policy returned UNAUTHORIZED). " +
        `Causas restornadas pelo MP: ${JSON.stringify(causesRaw)}. ` +
        "O Access Token esta valido e sendo enviado, mas a aplicacao no painel do Mercado Pago NAO tem permissao para gerar cobrancas Pix. " +
        "Acesse https://www.mercadopago.com.br/developers/panel/app -> selecione sua aplicacao -> " +
        "verifique 'Permissoes'/'Escopos' e o status 'Em producao'.",
        403
      );
    }

    if (isInvalidToken) {
      const tokenNow = (process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
      const cwd = process.cwd();
      console.error(
        `[paymentService] TOKEN INVALIDO/REJEITADO | token len=${tokenNow.length} prefix="${tokenNow.slice(0, 4)}" cwd=${cwd}`
      );
      console.error(`[paymentService] .env esperado em: ${path.resolve(cwd, ".env")}`);
      throw new AppError(
        "Mercado Pago rejeitou as credenciais (401). Verifique MERCADOPAGO_ACCESS_TOKEN no .env (token valido de producao APP_USR-... ou sandbox TEST-...). Reinicie o servidor apos alterar o .env.",
        401
      );
    }

    // Outros erros (4xx/5xx) nao tratados acima — preserva o status real:
    throw new AppError(
      `Falha ao gerar cobranca Pix (${status || "?"}). ${msg}. Tente novamente.`,
      (typeof status === "number" && status >= 400 && status < 600) ? status : 502
    );
  }
}
