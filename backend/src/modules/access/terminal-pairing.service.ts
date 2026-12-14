import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TerminalsService } from './terminals.service';

// No 0/O, 1/I/L: easy to read off a screen and type on a tablet.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8; // 31^8 ≈ 8.5e11 combinations; claims are rate-limited and codes expire
export const PAIRING_CODE_TTL_MS = 15 * 60 * 1000;

/** "k7qm-4xpa" / "K7QM 4XPA" -> "K7QM4XPA" */
export function normalizePairingCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

/**
 * Short one-time codes that pair a tablet with a terminal. The admin web shows the code (and a QR
 * code holding it); the tablet claims it and receives a freshly rotated terminal secret, so the
 * secret never has to be typed or shown.
 */
@Injectable()
export class TerminalPairingService {
  constructor(
    private prisma: PrismaService,
    private terminals: TerminalsService,
  ) {}

  async createCode(params: { tenantId: string; terminalId: string; ttlMs?: number }) {
    const terminal = await this.prisma.terminal.findFirst({
      where: { id: params.terminalId, tenantId: params.tenantId },
      select: { id: true, isActive: true },
    });
    if (!terminal) throw new NotFoundException('Terminal not found for tenant');
    if (!terminal.isActive) throw new BadRequestException('Terminal is deactivated');

    let code = '';
    for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
    const expiresAt = new Date(Date.now() + (params.ttlMs ?? PAIRING_CODE_TTL_MS));

    // One live code per terminal: a new code cancels older unused ones.
    await this.prisma.terminalPairingCode.deleteMany({ where: { terminalId: terminal.id, usedAt: null } });
    await this.prisma.terminalPairingCode.create({
      data: { codeHash: hashCode(code), terminalId: terminal.id, expiresAt },
    });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: expiresAt.toISOString() };
  }

  /** Exchanges a valid code for the terminal's credentials. Single use. */
  async claim(rawCode: unknown) {
    const code = normalizePairingCode(rawCode);
    if (code.length !== CODE_LENGTH) throw new BadRequestException('Pairing code must be 8 letters/numbers');

    const row = await this.prisma.terminalPairingCode.findUnique({ where: { codeHash: hashCode(code) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      throw new BadRequestException('Pairing code is invalid or expired. Create a new one in the admin web.');
    }
    // Mark used first, guarded on usedAt so two tablets can't claim the same code.
    const marked = await this.prisma.terminalPairingCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (marked.count !== 1) throw new BadRequestException('Pairing code was already used.');

    const terminal = await this.prisma.terminal.findUnique({
      where: { id: row.terminalId },
      include: { gym: { select: { name: true, tenantId: true } } },
    });
    if (!terminal || !terminal.isActive) throw new BadRequestException('Terminal is deactivated');
    const tenantId = terminal.tenantId ?? terminal.gym.tenantId;

    // A fresh secret for this tablet; any previously paired device stops working.
    const { secret } = await this.terminals.rotateTerminalSecret({ tenantId, terminalId: terminal.id });
    return {
      terminalId: terminal.id,
      secret,
      name: terminal.name,
      gymId: terminal.gymId,
      gymName: terminal.gym.name,
      tenantId,
      serverTime: Date.now(),
    };
  }
}
