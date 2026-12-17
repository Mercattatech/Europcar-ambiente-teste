import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import prisma from '@/lib/prisma';
import { isAdminRole } from '@/lib/sellerCommission';

/**
 * E-mails administrativos protegidos: NUNCA podem ser cadastrados por rotas públicas
 * (/api/auth/register ou criação automática em guestAccount).
 */
export const PROTECTED_ADMIN_EMAILS = [
  'grupomercatta@gmail.com',
  'matheus@grupomercatta.com.br',
  'matheusconti@gmail.com',
  'matheus@grupomercatta.com',
  'admin@mercatta.com.br',
];

// Mantido como alias para compatibilidade interna, sem conceder bypass automático de role
export const ADMIN_EMAILS = PROTECTED_ADMIN_EMAILS;

export const OWNER_EMAIL = 'grupomercatta@gmail.com';
export const OWNER_FALLBACK_CUTOFF = new Date('2026-11-22T00:00:00Z');

export function isProtectedAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return PROTECTED_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

export { isAdminRole };

const ADMIN_DB_CACHE_TTL_MS = 30_000;
const adminEligibilityCache = new Map<string, { allowed: boolean; expiresAt: number }>();

export async function checkAdmin(): Promise<boolean> {
  try {
    const session = await getServerSession(authOptions);
    if (!(session as any)?.mfaVerified) return false;
    const rawEmail = session?.user?.email?.trim();
    if (!rawEmail) return false;

    const emailKey = rawEmail.toLowerCase();
    const cached = adminEligibilityCache.get(emailKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.allowed;
    }

    const dbUser = await prisma.user.findFirst({
      where: { email: { equals: emailKey, mode: 'insensitive' } },
      select: { role: true, status: true, createdAt: true },
    });

    let allowed = false;
    if (dbUser && dbUser.status !== 'BLOCKED') {
      if (isAdminRole(dbUser.role)) {
        allowed = true;
      } else if (emailKey === OWNER_EMAIL && dbUser.createdAt < OWNER_FALLBACK_CUTOFF) {
        allowed = true;
      }
    }

    if (adminEligibilityCache.size >= 100) {
      adminEligibilityCache.clear();
    }
    adminEligibilityCache.set(emailKey, {
      allowed,
      expiresAt: Date.now() + ADMIN_DB_CACHE_TTL_MS,
    });

    return allowed;
  } catch {
    return false;
  }
}
