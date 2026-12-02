import { DurableObject } from 'cloudflare:workers';
import { turnServers } from './turn';
import { ROOM_LIFETIME_MS, admit, encodeSignal, parseClientSignal, playerLimit, route, signalLimit, type ServerSignal, type SignalError, type SignalRole } from '../src/net/signal';

interface Attachment {
  role: SignalRole;
  guest: number | null;
  count: number;
}

const POLICY_VIOLATION = 1008;
const NEXT_GUEST = 'nextGuest';

function attachmentOf(ws: WebSocket): Attachment {
  return ws.deserializeAttachment() as Attachment;
}

function guestTag(guest: number): string {
  return `guest-${guest}`;
}

function send(ws: WebSocket | undefined, message: ServerSignal): void {
  try {
    ws?.send(encodeSignal(message));
  } catch {
    return;
  }
}

function close(ws: WebSocket, code = 1000, reason = ''): void {
  try {
    ws.close(code, reason);
  } catch {
    return;
  }
}

export class Room extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const role: SignalRole = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
    const code = url.searchParams.get('code') ?? '';
    const verdict = admit(role, this.ctx.getWebSockets().map((ws) => attachmentOf(ws).role), playerLimit(this.env.MAX_PLAYERS));
    if (verdict === 'taken') return new Response(null, { status: 409 });
    const [client, server] = Object.values(new WebSocketPair());
    if (verdict !== 'ok') {
      server.accept();
      send(server, { t: 'error', reason: verdict });
      close(server, POLICY_VIOLATION, verdict);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (role === 'host') {
      this.ctx.acceptWebSocket(server, ['host']);
      server.serializeAttachment({ role, guest: null, count: 0 } satisfies Attachment);
      send(server, { t: 'hosted', code });
      await this.ctx.storage.setAlarm(Date.now() + ROOM_LIFETIME_MS);
    } else {
      const guest = (await this.ctx.storage.get<number>(NEXT_GUEST)) ?? 1;
      await this.ctx.storage.put(NEXT_GUEST, guest + 1);
      this.ctx.acceptWebSocket(server, ['guest', guestTag(guest)]);
      server.serializeAttachment({ role, guest, count: 0 } satisfies Attachment);
      await this.introduce(server, guest);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private async introduce(guestSocket: WebSocket, guest: number): Promise<void> {
    const [host, own] = await Promise.all([turnServers(this.env), turnServers(this.env)]);
    console.log(`turn host: ${host.status}; turn guest: ${own.status}`);
    send(guestSocket, { t: 'joined', iceServers: own.servers });
    send(this.host(), { t: 'peer', iceServers: host.servers, guest });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = attachmentOf(ws);
    const signal = parseClientSignal(message);
    if (!signal) return this.reject(ws, 'bad-request');
    attachment.count++;
    if (attachment.count > signalLimit(attachment.role)) return this.reject(ws, 'too-many');
    ws.serializeAttachment(attachment);
    const target = route(attachment, signal);
    if (!target) return this.reject(ws, 'bad-request');
    if (target.to === 'host') send(this.host(), { t: 'signal', data: signal.data, from: target.from });
    else send(this.ctx.getWebSockets(guestTag(target.guest))[0], { t: 'signal', data: signal.data });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.shutdown(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.shutdown(ws);
  }

  async alarm(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) close(ws, 1000, 'expired');
    await this.ctx.storage.deleteAll();
  }

  private host(): WebSocket | undefined {
    return this.ctx.getWebSockets('host')[0];
  }

  private async reject(ws: WebSocket, reason: SignalError): Promise<void> {
    send(ws, { t: 'error', reason });
    await this.shutdown(ws, POLICY_VIOLATION, reason);
  }

  /** A guest who leaves closes only its own socket. The host leaving closes the room. */
  private async shutdown(from: WebSocket, code = 1000, reason = ''): Promise<void> {
    const { role, guest } = attachmentOf(from);
    if (role === 'guest' && guest !== null) {
      send(this.host(), { t: 'left', guest });
      close(from, code, reason);
      return;
    }
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== from) send(ws, { t: 'left' });
      close(ws, ws === from ? code : 1000, ws === from ? reason : 'left');
    }
    await this.ctx.storage.deleteAll();
  }
}
