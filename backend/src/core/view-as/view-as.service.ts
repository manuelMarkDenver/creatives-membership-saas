import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, ViewAsSession } from '@prisma/client';
import { signViewAsToken } from '../auth/auth-tokens';
import type { AuthenticatedUser } from '../guard/rbac.guard';
import { PrismaService } from '../prisma/prisma.service';
import { viewAsEnded, viewAsExpiry } from './view-as';

/**
 * A super admin looks at a place as its owner. Start, full access and end are kept in AuthEvent
 * under the admin's own name; changes made with full access also carry the admin's own user id.
 */
@Injectable()
export class ViewAsService {
  constructor(private prisma: PrismaService) {}

  async start(admin: AuthenticatedUser, tenantId: string) {
    const place = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, name: true },
    });
    if (!place) throw new NotFoundException('Place not found');

    const session = await this.prisma.$transaction(async (tx) => {
      // One at a time: starting another ends the one before
      const open = await tx.viewAsSession.findMany({
        where: { adminUserId: admin.id, endedAt: null },
      });
      for (const old of open) await this.close(tx, old);
      const created = await tx.viewAsSession.create({
        data: { adminUserId: admin.id, tenantId, expiresAt: viewAsExpiry() },
      });
      await this.record(tx, created, 'VIEW_AS_START');
      return created;
    });
    return {
      token: signViewAsToken(admin, session.id),
      place,
      session: this.shape(session),
    };
  }

  async current(sessionId: string) {
    return this.shape(
      await this.prisma.viewAsSession.findUniqueOrThrow({
        where: { id: sessionId },
      }),
    );
  }

  /** Someone is really there (mouse, keys, touch), so the idle time starts again. */
  async stillHere(sessionId: string) {
    await this.changeOpen(this.prisma, sessionId, {
      expiresAt: viewAsExpiry(),
    });
    return this.current(sessionId);
  }

  async fullAccess(sessionId: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.changeOpen(tx, sessionId, {
        mode: 'FULL',
        reason,
        expiresAt: viewAsExpiry(),
      });
      const session = await tx.viewAsSession.findUniqueOrThrow({
        where: { id: sessionId },
      });
      await this.record(tx, session, 'VIEW_AS_FULL_ACCESS', reason);
    });
    return this.current(sessionId);
  }

  async end(sessionId: string) {
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.viewAsSession.findUniqueOrThrow({
        where: { id: sessionId },
      });
      if (!session.endedAt) await this.close(tx, session);
    });
    return { ended: true };
  }

  /** Never brings back a session that ended or ran out meanwhile. */
  private async changeOpen(
    db: Prisma.TransactionClient,
    id: string,
    data: Prisma.ViewAsSessionUpdateManyMutationInput,
  ) {
    const { count } = await db.viewAsSession.updateMany({
      where: { id, endedAt: null, expiresAt: { gt: new Date() } },
      data,
    });
    if (!count) throw viewAsEnded();
  }

  /** One left open past its idle time ended back then, not now. */
  private async close(db: Prisma.TransactionClient, session: ViewAsSession) {
    const now = new Date();
    const timedOut = session.expiresAt < now;
    const endedAt = timedOut ? session.expiresAt : now;
    await db.viewAsSession.update({
      where: { id: session.id },
      data: { endedAt },
    });
    await this.record(
      db,
      session,
      'VIEW_AS_END',
      timedOut ? 'idle' : undefined,
    );
  }

  private record(
    db: Prisma.TransactionClient,
    session: ViewAsSession,
    type: string,
    reason?: string,
  ) {
    return db.authEvent.create({
      data: {
        type,
        reason,
        tenantId: session.tenantId,
        userId: session.adminUserId,
        meta: { viewAsSessionId: session.id },
      },
    });
  }

  private shape(session: ViewAsSession) {
    return {
      id: session.id,
      mode: session.mode,
      expiresAt: session.expiresAt,
    };
  }
}
