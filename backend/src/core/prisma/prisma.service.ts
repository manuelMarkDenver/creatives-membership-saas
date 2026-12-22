import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Sign-in secrets are left out of every user record that is read, nested ones included, so no
 * response can carry them. Code that needs one asks for it: omit: { password: false }, or select.
 * The types still list these fields; without asking they are undefined.
 */
const HIDDEN = {
  user: {
    password: true,
    kioskPinHash: true,
    emailVerificationToken: true,
    googleId: true,
  },
  leaveAccess: { pinHash: true, codeHash: true },
} as const;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({ omit: HIDDEN });
  }

  async onModuleInit() {
    await this.$connect();
    console.log('✅ Prisma connected');
  }
  async onModuleDestroy() {
    await this.$disconnect();
    console.log('❌ Prisma disconnected');
  }
}
