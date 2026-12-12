import { Global, Injectable, Module } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../prisma/prisma.service';
import { EventBusService } from '../../common/events/events.module';
import { isAllowedCorsOrigin } from '../../common/utils/security.util';

@WebSocketGateway({
  cors: {
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      callback(null, isAllowedCorsOrigin(origin));
    },
    credentials: true,
  },
  path: '/socket.io',
})
@Injectable()
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly sessionSockets = new Map<string, Set<string>>();
  private readonly closeTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly events: EventBusService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ||
        this.readCookie(client.handshake.headers.cookie, 'mk_access_token');

      if (!token) {
        client.disconnect(true);
        return;
      }

      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        sid: string;
        aid: string;
        role: string;
        impBy?: string;
      }>(token, {
        secret: process.env.JWT_ACCESS_SECRET || 'meadowkart-dev-access-secret-change-me-32chars',
      });

      const session = await this.prisma.userSession.findUnique({
        where: { id: payload.sid },
      });
      if (!session || !session.isActive) {
        client.emit('session:terminated', { reason: session?.logoutReason || 'FORCE_LOGOUT', silent: true });
        client.disconnect(true);
        return;
      }

      client.data.userId = payload.sub;
      client.data.sessionId = payload.sid;
      client.data.accountId = payload.aid;
      client.data.role = payload.role;

      // Cancel any pending browser-close timer (handles F5 / reload seamlessly)
      const pending = this.closeTimers.get(payload.sid);
      if (pending) {
        clearTimeout(pending);
        this.closeTimers.delete(payload.sid);
      }

      let set = this.sessionSockets.get(payload.sid);
      if (!set) {
        set = new Set<string>();
        this.sessionSockets.set(payload.sid, set);
      }
      set.add(client.id);

      await client.join(`account:${payload.aid}`);
      await client.join(`user:${payload.sub}`);
      await client.join(`session:${payload.sid}`);

      // Notify routing engine ONLY for genuine user logins (never fake-online during Admin preview)
      if (!payload.impBy) {
        this.events.emit('agent.online', {
          userId: payload.sub,
          accountId: payload.aid,
          role: payload.role,
        });
      }
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    const sid = client.data?.sessionId as string | undefined;
    if (!sid) return;

    const set = this.sessionSockets.get(sid);
    if (set) {
      set.delete(client.id);
      if (set.size > 0) return; // Still has other open tabs of app.meadowkart.com
      this.sessionSockets.delete(sid);
    }

    // 4-second grace window so normal F5 / page reload never triggers BROWSER_CLOSED
    const timer = setTimeout(() => {
      this.closeTimers.delete(sid);
      this.events.emit('session.browser_closed_candidate', { sessionId: sid });
    }, 4000);
    this.closeTimers.set(sid, timer);
  }

  @SubscribeMessage('heartbeat')
  async handleHeartbeat(@ConnectedSocket() client: Socket, @MessageBody() body?: { active?: boolean }) {
    const sid = client.data?.sessionId as string | undefined;
    if (!sid) return;
    if (body?.active !== false) {
      await this.prisma.userSession
        .updateMany({
          where: { id: sid, isActive: true },
          data: { lastActivityAt: new Date() },
        })
        .catch(() => undefined);
    }
    return { ok: true, serverTime: Date.now() };
  }

  emitToAccount(accountId: string, event: string, payload: unknown) {
    this.server?.to(`account:${accountId}`).emit(event, payload);
  }

  emitToUser(userId: string, event: string, payload: unknown) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  emitToSession(sessionId: string, event: string, payload: unknown) {
    this.server?.to(`session:${sessionId}`).emit(event, payload);
  }

  hasActiveSocketForSession(sessionId: string): boolean {
    const set = this.sessionSockets.get(sessionId);
    return Boolean(set && set.size > 0);
  }

  private readCookie(cookieHeader: string | undefined, name: string): string | null {
    if (!cookieHeader) return null;
    for (const part of cookieHeader.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === name) return decodeURIComponent(v.join('='));
    }
    return null;
  }
}

@Global()
@Module({
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
