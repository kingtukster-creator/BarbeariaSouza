// =============================================================
// Service: Real-time events (Server-Sent Events emitter)
//
// Implementa um barramento em memoria pub/sub para eventos de mudanca
// no dominio "appointments". Quando um agendamento e criado / promovido
// (draft -> pending apos pagamento Pix) / atualizado pelo admin, este
// modulo e chamado para "broadcastar" o evento para todos os paineis
// admin conectados via SSE (GET /api/v1/admin/stream) e aos clientes
// conectados via SSE (GET /api/v1/client/stream).
//
// Arquitetura:
//   - subscribe(listener, options?)  -> adiciona listener filtrado opcional
//   - broadcast(event)               -> notifica todos os listeners conectados
//   - Cada conexao SSE em /admin/stream ou /client/stream cria um listener
//     dedicado com filtro proprio (admin: tudo; cliente: so seus eventos).
//
// SEGURANCA: clientes SO recebem eventos cujo summary.client_id bate
// com o subject_id do seu JWT. Admins recebem todos. Isto e DEFENSE-IN-DEPTH
// — o cliente nao pode descobrir existencia/estado de agendamentos de outros
// clientes via SSE.
//
// Escolha por SSE (Server-Sent Events) em vez de WebSocket:
//   1. Unidirecional (server -> client apenas) — perfeito para o painel admin
//      e area do cliente, que so precisam RECEBER atualizacoes.
//   2. Nativo do Express (sem libs extras): so usar res.setHeader + res.write.
//   3. Reconexao automatica pelo navegador (EventSource reconecta sozinho).
//   4. HTTP normal — passa por proxies/firewalls sem precisar de upgrade WS.
//   5. 1 conexao por painel/area aberta mantem leve o uso de recursos.
//
// Limitacao (aceitavel para este projeto): em memoria — se o servidor
// reiniciar, as conexoes SSE caem e o EventSource reconecta sozinho, puxando
// o estado atualizado via GET /admin/appointments ou /client/appointments no
// re-establish. Para deploy multi-instancia (PM2 cluster / k8s), seria
// necessario trocar por Redis Pub/Sub (ou similar) para propagar entre as
// instancias. Documentado em README. Para single-instance (cenario atual do
// projeto) e suficiente.
// =============================================================
import type { Response } from "express";

// Opcoes de subscription: filtro por cliente (seguranca multi-tenant).
export interface SubscribeOptions {
  // Se definido, so recebe eventos cujo summary.client_id == clientIdFilter.
  // Usado pelo /client/stream para isolar eventos entre clientes.
  clientIdFilter?: string;
  // Kind do listener (para log diagnostico).
  kind?: "admin" | "client";
}

// Tipo do evento de mudanca de appointment disseminado aos paineis admin e
// aos clientes conectados (apenas seus proprios eventos).
export interface AppointmentEvent {
  type: "appointment:created"
      | "appointment:updated"
      | "appointment:payment"
      | "appointment:status";
  appointmentId: string;
  // Snapshot parcial (campos que mudaram + contexto). O painel/area do
  // cliente NAO confia cegamente neste snapshot para a tabela completa —
  // quando recebe o evento, chama GET /admin/appointments ou
  // /client/appointments e re-renderiza.
  summary?: {
    status?: string;
    payment_method?: string;
    payment_status?: string;
    client_name?: string;
    client_id?: string;      // ID do cliente dono do agendamento (para filtro SSE)
    start_time?: string;
  };
  // Timestamp ISO do momento do evento. OPCIONAL no input — se nao for
  // passado pelo chamador, o broadcast() preenche com new Date().toISOString().
  timestamp?: string;
}

type Listener = (event: AppointmentEvent) => void;

// Listener interno com metadata (filtro).
interface ListenerEntry {
  fn: Listener;
  options: SubscribeOptions;
}

// Set de listeners ativos (um por conexao SSE aberta).
const listeners = new Set<ListenerEntry>();

// Stats (apenas para log diagnostico)
let totalBroadcasts = 0;

export function subscribe(listener: Listener, options: SubscribeOptions = {}): () => void {
  const entry: ListenerEntry = { fn: listener, options };
  listeners.add(entry);
  const kind = options.kind || "admin";
  const filterDesc = options.clientIdFilter ? ` cliente=${options.clientIdFilter.slice(0, 8)}...` : "";
  console.log(`[realtime] listener conectado [${kind}${filterDesc}] | total ativos: ${listeners.size}`);
  return () => {
    listeners.delete(entry);
    console.log(`[realtime] listener desconectado [${kind}] | total ativos: ${listeners.size}`);
  };
}

export function getListenerCount(): number {
  return listeners.size;
}

// Dispara um evento para todos os paineis/areas conectados. Erro em um
// listener nao derruba os demais (try/catch + remocao do listener quebrado).
//
// FILTRO DE SEGURANCA: listeners com clientIdFilter so recebem eventos cujo
// summary.client_id bate. Assim, o cliente A nunca ve eventos do cliente B
// via SSE — mesmo que ambos estejam conectados simultaneamente.
export function broadcast(event: AppointmentEvent): void {
  totalBroadcasts++;
  if (listeners.size === 0) return; // ninguem ouvindo — nao faz nada

  const payload: AppointmentEvent = {
    ...event,
    timestamp: event.timestamp || new Date().toISOString()
  };

  const eventClientId = payload.summary?.client_id || null;

  listeners.forEach((entry) => {
    // FILTRO: cliente so recebe eventos dos SEUS agendamentos. Admin recebe
    // tudo (sem filtro).
    if (entry.options.clientIdFilter) {
      if (!eventClientId || eventClientId !== entry.options.clientIdFilter) {
        return; // evento nao e deste cliente — nao enviar ao listener dele
      }
    }
    try {
      entry.fn(payload);
    } catch (err) {
      // Listener quebrado — remove para nao poluir o set nem propagar erros.
      console.warn("[realtime] listener lancou erro, removendo:", (err as Error).message);
      listeners.delete(entry);
    }
  });
}

// Helper: assina um listener cuja unica acao e escrever o evento no response
// SSE. Usado pelos controllers GET /admin/stream e GET /client/stream.
export function attachSSEStream(res: Response, opts: SubscribeOptions & { heartbeatIntervalMs?: number } = {}): () => void {
  const heartbeatIntervalMs = opts.heartbeatIntervalMs ?? 30000;
  // Heartbeat comment (a cada 30s) mantem a conexao viva e detecta clientes
  // que sumiram (proxy idle timeout, rede caiu). Sem isto, proxies podem
  // fechar conexoes idle apos ~60s.
  const heartbeat = setInterval(() => {
    try {
      res.write(`:heartbeat ${Date.now()}\n\n`);
    } catch {
      // resposta fechada — clearInterval no unsubscribe abaixo
    }
  }, heartbeatIntervalMs);

  const listener: Listener = (event) => {
    try {
      // EventSource no navegador parseia "data: <json>\n\n" como event.data.
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      // res ja fechada — listener sera removido pelo try/catch do broadcast
    }
  };

  const unsubscribe = subscribe(listener, { kind: opts.kind, clientIdFilter: opts.clientIdFilter });

  // NO-close cleanup: quando a conexao cair (cliente fechou o painel), Express
  // dispara 'close' no response. Removemos o listener e o heartbeat para nao
  // acumular memory leak.
  res.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });

  return unsubscribe;
}

