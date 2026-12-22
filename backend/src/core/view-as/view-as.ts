import {
  ExecutionContext,
  ForbiddenException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ViewAsMode } from '@prisma/client';

/** Without mouse, keyboard or touch for this long, a view-as session ends. */
export const VIEW_AS_IDLE_MINUTES = 15;

export const viewAsExpiry = (from = new Date()) =>
  new Date(from.getTime() + VIEW_AS_IDLE_MINUTES * 60 * 1000);

/** On request.user while a super admin looks at a place as its owner. */
export interface ViewAs {
  sessionId: string;
  mode: ViewAsMode;
  expiresAt: Date;
}

type Rule = 'always' | 'read-only';
const RULE = 'viewAsRule';

/** The session's own controls: work in view only too. */
export const AllowInViewOnly = () => SetMetadata(RULE, 'always' as Rule);

/** Never changed while viewing as a place, not even with full access (its billing, own password). */
export const ReadOnlyInViewAs = () => SetMetadata(RULE, 'read-only' as Rule);

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
const reflector = new Reflector();

/** Refuses changes this session may not make. Anything not marked is refused in view only. */
export function assertViewAsMay(
  context: ExecutionContext,
  method: string,
  mode: ViewAsMode,
): void {
  if (READS.has(method)) return;
  const rule = reflector.getAllAndOverride<Rule | undefined>(RULE, [
    context.getHandler(),
    context.getClass(),
  ]);
  if (rule === 'always') return;
  if (rule === 'read-only') {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'VIEW_AS_BLOCKED',
      message: 'This cannot be changed while you view a place as its owner.',
    });
  }
  if (mode !== 'FULL') {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'VIEW_ONLY',
      message:
        'You are only viewing this place. Switch to full access at the top to make changes.',
    });
  }
}

export const viewAsEnded = () =>
  new UnauthorizedException({
    statusCode: 401,
    code: 'VIEW_AS_ENDED',
    message: 'Viewing this place has ended.',
  });
