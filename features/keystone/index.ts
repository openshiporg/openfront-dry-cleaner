import { createAuth } from "@keystone-6/auth";
import { config } from "@keystone-6/core";
import "dotenv/config";
import { models } from "./models";
import { statelessSessions } from "@keystone-6/core/session";
import { extendGraphqlSchema } from "./mutations";
import { sendPasswordResetEmail } from "./lib/mail";
import { withMcpBearerSessions } from "./mcp-oauth/session";
import { OWNER_ROLE, ROLE_SESSION_FIELDS } from "./access";
import { fileStorage } from "./lib/storage";

const databaseURL = process.env.DATABASE_URL || "file:./keystone.db";

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const sessionSecret = requiredEnv("SESSION_SECRET");
if (sessionSecret.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters long");
}

const sessionConfig = {
  maxAge: 60 * 60 * 24 * 360, // How long they stay signed in?
  secret: sessionSecret,
};

const { withAuth } = createAuth({
  listKey: "User",
  identityField: "email",
  secretField: "password",
  initFirstItem: {
    fields: ["name", "email", "password"],
    // The first account on a deployment is the owner of the business.
    itemData: { role: { create: { ...OWNER_ROLE } } },
  },
  passwordResetLink: {
    async sendToken(args) {
      // send the email
      await sendPasswordResetEmail(args.token, args.identity);
    },
  },
  sessionData: `
    name
    email
    isActive
    locations { id }
    defaultLocation { id }
    role {${ROLE_SESSION_FIELDS}
    }
  `,
});

export default withAuth(
  config({
    db: {
      provider: "postgresql",
      url: databaseURL,
      // Relations are loaded in the same statement as their parent (one round trip per query, not one per relation).
      extendPrismaSchema: (schema) => schema.replace(/(generator client \{[^}]*?provider\s*=\s*"prisma-client-js")/, '$1\n  previewFeatures = ["relationJoins"]'),
    },
    lists: models,
    storage: { dc_files: fileStorage('file'), dc_images: fileStorage('image') },
    ui: {
      isAccessAllowed: ({ session }) => Boolean(session?.data.isActive !== false && session?.data.role?.canAccessDashboard),
    },
    // MCP OAuth bearer tokens resolve to the approving user; everything else is unchanged.
    session: withMcpBearerSessions(statelessSessions(sessionConfig)),
    graphql: {
      extendGraphqlSchema,
    },
  })
);