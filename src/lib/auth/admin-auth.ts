import { and, eq, gt, lte } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';
import { hashPassword, verifyPassword } from './password.ts';

export interface AdminAuthOptions {
  now?: () => Date;
  sessionTtlMs?: number;
}

export interface BootstrapAdminInput {
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AdminUser {
  id: string;
  email: string;
  passwordHash: string;
  role: 'admin';
}

export interface AdminLogin {
  token: string;
  expiresAt: string;
}

const defaultSessionTtlMs = 1000 * 60 * 60 * 24 * 14;

export function createAdminAuth(
  database: ContentDatabase,
  options: AdminAuthOptions = {},
) {
  const now = options.now ?? (() => new Date());
  const sessionTtlMs = options.sessionTtlMs ?? defaultSessionTtlMs;

  return {
    async bootstrapAdmin(input: BootstrapAdminInput): Promise<AdminUser> {
      const timestamp = now().toISOString();
      const passwordHash = await hashPassword(input.password);
      const user = {
        id: crypto.randomUUID(),
        email: input.email.toLowerCase(),
        passwordHash,
        role: 'admin' as const,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await database.db.insert(schema.users).values(user).onConflictDoNothing();

      const stored = await database.db.query.users.findFirst({
        where: eq(schema.users.email, user.email),
      });

      if (!stored) {
        throw new Error('Admin user could not be created');
      }

      return {
        id: stored.id,
        email: stored.email,
        passwordHash: stored.passwordHash,
        role: 'admin',
      };
    },

    async login(input: LoginInput): Promise<AdminLogin | undefined> {
      const email = input.email.toLowerCase();
      const user = await database.db.query.users.findFirst({
        where: eq(schema.users.email, email),
      });

      if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
        return undefined;
      }

      const token = createSessionToken();
      const tokenHash = await sha256(token);
      const expiresAt = new Date(now().getTime() + sessionTtlMs).toISOString();

      await database.db.insert(schema.sessions).values({
        id: crypto.randomUUID(),
        userId: user.id,
        tokenHash,
        expiresAt,
        createdAt: now().toISOString(),
      });

      return { token, expiresAt };
    },

    async getSession(token: string) {
      const tokenHash = await sha256(token);
      const session = await database.db.query.sessions.findFirst({
        where: and(
          eq(schema.sessions.tokenHash, tokenHash),
          gt(schema.sessions.expiresAt, now().toISOString()),
        ),
      });

      if (!session) {
        return undefined;
      }

      const user = await database.db.query.users.findFirst({
        where: eq(schema.users.id, session.userId),
      });

      if (!user) {
        return undefined;
      }

      return {
        expiresAt: session.expiresAt,
        user: {
          id: user.id,
          email: user.email,
          role: 'admin' as const,
        },
      };
    },

    async revokeSession(token: string): Promise<boolean> {
      const tokenHash = await sha256(token);
      const deleted = await database.db
        .delete(schema.sessions)
        .where(eq(schema.sessions.tokenHash, tokenHash))
        .returning({ id: schema.sessions.id });
      return deleted.length > 0;
    },

    async revokeAllSessions(userId: string): Promise<number> {
      const deleted = await database.db
        .delete(schema.sessions)
        .where(eq(schema.sessions.userId, userId))
        .returning({ id: schema.sessions.id });
      return deleted.length;
    },

    async cleanupExpiredSessions(limit = 100): Promise<number> {
      const expired = await database.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(lte(schema.sessions.expiresAt, now().toISOString()))
        .limit(limit);

      for (const session of expired) {
        await database.db.delete(schema.sessions).where(eq(schema.sessions.id, session.id));
      }

      return expired.length;
    },
  };
}

function createSessionToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return base64Url(new Uint8Array(hash));
}

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
