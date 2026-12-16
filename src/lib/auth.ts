import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins";
import { admin } from "better-auth/plugins/admin";
import { defaultRoles } from "better-auth/plugins/admin/access";
import { and, eq, gt, lte } from "drizzle-orm";
import { db } from "@/db";
import { session, user } from "@/db/schema/auth";

const IDLE_SESSION_SECONDS = 20 * 60;
const SESSION_REFRESH_AGE_SECONDS = 60;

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
          const targetUser = await db.query.user.findFirst({
            where: eq(user.id, newSession.userId),
            columns: { role: true },
          });

          const role = targetUser?.role ?? "student";
          if (role !== "student") {
            return;
          }

          const now = new Date();

          // Clean up expired sessions first so idle/expired logins never block a fresh login
          await db
            .delete(session)
            .where(
              and(
                eq(session.userId, newSession.userId),
                lte(session.expiresAt, now),
              ),
            );

          const activeSession = await db.query.session.findFirst({
            where: and(
              eq(session.userId, newSession.userId),
              gt(session.expiresAt, now),
            ),
            columns: { id: true },
          });

          if (activeSession) {
            throw new APIError("FORBIDDEN", {
              message:
                "Already logged in elsewhere. Sign out or ask faculty to reset.",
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
