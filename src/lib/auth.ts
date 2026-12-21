import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins";
import { admin } from "better-auth/plugins/admin";
import { defaultRoles } from "better-auth/plugins/admin/access";
import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { session, user } from "@/db/schema/auth";

// Keep server expiry slightly above the 20m client idle guard + 2m refresh interval
// so an active user's server session cannot expire before the client idle timer fires.
const IDLE_SESSION_SECONDS = 22 * 60;
const SESSION_REFRESH_AGE_SECONDS = 60;
const ACTIVE_SESSION_ERROR_MESSAGE =
  "Already logged in elsewhere. Sign out or ask faculty to reset.";

async function isStudentAccount(userId: string): Promise<boolean> {
  const targetUser = await db.query.user.findFirst({
    where: eq(user.id, userId),
    columns: { role: true },
  });

  return (targetUser?.role ?? "student") === "student";
}

type AppAdminRoles = {
  admin: typeof defaultRoles.admin;
  student: typeof defaultRoles.user;
  faculty: typeof defaultRoles.user;
};

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  session: {
    expiresIn: IDLE_SESSION_SECONDS,
    updateAge: SESSION_REFRESH_AGE_SECONDS,
  },
  databaseHooks: {
    session: {
      create: {
        before: async (newSession) => {
          if (!(await isStudentAccount(newSession.userId))) {
            return;
          }

          const now = new Date();

          await db.transaction(async (tx) => {
            await tx.execute(
              sql`SELECT pg_advisory_xact_lock(hashtext(${newSession.userId}))`,
            );

            // Clean up expired sessions first so idle/expired logins never block a fresh login
            await tx
              .delete(session)
              .where(
                and(
                  eq(session.userId, newSession.userId),
                  lte(session.expiresAt, now),
                ),
              );

            const activeSession = await tx.query.session.findFirst({
              where: and(
                eq(session.userId, newSession.userId),
                gt(session.expiresAt, now),
              ),
              columns: { id: true },
            });

            if (activeSession) {
              throw new APIError("FORBIDDEN", {
                message: ACTIVE_SESSION_ERROR_MESSAGE,
              });
            }
          });
        },
        after: async (createdSession) => {
          if (!(await isStudentAccount(createdSession.userId))) {
            return;
          }

          const now = new Date();

          const shouldReject = await db.transaction(async (tx) => {
            // Serialize concurrent sign-ins that passed `before` simultaneously
            await tx.execute(
              sql`SELECT pg_advisory_xact_lock(hashtext(${createdSession.userId}))`,
            );

            await tx
              .delete(session)
              .where(
                and(
                  eq(session.userId, createdSession.userId),
                  lte(session.expiresAt, now),
                ),
              );

            const activeSessions = await tx
              .select({ id: session.id })
              .from(session)
              .where(
                and(
                  eq(session.userId, createdSession.userId),
                  gt(session.expiresAt, now),
                ),
              )
              .orderBy(asc(session.createdAt), asc(session.id));

            if (
              activeSessions.length > 1 &&
              activeSessions[0]?.id !== createdSession.id
            ) {
              await tx
                .delete(session)
                .where(eq(session.id, createdSession.id));
              return true;
            }

            return false;
          });

          // Throw outside the transaction so the duplicate-session delete commits
          if (shouldReject) {
            throw new APIError("FORBIDDEN", {
              message: ACTIVE_SESSION_ERROR_MESSAGE,
            });
          }
        },
      },
    },
  },
  trustedOrigins: [
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    "http://16.112.169.69",
  ],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  plugins: [
    username(),
    admin<{
      defaultRole: "student";
      adminRoles: ["admin"];
      roles: AppAdminRoles;
    }>({
      defaultRole: "student",
      adminRoles: ["admin"],
      roles: {
        admin: defaultRoles.admin,
        student: defaultRoles.user,
        faculty: defaultRoles.user,
      },
    }),
    nextCookies(),
  ],
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
  },
  user: {
    additionalFields: {
      gender: { type: "string" },
      branch: { type: "string" },
      semester: { type: "string" },
      section: { type: "string" },
      dob: { type: "date" },
      regulation: { type: "string" },
    },
  },
});
