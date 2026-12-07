import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { APIError } from "better-auth/api";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { sendNow } from "@/lib/email/outbox";
import { passwordResetEmail, verifyEmail } from "@/lib/mail/templates";
import { slugify } from "@/lib/utils-server";
import { checkSignup } from "@/lib/signup";
import { CLIENT_IP_HEADER } from "@/lib/client-ip";

const e = env();
const googleEnabled = Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);

export const auth = betterAuth({
  appName: "Xeal",
  baseURL: e.APP_URL,
  secret: e.BETTER_AUTH_SECRET,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    autoSignIn: true,
    sendResetPassword: async ({ user, url }) => {
      // Logged in the delivery outbox; the link is never stored by Xeal.
      await sendNow({ toEmail: user.email, toName: user.name, type: "password_reset" }, passwordResetEmail({ senderName: "Xeal", logoCid: "xeal-logo" }, { url }));
    },
  },
  // Unverified users can sign in, but cannot send, self-sign, create API keys or join a workspace.
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      // Never fail sign-up because SMTP hiccuped: the failure is in the delivery log and the user can resend.
      await sendNow({ toEmail: user.email, toName: user.name, type: "verify_email" }, verifyEmail({ senderName: "Xeal", logoCid: "xeal-logo" }, { name: user.name, url })).catch((err) =>
        console.error("[xeal] verification email failed", err),
      );
    },
  },
  // Client address: only the header the auth route sets from TRUSTED_PROXY_HOPS (see withTrustedClientIp).
  advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
  // OAuth callback failures (e.g. a Google sign-up refused by SIGNUP_MODE) land on the login page with ?error=.
  onAPIError: { errorURL: "/login" },
  socialProviders: googleEnabled
    ? { google: { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET } }
    : undefined,
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: e.E2E_RELAXED_RATE_LIMITS ? 5000 : 100,
    customRules: {
      "/sign-in/email": { window: 60, max: e.E2E_RELAXED_RATE_LIMITS ? 500 : 10 },
      "/sign-up/email": { window: 60, max: e.E2E_RELAXED_RATE_LIMITS ? 500 : 5 },
      "/two-factor/verify-totp": { window: 60, max: e.E2E_RELAXED_RATE_LIMITS ? 500 : 10 },
      "/request-password-reset": { window: 300, max: e.E2E_RELAXED_RATE_LIMITS ? 500 : 5 },
    },
  },
  databaseHooks: {
    user: {
      create: {
        // SIGNUP_MODE, enforced for every way an account can be created (email/password and Google).
        before: async (user) => {
          const d = await checkSignup(user.email);
          if (!d.allowed) throw new APIError("FORBIDDEN", { message: d.message, code: "SIGNUP_RESTRICTED" });
          return { data: user };
        },
        // People join organizations by invitation (Super Admins create organizations). Only the very first
        // account on a new server gets one, as its Admin, so a fresh install is usable.
        after: async (user) => {
          if ((await prisma.org.count()) > 0) return;
          const base = slugify(user.name || user.email.split("@")[0]) || "organization";
          await prisma.org.create({
            data: {
              name: `${user.name || user.email.split("@")[0]}'s organization`,
              slug: `${base}-${user.id.slice(-6).toLowerCase()}`,
              memberships: { create: { userId: user.id, role: "ADMIN" } },
            },
          });
        },
      },
    },
  },
  plugins: [twoFactor({ issuer: "Xeal" }), nextCookies()],
});

export type AuthSession = typeof auth.$Infer.Session;
export const isGoogleEnabled = googleEnabled;
