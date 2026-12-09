"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// keystone.ts
var keystone_exports = {};
__export(keystone_exports, {
  default: () => keystone_default2
});
module.exports = __toCommonJS(keystone_exports);

// features/keystone/index.ts
var import_auth = require("@keystone-6/auth");
var import_core17 = require("@keystone-6/core");
var import_config = require("dotenv/config");

// features/keystone/models/User.ts
var import_core = require("@keystone-6/core");
var import_access = require("@keystone-6/core/access");
var import_fields = require("@keystone-6/core/fields");

// features/keystone/access.ts
var ROLE_FLAGS = [
  "canSeeOtherPeople",
  "canEditOtherPeople",
  "canManagePeople",
  "canManageRoles",
  "canAccessDashboard",
  "canManageOrders",
  "canTakePayments",
  "canApproveMoney",
  "canWorkPlant",
  "canDrive",
  "canManageDelivery",
  "canManageCatalog",
  "canManageCustomers",
  "canManageAccounts",
  "canManageIssues",
  "canCloseDay",
  "canViewReports",
  "canManageSettings",
  "canManageUsers"
];
function isSignedIn({ session }) {
  return Boolean(session) && session?.data.isActive !== false;
}
function has(session, key) {
  return Boolean(session && session.data.isActive !== false && session.data.role?.[key]);
}
var flag = (key) => ({ session }) => has(session, key);
var any = (...keys) => ({ session }) => keys.some((key) => has(session, key));
var permissions = {
  ...Object.fromEntries(ROLE_FLAGS.map((key) => [key, flag(key)])),
  /** Staff accounts and their roles. */
  canManageStaff: any("canManageUsers", "canManagePeople"),
  /** Money lists: whoever takes payments or reads the numbers. */
  canReadMoney: any("canTakePayments", "canViewReports"),
  canEditCustomers: any("canManageCustomers", "canManageOrders"),
  canEditPlant: any("canWorkPlant", "canManageOrders"),
  canSeeDelivery: any("canManageDelivery", "canDrive", "canManageOrders"),
  canSeeAccounts: any("canManageAccounts", "canTakePayments", "canViewReports"),
  canSeeIssues: any("canManageIssues", "canManageOrders", "canWorkPlant")
};
var rules = {
  canReadPeople: ({ session }) => {
    if (!isSignedIn({ session })) return false;
    if (has(session, "canSeeOtherPeople") || has(session, "canManageUsers")) return true;
    return { id: { equals: session.itemId } };
  },
  canUpdatePeople: ({ session }) => {
    if (!isSignedIn({ session })) return false;
    if (has(session, "canEditOtherPeople") || has(session, "canManageUsers")) return true;
    return { id: { equals: session.itemId } };
  }
};
function sessionLocationIds(session) {
  if (!session || has(session, "canManageSettings")) return [];
  return (session.data.locations ?? []).map((l) => l.id);
}
var role = (name2, on) => ({ name: name2, ...Object.fromEntries(ROLE_FLAGS.map((key) => [key, on.includes(key)])) });
var OWNER_ROLE = role("Owner", [...ROLE_FLAGS]);
var MANAGER_ROLE = role("Manager", ROLE_FLAGS.filter((key) => key !== "canManageRoles"));
var COUNTER_ROLE = role("Counter", ["canAccessDashboard", "canManageOrders", "canTakePayments", "canManageCustomers", "canWorkPlant"]);
var PLANT_ROLE = role("Plant", ["canAccessDashboard", "canWorkPlant"]);
var DRIVER_ROLE = role("Driver", ["canAccessDashboard", "canDrive"]);
var CUSTOMER_ROLE = role("Customer", []);
var ROLE_SESSION_FIELDS = `
      id
      name
${ROLE_FLAGS.map((key) => `      ${key}`).join("\n")}`;

// features/keystone/models/User.ts
var staffOnly = { create: permissions.canManageStaff, update: permissions.canManageStaff };
var commandOnly = { access: { create: () => false, update: () => false }, ui: { itemView: { fieldMode: "read" }, createView: { fieldMode: "hidden" } } };
var User = (0, import_core.list)({
  access: {
    operation: {
      ...(0, import_access.allOperations)(isSignedIn),
      // Customers get accounts through `claimCustomerAccount`; open sign-up is the starter's opt-in.
      create: (args) => process.env.PUBLIC_SIGNUPS_ALLOWED === "true" || permissions.canManageStaff(args),
      delete: permissions.canManageStaff
    },
    filter: {
      query: rules.canReadPeople,
      update: rules.canUpdatePeople
    }
  },
  ui: {
    hideCreate: (args) => !permissions.canManageStaff(args),
    hideDelete: (args) => !permissions.canManageStaff(args),
    listView: { initialColumns: ["name", "email", "role", "isActive"] },
    itemView: {
      defaultFieldMode: ({ session, item }) => {
        if (session?.data.role?.canEditOtherPeople || session?.data.role?.canManageUsers) return "edit";
        if (session?.itemId === item?.id) return "edit";
        return "read";
      }
    }
  },
  hooks: {
    resolveInput: async ({ operation, resolvedData, context }) => {
      const session = context.session;
      if (operation !== "create" || permissions.canManageStaff({ session })) return resolvedData;
      const sudo = context.sudo();
      if (await sudo.db.User.count({}) === 0) return resolvedData;
      const found = (await sudo.db.Role.findMany({ where: { name: { equals: CUSTOMER_ROLE.name } }, take: 1 }))[0];
      const role2 = found ?? await sudo.db.Role.createOne({ data: { ...CUSTOMER_ROLE } });
      return { ...resolvedData, role: { connect: { id: role2.id } } };
    }
  },
  fields: {
    name: (0, import_fields.text)({ validation: { isRequired: true } }),
    email: (0, import_fields.text)({
      isFilterable: false,
      isOrderable: false,
      isIndexed: "unique",
      validation: { isRequired: true }
    }),
    password: (0, import_fields.password)({
      access: {
        read: import_access.denyAll,
        update: ({ session, item }) => permissions.canManageStaff({ session }) || session?.itemId === item.id
      },
      validation: { isRequired: true }
    }),
    role: (0, import_fields.relationship)({
      ref: "Role.assignedTo",
      access: staffOnly,
      ui: { itemView: { fieldMode: (args) => permissions.canManageStaff(args) ? "edit" : "read" } }
    }),
    phone: (0, import_fields.text)(),
    // A hash of the 4 to 6 digit PIN, set by `setMyPin` / `setStaffPin`. Never readable.
    pin: (0, import_fields.text)({ access: { read: import_access.denyAll, create: import_access.denyAll, update: import_access.denyAll }, ui: { itemView: { fieldMode: "hidden" }, createView: { fieldMode: "hidden" }, listView: { fieldMode: "hidden" } } }),
    locations: (0, import_fields.relationship)({ ref: "Location.staff", many: true, access: staffOnly, ui: { description: "Where this person works. Empty = every location." } }),
    defaultLocation: (0, import_fields.relationship)({ ref: "Location", access: { create: permissions.canManageStaff, update: ({ session, item }) => permissions.canManageStaff({ session }) || session?.itemId === item.id } }),
    customer: (0, import_fields.relationship)({ ref: "Customer.user", ...commandOnly }),
    accountContacts: (0, import_fields.relationship)({ ref: "AccountContact.user", many: true, ...commandOnly }),
    isActive: (0, import_fields.checkbox)({ defaultValue: true, access: staffOnly })
  }
});

// features/keystone/models/Role.ts
var import_core2 = require("@keystone-6/core");
var import_access3 = require("@keystone-6/core/access");
var import_fields2 = require("@keystone-6/core/fields");
var can = (description) => (0, import_fields2.checkbox)({ defaultValue: false, ...description ? { ui: { description } } : {} });
var Role = (0, import_core2.list)({
  access: {
    operation: {
      ...(0, import_access3.allOperations)(permissions.canManageRoles),
      // Session data reads the caller's own role with sudo, so a customer needs no read access here.
      query: (args) => isSignedIn(args) && (permissions.canAccessDashboard(args) || permissions.canManageRoles(args))
    }
  },
  ui: {
    hideCreate: (args) => !permissions.canManageRoles(args),
    hideDelete: (args) => !permissions.canManageRoles(args),
    listView: { initialColumns: ["name", "assignedTo"] },
    itemView: { defaultFieldMode: (args) => permissions.canManageRoles(args) ? "edit" : "read" }
  },
  fields: {
    name: (0, import_fields2.text)({ validation: { isRequired: true } }),
    canSeeOtherPeople: can(),
    canEditOtherPeople: can(),
    canManagePeople: can(),
    canManageRoles: can(),
    canAccessDashboard: can(),
    canManageOrders: can("Take in, amend, detail, mark ready, release."),
    canTakePayments: can(),
    canApproveMoney: can("Overrides, discounts above the limit, voids, refunds, release unpaid, claim settlement, credit adjustments."),
    canWorkPlant: can("Scan, assemble, send back, transfers, outsource."),
    canDrive: can("Driver pages and stop commands."),
    canManageDelivery: can("Routes, slots, dispatch."),
    canManageCatalog: can("Products, prices, upcharges, promo codes."),
    canManageCustomers: can(),
    canManageAccounts: can("Business accounts and invoices."),
    canManageIssues: can("Claims."),
    canCloseDay: can(),
    canViewReports: can(),
    canManageSettings: can(),
    canManageUsers: can(),
    assignedTo: (0, import_fields2.relationship)({ ref: "User.role", many: true, ui: { itemView: { fieldMode: "read" } } })
  }
});

// features/keystone/models/OAuthApp.ts
var import_core3 = require("@keystone-6/core");
var import_fields4 = require("@keystone-6/core/fields");

// features/keystone/models/trackingFields.ts
var import_fields3 = require("@keystone-6/core/fields");
var trackingFields = {
  createdAt: (0, import_fields3.timestamp)({
    access: { read: () => true, create: () => false, update: () => false },
    validation: { isRequired: true },
    defaultValue: { kind: "now" },
    ui: {
      createView: { fieldMode: "hidden" },
      itemView: { fieldMode: "read" }
    }
  }),
  updatedAt: (0, import_fields3.timestamp)({
    access: { read: () => true, create: () => false, update: () => false },
    db: { updatedAt: true },
    validation: { isRequired: true },
    defaultValue: { kind: "now" },
    ui: {
      createView: { fieldMode: "hidden" },
      itemView: { fieldMode: "read" }
    }
  })
};

// features/keystone/mcp-oauth/core.ts
var import_node_crypto = __toESM(require("node:crypto"));
var MCP_SCOPES = ["mcp:read", "mcp:write"];
var MCP_ACCESS_PREFIX = "mcp_at_";
var ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
var REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
var AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1e3;
var CONSENT_TICKET_TTL_MS = 10 * 60 * 1e3;
function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters long");
  return value;
}
function randomToken(prefix, bytes = 32) {
  return `${prefix}${import_node_crypto.default.randomBytes(bytes).toString("base64url")}`;
}
function digestToken(token, purpose = "mcp-oauth-token") {
  return import_node_crypto.default.createHmac("sha256", secret()).update(`${purpose}\0${token}`, "utf8").digest("hex");
}
function bearerToken(header) {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== "string") return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(value);
  return match ? match[1] : null;
}
function isMcpAccessToken(token) {
  return typeof token === "string" && token.startsWith(MCP_ACCESS_PREFIX) && token.length > MCP_ACCESS_PREFIX.length;
}
function storedScopes(value) {
  return Array.isArray(value) ? MCP_SCOPES.filter((scope) => value.includes(scope)) : [];
}

// features/keystone/models/OAuthApp.ts
var OAuthApp = (0, import_core3.list)({
  access: {
    operation: {
      query: permissions.canManagePeople,
      create: permissions.canManagePeople,
      update: permissions.canManagePeople,
      delete: permissions.canManagePeople
    }
  },
  fields: {
    name: (0, import_fields4.text)({
      validation: {
        isRequired: true
      }
    }),
    clientId: (0, import_fields4.text)({
      isIndexed: "unique",
      hooks: {
        resolveInput: ({ operation, resolvedData }) => {
          if (operation === "create" && !resolvedData.clientId) {
            return randomToken("mcp_cl_", 18);
          }
          return resolvedData.clientId;
        }
      },
      ui: {
        createView: { fieldMode: "hidden" },
        itemView: { fieldMode: "read" },
        description: "Auto-generated unique identifier for your application."
      }
    }),
    clientSecret: (0, import_fields4.text)({
      access: {
        read: () => false
      },
      hooks: {
        resolveInput: ({ resolvedData }) => {
          if (resolvedData.clientSecret) {
            return digestToken(resolvedData.clientSecret, "oauth-client-secret");
          }
          return void 0;
        }
      },
      ui: {
        createView: { fieldMode: "hidden" },
        itemView: { fieldMode: "hidden" },
        description: "Stored only as a digest. Public MCP clients have no secret."
      }
    }),
    tokenEndpointAuthMethod: (0, import_fields4.select)({
      options: [
        { label: "Client secret (POST)", value: "client_secret_post" },
        { label: "Client secret (Basic)", value: "client_secret_basic" },
        { label: "None (public PKCE client)", value: "none" }
      ],
      defaultValue: "client_secret_post",
      ui: {
        description: "How the app authenticates at the token endpoint. MCP clients are public (none)."
      }
    }),
    redirectUris: (0, import_fields4.json)({
      defaultValue: [],
      ui: {
        description: "Array of allowed redirect URIs for OAuth callbacks"
      }
    }),
    scopes: (0, import_fields4.json)({
      defaultValue: [...MCP_SCOPES],
      ui: {
        description: "Array of allowed OAuth scopes. MCP scopes only narrow the signed-in user's own access."
      }
    }),
    webhookUrl: (0, import_fields4.text)({
      ui: {
        description: "URL to receive webhook notifications"
      }
    }),
    status: (0, import_fields4.select)({
      options: [
        { label: "Active", value: "active" },
        { label: "Suspended", value: "suspended" },
        { label: "Pending", value: "pending" }
      ],
      defaultValue: "active"
    }),
    installUrl: (0, import_fields4.text)({
      ui: {
        description: "URL where users can install this app"
      }
    }),
    uninstallUrl: (0, import_fields4.text)({
      ui: {
        description: "URL to handle app uninstallation"
      }
    }),
    description: (0, import_fields4.text)({
      ui: {
        displayMode: "textarea"
      }
    }),
    metadata: (0, import_fields4.json)({
      defaultValue: {},
      ui: {
        description: "Additional app-specific configuration and settings"
      }
    }),
    developerEmail: (0, import_fields4.text)(),
    privacyPolicyUrl: (0, import_fields4.text)(),
    termsOfServiceUrl: (0, import_fields4.text)(),
    supportUrl: (0, import_fields4.text)(),
    ...trackingFields
  },
  ui: {
    labelField: "name",
    listView: {
      initialColumns: ["name", "clientId", "status", "createdAt"]
    }
  }
});

// features/keystone/models/OAuthToken.ts
var import_core5 = require("@keystone-6/core");
var import_fields5 = require("@keystone-6/core/fields");
var digestTokenInput = {
  resolveInput: ({ resolvedData, fieldKey }) => resolvedData[fieldKey] ? digestToken(resolvedData[fieldKey]) : resolvedData[fieldKey]
};
var OAuthToken = (0, import_core5.list)({
  access: {
    operation: {
      query: permissions.canManagePeople,
      create: permissions.canManagePeople,
      update: permissions.canManagePeople,
      delete: permissions.canManagePeople
    }
  },
  fields: {
    tokenType: (0, import_fields5.select)({
      options: [
        { label: "Authorization Code", value: "authorization_code" },
        { label: "Access Token", value: "access_token" },
        { label: "Refresh Token", value: "refresh_token" }
      ],
      validation: {
        isRequired: true
      }
    }),
    token: (0, import_fields5.text)({
      access: { read: () => false },
      validation: {
        isRequired: true
      },
      isIndexed: "unique",
      hooks: digestTokenInput
    }),
    clientId: (0, import_fields5.text)({
      validation: {
        isRequired: true
      },
      isIndexed: true
    }),
    user: (0, import_fields5.relationship)({
      ref: "User",
      ui: {
        description: "The user who authorized this token"
      }
    }),
    scopes: (0, import_fields5.json)({
      defaultValue: [],
      ui: {
        description: "Array of granted scopes"
      }
    }),
    redirectUri: (0, import_fields5.text)({
      ui: {
        description: "The redirect URI used during authorization"
      }
    }),
    resource: (0, import_fields5.text)({
      ui: {
        description: "The MCP endpoint (RFC 8707 resource) this grant is for"
      }
    }),
    expiresAt: (0, import_fields5.timestamp)({
      ui: {
        description: "When this token expires"
      }
    }),
    isRevoked: (0, import_fields5.select)({
      options: [
        { label: "Active", value: "false" },
        { label: "Revoked", value: "true" }
      ],
      defaultValue: "false"
    }),
    authorizationCode: (0, import_fields5.text)({
      access: { read: () => false },
      hooks: digestTokenInput,
      ui: {
        description: "The authorization code that was exchanged for this token (for access tokens)"
      }
    }),
    refreshToken: (0, import_fields5.text)({
      access: { read: () => false },
      hooks: digestTokenInput,
      ui: {
        description: "Associated refresh token (for access tokens)"
      }
    }),
    accessToken: (0, import_fields5.text)({
      access: { read: () => false },
      hooks: digestTokenInput,
      ui: {
        description: "Associated access token (for refresh tokens)"
      }
    }),
    state: (0, import_fields5.text)({
      ui: {
        description: "OAuth state parameter for CSRF protection"
      }
    }),
    codeChallenge: (0, import_fields5.text)({
      ui: {
        description: "PKCE code challenge"
      }
    }),
    codeChallengeMethod: (0, import_fields5.select)({
      options: [
        { label: "Plain", value: "plain" },
        { label: "SHA256", value: "S256" }
      ],
      ui: {
        description: "PKCE code challenge method"
      }
    }),
    ...trackingFields
  },
  ui: {
    labelField: "clientId",
    listView: {
      initialColumns: ["tokenType", "clientId", "user", "scopes", "expiresAt", "isRevoked"]
    }
  }
});

// features/keystone/models/business.ts
var import_core7 = require("@keystone-6/core");
var import_fields7 = require("@keystone-6/core/fields");

// features/keystone/models/fields.ts
var import_fields6 = require("@keystone-6/core/fields");
var no = () => false;
var fieldKit = {
  /** Written only by the named commands; shown read-only in the dashboard. */
  get commandOnly() {
    return {
      access: { create: no, update: no },
      ui: { createView: { fieldMode: "hidden" }, itemView: { fieldMode: "read" } }
    };
  },
  /** Never readable or writable through the generic API. */
  get secret() {
    return {
      access: { read: no, create: no, update: no },
      ui: { itemView: { fieldMode: "hidden" }, createView: { fieldMode: "hidden" }, listView: { fieldMode: "hidden" } }
    };
  }
};
var label = (value) => value.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
var options = (values) => values.map((value) => ({ label: label(value), value }));
var choice = (values, defaultValue, extra = {}) => (0, import_fields6.select)({ type: "string", options: options(values), defaultValue, validation: { isRequired: true }, ...extra });
var amount = (extra = {}) => (0, import_fields6.integer)({ defaultValue: 0, validation: { isRequired: true }, ...extra });
var count = (defaultValue = 0, extra = {}) => (0, import_fields6.integer)({ defaultValue, validation: { isRequired: true, min: 0 }, ...extra });
var flag2 = (defaultValue = false, extra = {}) => (0, import_fields6.checkbox)({ defaultValue, ...extra });
var at = (extra = {}) => (0, import_fields6.timestamp)({ defaultValue: { kind: "now" }, validation: { isRequired: true }, isIndexed: true, ...extra });
var name = (extra = {}) => (0, import_fields6.text)({ validation: { isRequired: true }, ...extra });
var longText = (extra = {}) => (0, import_fields6.text)({ ui: { displayMode: "textarea" }, ...extra });
function requiredRelation(ref, extra = {}) {
  return (0, import_fields6.relationship)({
    ref,
    db: { foreignKey: true, extendPrismaSchema: (schema) => schema.replaceAll("?", "") },
    ...extra
  });
}
var prismaExtras = (...lines) => ({
  extendPrismaSchema: (schema) => schema.replace(/\n}\s*$/, `
${lines.map((line) => `  ${line}`).join("\n")}
}`)
});
var readOnlyUi = { hideCreate: true, hideDelete: true, itemView: { defaultFieldMode: "read" } };
function configList(perm, opts = {}) {
  return {
    operation: { query: opts.query ?? permissions.canAccessDashboard, create: perm, update: perm, delete: opts.delete === false ? no : perm }
  };
}
function commandList(perm = permissions.canAccessDashboard, filter) {
  return {
    operation: { query: perm, create: no, update: no, delete: no },
    ...filter ? { filter: { query: filter } } : {}
  };
}
var commandUi = (extra = {}) => ({ ...readOnlyUi, ...extra });
var serverOnly = { access: { operation: { query: no, create: no, update: no, delete: no } }, ui: { isHidden: true } };
function atMyLocations(...fields) {
  return ({ session }) => {
    const ids = sessionLocationIds(session);
    if (!ids.length) return true;
    return { OR: fields.map((field) => ({ [field]: { id: { in: ids } } })) };
  };
}
var userRef = (extra = {}) => (0, import_fields6.relationship)({ ref: "User", ...extra });

// features/keystone/models/business.ts
var DEFAULT_UNCLAIMED_NOTICE = "Items not collected within 90 days of the ready date may be disposed of as the law allows.";
var DEFAULT_TENDERS = ["cash", "check", "card_external", "bank_transfer"];
var WEEK_HOURS = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, day === 0 ? null : { open: "07:00", close: "19:00" }]));
var StoreSettings = (0, import_core7.list)({
  isSingleton: true,
  graphql: { plural: "StoreSettingsItems" },
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canManageSettings, update: permissions.canManageSettings, delete: no } },
  ui: { labelField: "name", hideDelete: true },
  fields: {
    // Identity
    name: (0, import_fields7.text)({ defaultValue: "" }),
    tagline: (0, import_fields7.text)(),
    logo: (0, import_fields7.image)({ storage: "dc_images" }),
    phone: (0, import_fields7.text)(),
    email: (0, import_fields7.text)(),
    website: (0, import_fields7.text)(),
    currencyCode: (0, import_fields7.text)({ defaultValue: "USD", validation: { isRequired: true, match: { regex: /^[A-Z]{3}$/, explanation: "Use a three-letter currency code, e.g. USD." } } }),
    locale: (0, import_fields7.text)({ defaultValue: "en-US", validation: { isRequired: true } }),
    timezone: (0, import_fields7.text)({ defaultValue: "America/New_York", validation: { isRequired: true } }),
    countryCode: (0, import_fields7.text)({ defaultValue: "US", validation: { isRequired: true } }),
    weightUnit: choice(["lb", "kg"], "lb"),
    setupCompletedAt: (0, import_fields7.text)({ ...fieldKit.commandOnly, ui: { ...fieldKit.commandOnly.ui, description: "When onboarding finished (ISO time). Empty until then." } }),
    // Tracking
    trackingLevel: choice(["order", "garment"], "order", { ui: { description: "order: pieces are counted. garment: every piece is scanned through the plant." } }),
    quickDropEnabled: flag2(true),
    autoReadyWhenAssembled: flag2(true),
    promptRackOnReady: flag2(true),
    promptBagCountOnReady: flag2(true),
    ticketStartNumber: (0, import_fields7.integer)({ defaultValue: 10001, validation: { isRequired: true, min: 1 } }),
    tagLabelSize: choice(["40x60mm", "95x25mm", "a4_sheet"], "40x60mm"),
    // Turnaround
    standardTurnaroundDays: count(3),
    cutoffTime: (0, import_fields7.text)({ defaultValue: "10:00", validation: { isRequired: true, match: { regex: /^([01]\d|2[0-3]):[0-5]\d$/, explanation: "Use 24-hour time, e.g. 10:00." } } }),
    expressTurnaroundHours: count(24),
    turnaroundSkipWeekdays: (0, import_fields7.json)({ defaultValue: [0] }),
    capacityExtraDays: count(0),
    // Pricing
    expressSurchargePct: count(50),
    overrideLimitPct: count(20),
    counterMinimumAmount: amount({ validation: { isRequired: true, min: 0 } }),
    deliveryMinimumAmount: amount({ defaultValue: 3e3, validation: { isRequired: true, min: 0 } }),
    lockerMinimumAmount: amount({ validation: { isRequired: true, min: 0 } }),
    expressMinimumAmount: amount({ validation: { isRequired: true, min: 0 } }),
    firstOrderDiscountPct: (0, import_fields7.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 } }),
    requireApprovalOverEstimatePct: (0, import_fields7.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0 }, ui: { description: "0 = off. Otherwise an order whose detailed total exceeds the estimate by this percent waits for the customer." } }),
    pricesIncludeTax: flag2(false),
    taxDeliveryFee: flag2(false),
    taxExpressFee: flag2(false),
    cashRounding: choice(["none", "0.05", "0.10"], "none"),
    cashRoundingScope: choice(["cash_only", "all"], "cash_only"),
    // Payment
    counterPaymentTiming: choice(["at_pickup", "at_dropoff"], "at_pickup"),
    autoChargeOnReady: choice(["never", "delivery_only", "all"], "delivery_only"),
    requireCardForPickup: flag2(true, { ui: { description: "Applies only while a card provider is connected." } }),
    requirePaymentBeforeLockerCode: flag2(true),
    chargeRetryDays: (0, import_fields7.json)({ defaultValue: [1, 4, 9] }),
    tipsEnabled: flag2(false),
    tipPresetsPct: (0, import_fields7.json)({ defaultValue: [10, 15, 20] }),
    acceptedTenders: (0, import_fields7.json)({ defaultValue: DEFAULT_TENDERS }),
    // Delivery
    deliveryEnabled: flag2(false),
    deliveryFeeAmount: amount({ validation: { isRequired: true, min: 0 } }),
    deliveryFeeFreeOverAmount: amount({ validation: { isRequired: true, min: 0 } }),
    excludeDeliveryFeeFromDiscount: flag2(true),
    nothingOutFeeAmount: amount({ validation: { isRequired: true, min: 0 } }),
    pickupLeadHours: count(12),
    pickupDaysShown: count(14),
    minHoursPickupToDelivery: count(48),
    customerCancelCutoffHours: count(2),
    customerRescheduleCutoffHours: count(2),
    customerPicksDeliverySlot: flag2(true),
    lockersEnabled: flag2(false),
    // Unclaimed
    pickupReminderDays: (0, import_fields7.json)({ defaultValue: [3, 10, 30, 60] }),
    unclaimedAfterDays: count(90),
    unclaimedNoticeText: longText({ defaultValue: DEFAULT_UNCLAIMED_NOTICE }),
    // Ticket
    ticketFooterText: longText(),
    termsText: longText(),
    claimPolicyText: longText(),
    // Storefront
    heroHeadline: (0, import_fields7.text)(),
    heroSubhead: (0, import_fields7.text)(),
    showPricesPublicly: flag2(true),
    servicesBlurb: longText(),
    hours: (0, import_fields7.json)({ defaultValue: WEEK_HOURS }),
    ...trackingFields
  }
});
var Location = (0, import_core7.list)({
  access: configList(permissions.canManageSettings, { delete: false }),
  ui: { labelField: "name", hideDelete: true, listView: { initialColumns: ["name", "code", "kind", "city", "isActive"] } },
  fields: {
    name: name(),
    code: (0, import_fields7.text)({ isIndexed: "unique", validation: { isRequired: true, match: { regex: /^[A-Z]{2,4}$/, explanation: "Two to four capital letters; printed on tags." } } }),
    kind: choice(["store", "plant", "store_and_plant", "drop_store"], "store_and_plant"),
    address1: (0, import_fields7.text)(),
    address2: (0, import_fields7.text)(),
    city: (0, import_fields7.text)(),
    region: (0, import_fields7.text)(),
    postalCode: (0, import_fields7.text)(),
    phone: (0, import_fields7.text)(),
    hours: (0, import_fields7.json)({ defaultValue: WEEK_HOURS }),
    taxRateBps: (0, import_fields7.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 5e3 }, ui: { description: "Basis points: 825 = 8.25%." } }),
    taxName: (0, import_fields7.text)({ defaultValue: "Sales tax" }),
    processingLocation: (0, import_fields7.relationship)({ ref: "Location.servedLocations", ui: { description: "The plant that cleans this store's work. Empty = itself." } }),
    servedLocations: (0, import_fields7.relationship)({ ref: "Location.processingLocation", many: true, ui: { itemView: { fieldMode: "read" }, createView: { fieldMode: "hidden" } } }),
    assemblySlotCount: count(60),
    assemblyPiecesPerSlot: (0, import_fields7.integer)({ defaultValue: 5, validation: { isRequired: true, min: 1 } }),
    isActive: flag2(true),
    staff: (0, import_fields7.relationship)({ ref: "User.locations", many: true }),
    rackLocations: (0, import_fields7.relationship)({ ref: "RackLocation.location", many: true, ...fieldKit.commandOnly }),
    assemblySlots: (0, import_fields7.relationship)({ ref: "AssemblySlot.location", many: true, ...fieldKit.commandOnly }),
    closedDates: (0, import_fields7.relationship)({ ref: "ClosedDate.location", many: true, ...fieldKit.commandOnly }),
    ...trackingFields
  }
});
var ClosedDate = (0, import_core7.list)({
  access: configList(permissions.canManageSettings),
  ui: { labelField: "note", listView: { initialColumns: ["date", "location", "note"] } },
  fields: {
    date: (0, import_fields7.calendarDay)({ isIndexed: true, validation: { isRequired: true } }),
    location: (0, import_fields7.relationship)({ ref: "Location.closedDates", ui: { description: "Empty = every location." } }),
    note: (0, import_fields7.text)(),
    ...trackingFields
  }
});
var RackLocation = (0, import_core7.list)({
  db: prismaExtras("@@unique([locationId, label])"),
  access: configList(permissions.canManageSettings),
  ui: { labelField: "label", listView: { initialColumns: ["label", "kind", "location"] } },
  fields: {
    location: requiredRelation("Location.rackLocations"),
    label: name(),
    kind: choice(["conveyor", "rack", "shelf"], "rack"),
    ...trackingFields
  }
});
var AssemblySlot = (0, import_core7.list)({
  db: prismaExtras("@@unique([locationId, number])"),
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: "number", listView: { initialColumns: ["number", "location", "status", "pieceCount", "order"] } }),
  fields: {
    location: requiredRelation("Location.assemblySlots"),
    number: (0, import_fields7.integer)({ validation: { isRequired: true, min: 1 } }),
    order: (0, import_fields7.relationship)({ ref: "Order.assemblySlots" }),
    pieceCount: count(0),
    status: choice(["empty", "filling", "complete"], "empty"),
    garments: (0, import_fields7.relationship)({ ref: "Garment.assemblySlot", many: true }),
    ...trackingFields
  }
});
var Counter = (0, import_core7.list)({
  ...serverOnly,
  fields: {
    name: (0, import_fields7.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    value: (0, import_fields7.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    ...trackingFields
  }
});

// features/keystone/models/catalog.ts
var import_core8 = require("@keystone-6/core");
var import_fields9 = require("@keystone-6/core/fields");
var catalog = configList(permissions.canManageCatalog);
var SECTION_KINDS = ["dry_clean", "laundry", "wash_fold", "press_only", "household", "alteration", "specialty", "retail"];
var NOTE_GROUPS = ["color", "stain", "damage", "pattern", "material", "brand"];
var PREFERENCE_GROUPS = ["starch", "shirt_finish", "crease", "detergent", "scent", "softener", "wash_temp", "dry_heat"];
var ServiceSection = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "name", listView: { initialColumns: ["name", "kind", "sortOrder", "taxable", "isActive"] } },
  fields: {
    name: name(),
    slug: (0, import_fields9.text)({ isIndexed: "unique", validation: { isRequired: true, match: { regex: /^[a-z0-9-]+$/, explanation: "Lower-case letters, digits and dashes." } } }),
    kind: choice(SECTION_KINDS, "dry_clean"),
    color: (0, import_fields9.text)(),
    sortOrder: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    taxable: flag2(true),
    isActive: flag2(true),
    showOnStorefront: flag2(true),
    products: (0, import_fields9.relationship)({ ref: "Product.section", many: true }),
    upcharges: (0, import_fields9.relationship)({ ref: "Upcharge.sections", many: true }),
    ...trackingFields
  }
});
var Product = (0, import_core8.list)({
  db: prismaExtras("@@index([sectionId, sortOrder])"),
  access: catalog,
  ui: { labelField: "name", listView: { initialColumns: ["name", "section", "pricingKind", "piecesPerUnit", "isActive"] } },
  fields: {
    name: name(),
    section: requiredRelation("ServiceSection.products"),
    pricingKind: choice(["piece", "weight", "quoted"], "piece"),
    piecesPerUnit: (0, import_fields9.integer)({ defaultValue: 1, validation: { isRequired: true, min: 1, max: 20 }, ui: { description: "2 for a two-piece suit." } }),
    minimumWeightGrams: count(0, { ui: { description: "Weight products: the least weight charged, in grams." } }),
    taxable: choice(["inherit", "yes", "no"], "inherit"),
    requiresReleaseForm: (0, import_fields9.relationship)({ ref: "ReleaseForm.products" }),
    turnaroundDaysOverride: (0, import_fields9.integer)({ validation: { min: 0 } }),
    isOutsourcedByDefault: flag2(false),
    defaultVendor: (0, import_fields9.relationship)({ ref: "OutsourceVendor.products" }),
    lifeExpectancyYears: (0, import_fields9.integer)({ validation: { min: 1 }, ui: { description: "A starting point for claim valuations." } }),
    sortOrder: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag2(true),
    showOnStorefront: flag2(true),
    icon: (0, import_fields9.text)(),
    entries: (0, import_fields9.relationship)({ ref: "PriceListEntry.product", many: true }),
    upcharges: (0, import_fields9.relationship)({ ref: "Upcharge.products", many: true }),
    ...trackingFields
  }
});
var PriceList = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "name", listView: { initialColumns: ["name", "isDefaultCounter", "isDefaultDelivery", "isActive"] } },
  hooks: {
    // Exactly one default of each kind: choosing a new one clears the old one.
    afterOperation: async ({ operation, item, context }) => {
      if (operation === "delete" || !item) return;
      const row = item;
      if (row.isDefaultCounter) await context.prisma.priceList.updateMany({ where: { id: { not: row.id }, isDefaultCounter: true }, data: { isDefaultCounter: false } });
      if (row.isDefaultDelivery) await context.prisma.priceList.updateMany({ where: { id: { not: row.id }, isDefaultDelivery: true }, data: { isDefaultDelivery: false } });
    },
    validate: {
      delete: async ({ item, addValidationError }) => {
        const row = item;
        if (row.isDefaultCounter || row.isDefaultDelivery) addValidationError("Choose another default price list before deleting this one.");
      },
      update: async ({ item, resolvedData, addValidationError }) => {
        const row = item;
        if (row.isDefaultCounter && resolvedData.isDefaultCounter === false || row.isDefaultDelivery && resolvedData.isDefaultDelivery === false) addValidationError("There must always be a default price list. Mark another list as the default instead.");
        if ((row.isDefaultCounter || row.isDefaultDelivery) && resolvedData.isActive === false) addValidationError("A default price list cannot be switched off.");
      }
    }
  },
  fields: {
    name: name(),
    isDefaultCounter: flag2(false),
    isDefaultDelivery: flag2(false),
    isActive: flag2(true),
    entries: (0, import_fields9.relationship)({ ref: "PriceListEntry.priceList", many: true }),
    ...trackingFields
  }
});
var PriceListEntry = (0, import_core8.list)({
  db: prismaExtras("@@unique([priceListId, productId])"),
  access: catalog,
  ui: { labelField: "price", listView: { initialColumns: ["product", "priceList", "price", "expressPrice"] } },
  fields: {
    priceList: requiredRelation("PriceList.entries"),
    product: requiredRelation("Product.entries"),
    price: amount({ validation: { isRequired: true, min: 0 }, ui: { description: "Minor units. Per piece, or per weight unit for weight products." } }),
    expressPrice: (0, import_fields9.integer)({ validation: { min: 0 } }),
    ...trackingFields
  }
});
var Upcharge = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "name", listView: { initialColumns: ["name", "kind", "amount", "percentBps", "isActive"] } },
  fields: {
    name: name(),
    kind: choice(["amount", "percent"], "amount"),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    percentBps: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 1e5 } }),
    sections: (0, import_fields9.relationship)({ ref: "ServiceSection.upcharges", many: true, ui: { description: "Empty = every section." } }),
    products: (0, import_fields9.relationship)({ ref: "Product.upcharges", many: true, ui: { description: "Empty = every product in the sections." } }),
    taxable: flag2(true),
    sortOrder: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag2(true),
    ...trackingFields
  }
});
var ItemNoteOption = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "label", listView: { initialColumns: ["group", "label", "sortOrder", "isActive"] } },
  fields: {
    group: choice(NOTE_GROUPS, "color"),
    label: name(),
    sortOrder: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag2(true),
    ...trackingFields
  }
});
var PreferenceOption = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "label", listView: { initialColumns: ["group", "label", "isDefault", "sortOrder"] } },
  fields: {
    group: choice(PREFERENCE_GROUPS, "starch"),
    label: name(),
    isDefault: flag2(false),
    sortOrder: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag2(true),
    ...trackingFields
  }
});
var ReleaseForm = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "title" },
  fields: {
    title: name(),
    text: longText({ validation: { isRequired: true } }),
    requiresSignature: flag2(false),
    products: (0, import_fields9.relationship)({ ref: "Product.requiresReleaseForm", many: true }),
    ...trackingFields
  }
});
var PromoCode = (0, import_core8.list)({
  access: catalog,
  ui: { labelField: "code", listView: { initialColumns: ["code", "kind", "percentBps", "amount", "usedCount", "isActive"] } },
  hooks: {
    resolveInput: ({ resolvedData }) => typeof resolvedData.code === "string" ? { ...resolvedData, code: resolvedData.code.trim().toUpperCase() } : resolvedData
  },
  fields: {
    code: (0, import_fields9.text)({ isIndexed: "unique", validation: { isRequired: true, match: { regex: /^[A-Za-z0-9-]{2,32}$/, explanation: "Letters, digits and dashes, 2 to 32 characters." } } }),
    kind: choice(["percent", "amount"], "percent"),
    percentBps: (0, import_fields9.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 1e4 } }),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    minimumSubtotalAmount: amount({ validation: { isRequired: true, min: 0 } }),
    startsAt: (0, import_fields9.timestamp)(),
    endsAt: (0, import_fields9.timestamp)(),
    maxUses: (0, import_fields9.integer)({ validation: { min: 1 } }),
    usedCount: count(0, fieldKit.commandOnly),
    firstOrderOnly: flag2(false),
    oncePerCustomer: flag2(true),
    isActive: flag2(true),
    ...trackingFields
  }
});

// features/keystone/models/people.ts
var import_core9 = require("@keystone-6/core");
var import_fields11 = require("@keystone-6/core/fields");
var import_node_crypto2 = require("node:crypto");
var newPublicToken = () => (0, import_node_crypto2.randomBytes)(24).toString("base64url");
function normalisePhone(value, countryCode = "US") {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (raw.startsWith("+")) return `+${digits}`;
  if (digits.length === 10 && (countryCode === "US" || countryCode === "CA")) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1") && (countryCode === "US" || countryCode === "CA")) return `+${digits}`;
  return `+${digits}`;
}
var many = (ref) => (0, import_fields11.relationship)({ ref, many: true, ...fieldKit.commandOnly });
var Customer = (0, import_core9.list)({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canEditCustomers, update: permissions.canEditCustomers, delete: no } },
  hooks: {
    // The dashboard's customer form saves through generic CRUD, so the derived fields are kept here.
    resolveInput: ({ operation, resolvedData }) => {
      const data = { ...resolvedData };
      if (typeof data.phone === "string") {
        data.phone = normalisePhone(data.phone);
        data.phoneLast4 = data.phone.replace(/\D/g, "").slice(-4);
      }
      if (typeof data.email === "string") data.email = data.email.trim().toLowerCase();
      if (operation === "create" && !data.publicToken) data.publicToken = newPublicToken();
      return data;
    }
  },
  ui: { labelField: "lastName", hideDelete: true, listView: { initialColumns: ["firstName", "lastName", "phone", "email", "orderCount", "creditBalanceAmount"] } },
  fields: {
    firstName: name(),
    lastName: (0, import_fields11.text)(),
    phone: (0, import_fields11.text)({ isIndexed: true, ui: { description: "Stored in E.164 form, e.g. +12125550123." } }),
    email: (0, import_fields11.text)({ isIndexed: true }),
    phoneLast4: (0, import_fields11.text)({ isIndexed: true, ...fieldKit.commandOnly }),
    user: (0, import_fields11.relationship)({ ref: "User.customer", ...fieldKit.commandOnly }),
    homeLocation: (0, import_fields11.relationship)({ ref: "Location" }),
    priceList: (0, import_fields11.relationship)({ ref: "PriceList" }),
    standingDiscountBps: (0, import_fields11.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 1e4 }, access: { create: permissions.canApproveMoney, update: permissions.canApproveMoney } }),
    taxExempt: flag2(false, { access: { create: permissions.canApproveMoney, update: permissions.canApproveMoney } }),
    taxExemptNote: (0, import_fields11.text)(),
    preferences: (0, import_fields11.json)({ defaultValue: {} }),
    notes: longText(),
    alertNote: (0, import_fields11.text)({ ui: { description: "Shown at the counter whenever this customer is opened." } }),
    businessAccount: (0, import_fields11.relationship)({ ref: "BusinessAccount.customers" }),
    route: (0, import_fields11.relationship)({ ref: "Route.customers" }),
    addresses: (0, import_fields11.relationship)({ ref: "CustomerAddress.customer", many: true }),
    smsOptIn: flag2(true),
    emailOptIn: flag2(true),
    marketingOptIn: flag2(false),
    creditBalanceAmount: amount(fieldKit.commandOnly),
    orderCount: count(0, fieldKit.commandOnly),
    lifetimeSpendAmount: amount(fieldKit.commandOnly),
    lastOrderAt: (0, import_fields11.timestamp)(fieldKit.commandOnly),
    stripeCustomerId: (0, import_fields11.text)(fieldKit.secret),
    publicToken: (0, import_fields11.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    mergedInto: (0, import_fields11.relationship)({ ref: "Customer", ...fieldKit.commandOnly }),
    isActive: flag2(true),
    orders: many("Order.customer"),
    savedCards: many("SavedCard.customer"),
    creditEntries: many("CreditEntry.customer"),
    recurringPickups: many("RecurringPickup.customer"),
    ...trackingFields
  }
});
var CustomerAddress = (0, import_core9.list)({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canEditCustomers, update: permissions.canEditCustomers, delete: permissions.canEditCustomers } },
  ui: { labelField: "address1", listView: { initialColumns: ["customer", "label", "address1", "city", "postalCode", "isDefault"] } },
  fields: {
    customer: requiredRelation("Customer.addresses"),
    label: (0, import_fields11.text)(),
    address1: name(),
    address2: (0, import_fields11.text)(),
    city: (0, import_fields11.text)(),
    region: (0, import_fields11.text)(),
    postalCode: (0, import_fields11.text)({ isIndexed: true }),
    instructions: longText(),
    leaveAtDoorOk: flag2(false),
    isDefault: flag2(false),
    ...trackingFields
  }
});
var BusinessAccount = (0, import_core9.list)({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canManageAccounts, update: permissions.canManageAccounts, delete: no } },
  hooks: {
    resolveInput: async ({ operation, resolvedData, context }) => {
      if (operation !== "create" || resolvedData.accountNumber) return resolvedData;
      const counter = await context.prisma.counter.upsert({ where: { name: "account" }, create: { name: "account", value: 1001 }, update: { value: { increment: 1 } } });
      return { ...resolvedData, accountNumber: `A${counter.value}` };
    }
  },
  ui: { labelField: "name", hideDelete: true, listView: { initialColumns: ["name", "accountNumber", "kind", "billingCycle", "balanceAmount", "status"] } },
  fields: {
    name: name(),
    accountNumber: (0, import_fields11.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.commandOnly }),
    kind: choice(["hotel", "restaurant", "office", "drop_store", "other"], "other"),
    billingEmail: (0, import_fields11.text)(),
    billingAddress1: (0, import_fields11.text)(),
    billingAddress2: (0, import_fields11.text)(),
    billingCity: (0, import_fields11.text)(),
    billingRegion: (0, import_fields11.text)(),
    billingPostalCode: (0, import_fields11.text)(),
    priceList: (0, import_fields11.relationship)({ ref: "PriceList" }),
    discountBps: (0, import_fields11.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 1e4 } }),
    taxExempt: flag2(false),
    taxExemptNote: (0, import_fields11.text)(),
    billingCycle: choice(["per_order", "weekly", "biweekly", "monthly"], "monthly"),
    termsDays: count(15),
    invoiceDateBasis: choice(["ready", "created", "completed"], "ready"),
    creditLimitAmount: amount({ validation: { isRequired: true, min: 0 }, ui: { description: "0 = no limit." } }),
    autoChargeCard: flag2(false),
    requireReference: flag2(false),
    referenceLabel: (0, import_fields11.text)({ defaultValue: "Room" }),
    status: choice(["active", "on_hold", "closed"], "active"),
    balanceAmount: amount(fieldKit.commandOnly),
    lastStatementThrough: (0, import_fields11.timestamp)(fieldKit.commandOnly),
    stripeCustomerId: (0, import_fields11.text)(fieldKit.secret),
    customers: (0, import_fields11.relationship)({ ref: "Customer.businessAccount", many: true }),
    contacts: (0, import_fields11.relationship)({ ref: "AccountContact.account", many: true }),
    invoices: many("Invoice.businessAccount"),
    orders: many("Order.businessAccount"),
    savedCards: many("SavedCard.businessAccount"),
    notes: longText(),
    ...trackingFields
  }
});
var AccountContact = (0, import_core9.list)({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canManageAccounts, update: permissions.canManageAccounts, delete: permissions.canManageAccounts } },
  hooks: {
    resolveInput: ({ operation, resolvedData }) => {
      const data = { ...resolvedData };
      if (typeof data.email === "string") data.email = data.email.trim().toLowerCase();
      if (operation === "create" && !data.publicToken) data.publicToken = newPublicToken();
      return data;
    }
  },
  ui: { labelField: "name", listView: { initialColumns: ["name", "account", "email", "canPlaceOrders", "canPay"] } },
  fields: {
    account: requiredRelation("BusinessAccount.contacts"),
    user: (0, import_fields11.relationship)({ ref: "User.accountContacts", ...fieldKit.commandOnly }),
    name: name(),
    email: (0, import_fields11.text)({ isIndexed: true }),
    phone: (0, import_fields11.text)(),
    canPlaceOrders: flag2(true),
    canViewInvoices: flag2(true),
    canPay: flag2(false),
    publicToken: (0, import_fields11.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    ...trackingFields
  }
});
var SavedCard = (0, import_core9.list)({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: "last4", listView: { initialColumns: ["customer", "businessAccount", "brand", "last4", "status", "isDefault"] } }),
  fields: {
    customer: (0, import_fields11.relationship)({ ref: "Customer.savedCards" }),
    businessAccount: (0, import_fields11.relationship)({ ref: "BusinessAccount.savedCards" }),
    provider: choice(["stripe"], "stripe"),
    providerCustomerId: (0, import_fields11.text)(fieldKit.secret),
    providerPaymentMethodId: (0, import_fields11.text)({ isIndexed: true, ...fieldKit.secret }),
    brand: (0, import_fields11.text)(),
    last4: (0, import_fields11.text)(),
    expMonth: (0, import_fields11.integer)(),
    expYear: (0, import_fields11.integer)(),
    isDefault: flag2(false),
    consentAt: (0, import_fields11.timestamp)(),
    consentText: longText(),
    status: choice(["active", "removed", "failed"], "active"),
    payments: (0, import_fields11.relationship)({ ref: "Payment.savedCard", many: true }),
    ...trackingFields
  }
});

// features/keystone/models/orders.ts
var import_core10 = require("@keystone-6/core");
var import_fields13 = require("@keystone-6/core/fields");
var ORDER_STATUSES = ["pickup_requested", "locker_dropped", "picked_up", "received", "in_process", "ready", "out_for_delivery", "completed", "unclaimed", "disposed", "cancelled"];
var PAYMENT_STATUSES = ["unpaid", "partially_paid", "paid", "on_account", "partially_refunded", "refunded"];
var GARMENT_STAGES = ["tagged", "to_plant", "at_plant", "cleaning", "pressing", "inspection", "assembled", "racked", "to_store", "at_store", "released", "redo", "outsourced", "missing", "damaged", "cancelled"];
var ADJUSTMENT_KINDS = ["first_order", "standing", "promo", "manual_discount", "minimum", "delivery_fee", "express_fee", "nothing_out_fee", "claim_waiver", "rounding"];
var orderLocations = atMyLocations("intakeLocation", "currentLocation", "processingLocation");
var viaOrder = (args) => {
  const filter = orderLocations(args);
  return filter === true ? true : { order: filter };
};
var Order = (0, import_core10.list)({
  db: prismaExtras(
    "@@index([status, promisedAt])",
    "@@index([customerId, createdAt])",
    "@@index([currentLocationId, status])",
    "@@index([businessAccountId, invoiceId])",
    "@@index([paymentStatus, status])"
  ),
  access: commandList(permissions.canAccessDashboard, orderLocations),
  ui: commandUi({ labelField: "ticketNumber", listView: { initialColumns: ["ticketNumber", "customer", "status", "paymentStatus", "promisedAt", "totalAmount", "rackLabel"] } }),
  fields: {
    ticketNumber: (0, import_fields13.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    kind: choice(["standard", "redo", "alteration_only"], "standard"),
    channel: choice(["counter", "delivery", "locker", "account_portal"], "counter"),
    status: choice(ORDER_STATUSES, "received", { isIndexed: true }),
    paymentStatus: choice(PAYMENT_STATUSES, "unpaid", { isIndexed: true }),
    customer: requiredRelation("Customer.orders"),
    businessAccount: (0, import_fields13.relationship)({ ref: "BusinessAccount.orders" }),
    accountReference: (0, import_fields13.text)(),
    intakeLocation: (0, import_fields13.relationship)({ ref: "Location" }),
    currentLocation: (0, import_fields13.relationship)({ ref: "Location" }),
    processingLocation: (0, import_fields13.relationship)({ ref: "Location" }),
    priceList: (0, import_fields13.relationship)({ ref: "PriceList" }),
    priceListName: (0, import_fields13.text)(),
    isQuickDrop: flag2(false),
    needsDetail: flag2(false),
    isExpress: flag2(false),
    onHold: flag2(false),
    holdReason: (0, import_fields13.text)(),
    hasOpenIssue: flag2(false),
    releasedShort: flag2(false),
    bagsIn: count(0),
    pieceCount: count(0),
    bagsOut: count(0),
    hangingCount: count(0),
    rackLabel: (0, import_fields13.text)({ isIndexed: true }),
    promisedAt: (0, import_fields13.timestamp)({ isIndexed: true }),
    plantDueAt: (0, import_fields13.timestamp)(),
    receivedAt: (0, import_fields13.timestamp)(),
    detailedAt: (0, import_fields13.timestamp)(),
    readyAt: (0, import_fields13.timestamp)({ isIndexed: true }),
    completedAt: (0, import_fields13.timestamp)(),
    cancelledAt: (0, import_fields13.timestamp)(),
    // Money: written only by recalcOrder.
    estimateAmount: amount(),
    subtotalAmount: amount(),
    discountAmount: amount(),
    feesAmount: amount(),
    taxAmount: amount(),
    tipAmount: amount(),
    totalAmount: amount(),
    paidAmount: amount(),
    refundedAmount: amount(),
    balanceAmount: amount(),
    taxRateBps: (0, import_fields13.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0 } }),
    taxName: (0, import_fields13.text)(),
    pricesIncludeTax: flag2(false),
    taxExempt: flag2(false),
    currencyCode: (0, import_fields13.text)({ defaultValue: "USD", validation: { isRequired: true } }),
    promoCode: (0, import_fields13.relationship)({ ref: "PromoCode" }),
    promoCodeText: (0, import_fields13.text)(),
    customerNote: longText(),
    staffNote: longText(),
    servicesRequested: (0, import_fields13.json)({ defaultValue: [] }),
    preferencesSnapshot: (0, import_fields13.json)({ defaultValue: {} }),
    redoOf: (0, import_fields13.relationship)({ ref: "Order.redoOrders" }),
    redoOrders: (0, import_fields13.relationship)({ ref: "Order.redoOf", many: true }),
    invoice: (0, import_fields13.relationship)({ ref: "Invoice.orders" }),
    postedToAccountAt: (0, import_fields13.timestamp)(),
    lockerSite: (0, import_fields13.relationship)({ ref: "LockerSite.orders" }),
    lockerNumberIn: (0, import_fields13.text)(),
    lockerNumberOut: (0, import_fields13.text)(),
    lockerCodeOut: (0, import_fields13.text)(fieldKit.secret),
    releasedBy: userRef(),
    createdBy: userRef(),
    detailedBy: userRef(),
    releaseOverrideReason: (0, import_fields13.text)(),
    pickupRemindersSent: count(0),
    noticeSentAt: (0, import_fields13.timestamp)(),
    disposition: choice(["none", "donated", "discarded", "sold"], "none"),
    disposedAt: (0, import_fields13.timestamp)(),
    disposedBy: userRef(),
    chargeAttempts: count(0),
    nextChargeAt: (0, import_fields13.timestamp)(),
    idempotencyKey: (0, import_fields13.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    lines: (0, import_fields13.relationship)({ ref: "OrderLine.order", many: true }),
    garments: (0, import_fields13.relationship)({ ref: "Garment.order", many: true }),
    adjustments: (0, import_fields13.relationship)({ ref: "OrderAdjustment.order", many: true }),
    events: (0, import_fields13.relationship)({ ref: "OrderEvent.order", many: true }),
    stops: (0, import_fields13.relationship)({ ref: "DeliveryStop.order", many: true }),
    issues: (0, import_fields13.relationship)({ ref: "OrderIssue.order", many: true }),
    allocations: (0, import_fields13.relationship)({ ref: "PaymentAllocation.order", many: true }),
    photos: (0, import_fields13.relationship)({ ref: "OrderPhoto.order", many: true }),
    alterationTasks: (0, import_fields13.relationship)({ ref: "AlterationTask.order", many: true }),
    assemblySlots: (0, import_fields13.relationship)({ ref: "AssemblySlot.order", many: true }),
    transfers: (0, import_fields13.relationship)({ ref: "TransferBatch.orders", many: true }),
    claims: (0, import_fields13.relationship)({ ref: "Claim.order", many: true }),
    publicToken: (0, import_fields13.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    ...trackingFields
  }
});
var OrderLine = (0, import_core10.list)({
  db: prismaExtras("@@index([orderId, sortOrder])"),
  access: commandList(permissions.canAccessDashboard, viaOrder),
  ui: commandUi({ labelField: "name", listView: { initialColumns: ["order", "name", "quantity", "unitPrice", "totalAmount", "status"] } }),
  fields: {
    order: requiredRelation("Order.lines"),
    product: (0, import_fields13.relationship)({ ref: "Product" }),
    kind: choice(["piece", "weight", "custom", "alteration"], "piece"),
    name: name(),
    sectionKind: (0, import_fields13.text)(),
    quantity: (0, import_fields13.integer)({ defaultValue: 1, validation: { isRequired: true, min: 0 } }),
    piecesPerUnit: (0, import_fields13.integer)({ defaultValue: 1, validation: { isRequired: true, min: 0 } }),
    weightGrams: count(0),
    reweighGrams: (0, import_fields13.integer)({ validation: { min: 0 } }),
    unitPrice: amount(),
    listUnitPrice: amount(),
    baseAmount: amount(),
    upcharges: (0, import_fields13.json)({ defaultValue: [] }),
    upchargeAmount: amount(),
    discountAmount: amount(),
    orderDiscountAmount: amount(),
    overrideReason: (0, import_fields13.text)(),
    overrideApprovedBy: userRef(),
    taxable: flag2(true),
    taxAmount: amount(),
    totalAmount: amount(),
    notes: longText(),
    itemNotes: (0, import_fields13.json)({ defaultValue: [] }),
    releaseFormText: longText(),
    releaseAcceptedAt: (0, import_fields13.timestamp)(),
    releaseAcceptedBy: (0, import_fields13.text)(),
    dueAt: (0, import_fields13.timestamp)(),
    status: choice(["active", "cancelled"], "active"),
    sortOrder: (0, import_fields13.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    garments: (0, import_fields13.relationship)({ ref: "Garment.line", many: true }),
    alterationTasks: (0, import_fields13.relationship)({ ref: "AlterationTask.line", many: true }),
    ...trackingFields
  }
});
var Garment = (0, import_core10.list)({
  db: prismaExtras("@@index([stage, locationId])", "@@index([pressedById, pressedAt])"),
  access: commandList(permissions.canAccessDashboard, viaOrder),
  ui: commandUi({ labelField: "code", listView: { initialColumns: ["code", "order", "description", "stage", "location"] } }),
  fields: {
    code: (0, import_fields13.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    labelCode: (0, import_fields13.text)({ isIndexed: true }),
    order: requiredRelation("Order.garments"),
    line: requiredRelation("OrderLine.garments"),
    kind: choice(["piece", "bag"], "piece"),
    pieceIndex: count(1),
    stage: choice(GARMENT_STAGES, "tagged", { isIndexed: true }),
    stageBeforeSide: (0, import_fields13.text)(),
    location: (0, import_fields13.relationship)({ ref: "Location" }),
    assemblySlot: (0, import_fields13.relationship)({ ref: "AssemblySlot.garments" }),
    description: (0, import_fields13.text)(),
    color: (0, import_fields13.text)(),
    brand: (0, import_fields13.text)(),
    material: (0, import_fields13.text)(),
    pattern: (0, import_fields13.text)(),
    conditionNotes: (0, import_fields13.json)({ defaultValue: [] }),
    conditionText: longText(),
    photos: (0, import_fields13.relationship)({ ref: "OrderPhoto.garment", many: true }),
    redoCount: count(0),
    lastRedoReason: (0, import_fields13.text)(),
    redoOfGarment: (0, import_fields13.relationship)({ ref: "Garment.redoGarments" }),
    redoGarments: (0, import_fields13.relationship)({ ref: "Garment.redoOfGarment", many: true }),
    outsourceJob: (0, import_fields13.relationship)({ ref: "OutsourceJob.garments" }),
    lastScannedAt: (0, import_fields13.timestamp)(),
    lastScannedBy: userRef(),
    pressedBy: userRef(),
    pressedAt: (0, import_fields13.timestamp)(),
    claimStatus: choice(["none", "open", "settled"], "none"),
    events: (0, import_fields13.relationship)({ ref: "GarmentEvent.garment", many: true }),
    issues: (0, import_fields13.relationship)({ ref: "OrderIssue.garments", many: true }),
    claimLines: (0, import_fields13.relationship)({ ref: "ClaimLine.garment", many: true }),
    ...trackingFields
  }
});
var GarmentEvent = (0, import_core10.list)({
  db: prismaExtras("@@index([garmentId, at])", "@@index([actorId, at])"),
  access: commandList(permissions.canAccessDashboard, viaOrder),
  ui: commandUi({ labelField: "toStage", listView: { initialColumns: ["garment", "fromStage", "toStage", "mode", "actor", "at"] } }),
  fields: {
    garment: requiredRelation("Garment.events"),
    order: requiredRelation("Order"),
    fromStage: (0, import_fields13.text)(),
    toStage: (0, import_fields13.text)({ validation: { isRequired: true } }),
    mode: choice(["begin", "complete", "move", "send_back", "assemble", "report", "create", "release"], "move"),
    location: (0, import_fields13.relationship)({ ref: "Location" }),
    actor: userRef(),
    reason: (0, import_fields13.text)(),
    at: at({ isIndexed: false }),
    ...trackingFields
  }
});
var OrderEvent = (0, import_core10.list)({
  db: prismaExtras("@@index([orderId, at])"),
  access: commandList(permissions.canAccessDashboard, viaOrder),
  ui: commandUi({ labelField: "summary", listView: { initialColumns: ["order", "kind", "summary", "actor", "at"] } }),
  fields: {
    order: requiredRelation("Order.events"),
    kind: choice(["status", "payment", "refund", "amend", "detail", "note", "notify", "hold", "override", "rack", "issue", "invoice", "customer", "print", "delivery"], "status"),
    fromStatus: (0, import_fields13.text)(),
    toStatus: (0, import_fields13.text)(),
    summary: (0, import_fields13.text)(),
    data: (0, import_fields13.json)({ defaultValue: {} }),
    actor: userRef(),
    actorKind: choice(["staff", "customer", "driver", "system"], "staff"),
    at: at({ isIndexed: false }),
    ...trackingFields
  }
});
var OrderAdjustment = (0, import_core10.list)({
  access: commandList(permissions.canAccessDashboard, viaOrder),
  ui: commandUi({ labelField: "label", listView: { initialColumns: ["order", "kind", "label", "amount"] } }),
  fields: {
    order: requiredRelation("Order.adjustments"),
    kind: choice(ADJUSTMENT_KINDS, "manual_discount"),
    label: (0, import_fields13.text)(),
    amount: amount({ ui: { description: "Signed: discounts are negative, fees positive." } }),
    taxable: flag2(false),
    taxAmount: amount(),
    percentBps: (0, import_fields13.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0 } }),
    isManual: flag2(false),
    approvedBy: userRef(),
    sortOrder: (0, import_fields13.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    ...trackingFields
  }
});
var OrderPhoto = (0, import_core10.list)({
  access: commandList(permissions.canAccessDashboard, viaOrder),
  ui: commandUi({ labelField: "kind", listView: { initialColumns: ["order", "kind", "garment", "takenBy", "at"] } }),
  fields: {
    order: requiredRelation("Order.photos"),
    garment: (0, import_fields13.relationship)({ ref: "Garment.photos" }),
    stop: (0, import_fields13.relationship)({ ref: "DeliveryStop.photos" }),
    claim: (0, import_fields13.relationship)({ ref: "Claim.photos" }),
    issue: (0, import_fields13.relationship)({ ref: "OrderIssue.photos" }),
    kind: choice(["intake", "damage", "pickup_proof", "delivery_proof", "signature", "claim", "problem"], "intake"),
    image: (0, import_fields13.file)({ storage: "dc_files", access: { read: () => false } }),
    contentType: (0, import_fields13.text)(),
    takenBy: userRef(),
    byCustomer: flag2(false),
    at: at({ isIndexed: false }),
    ...trackingFields
  }
});

// features/keystone/models/plant.ts
var import_core11 = require("@keystone-6/core");
var import_fields15 = require("@keystone-6/core/fields");
var AlterationTask = (0, import_core11.list)({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: "name", listView: { initialColumns: ["name", "order", "status", "assignedTo", "dueAt"] } }),
  fields: {
    line: requiredRelation("OrderLine.alterationTasks"),
    order: requiredRelation("Order.alterationTasks"),
    name: name(),
    detail: longText(),
    priceAmount: amount({ validation: { isRequired: true, min: 0 } }),
    assignedTo: userRef(),
    vendor: (0, import_fields15.relationship)({ ref: "OutsourceVendor.alterationTasks" }),
    status: choice(["todo", "in_progress", "done", "cancelled"], "todo", { isIndexed: true }),
    dueAt: (0, import_fields15.timestamp)({ isIndexed: true }),
    doneAt: (0, import_fields15.timestamp)(),
    doneBy: userRef(),
    ...trackingFields
  }
});
var TransferBatch = (0, import_core11.list)({
  access: commandList(permissions.canAccessDashboard, atMyLocations("fromLocation", "toLocation")),
  ui: commandUi({ labelField: "number", listView: { initialColumns: ["number", "fromLocation", "toLocation", "status", "bagCountOut", "pieceCountOut"] } }),
  fields: {
    number: (0, import_fields15.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    fromLocation: requiredRelation("Location"),
    toLocation: requiredRelation("Location"),
    direction: choice(["to_plant", "to_store"], "to_plant"),
    status: choice(["open", "in_transit", "received"], "open", { isIndexed: true }),
    orders: (0, import_fields15.relationship)({ ref: "Order.transfers", many: true }),
    bagCountOut: count(0),
    pieceCountOut: count(0),
    bagCountIn: count(0),
    pieceCountIn: count(0),
    discrepancyNote: longText(),
    discrepancies: (0, import_fields15.json)({ defaultValue: [] }),
    driver: userRef(),
    createdBy: userRef(),
    departedAt: (0, import_fields15.timestamp)(),
    receivedAt: (0, import_fields15.timestamp)(),
    receivedBy: userRef(),
    ...trackingFields
  }
});
var OutsourceVendor = (0, import_core11.list)({
  access: configList(permissions.canEditPlant),
  ui: { labelField: "name", listView: { initialColumns: ["name", "services", "typicalDays", "isActive"] } },
  fields: {
    name: name(),
    phone: (0, import_fields15.text)(),
    email: (0, import_fields15.text)(),
    services: (0, import_fields15.text)(),
    typicalDays: count(7),
    isActive: flag2(true),
    products: (0, import_fields15.relationship)({ ref: "Product.defaultVendor", many: true, ui: { itemView: { fieldMode: "read" }, createView: { fieldMode: "hidden" } } }),
    jobs: (0, import_fields15.relationship)({ ref: "OutsourceJob.vendor", many: true, ui: { itemView: { fieldMode: "read" }, createView: { fieldMode: "hidden" } } }),
    alterationTasks: (0, import_fields15.relationship)({ ref: "AlterationTask.vendor", many: true, ui: { itemView: { fieldMode: "read" }, createView: { fieldMode: "hidden" } } }),
    ...trackingFields
  }
});
var OutsourceJob = (0, import_core11.list)({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: "vendorReference", listView: { initialColumns: ["vendor", "status", "sentAt", "dueBackAt", "returnedAt"] } }),
  fields: {
    vendor: requiredRelation("OutsourceVendor.jobs"),
    garments: (0, import_fields15.relationship)({ ref: "Garment.outsourceJob", many: true }),
    sentAt: (0, import_fields15.timestamp)(),
    dueBackAt: (0, import_fields15.timestamp)({ isIndexed: true }),
    returnedAt: (0, import_fields15.timestamp)(),
    costAmount: amount({ validation: { isRequired: true, min: 0 } }),
    vendorReference: (0, import_fields15.text)(),
    status: choice(["out", "returned", "cancelled"], "out", { isIndexed: true }),
    note: longText(),
    sentBy: userRef(),
    receivedBy: userRef(),
    ...trackingFields
  }
});
var GarmentLabel = (0, import_core11.list)({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ isHidden: true, labelField: "code" }),
  fields: {
    code: (0, import_fields15.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    customer: (0, import_fields15.relationship)({ ref: "Customer" }),
    product: (0, import_fields15.relationship)({ ref: "Product" }),
    brand: (0, import_fields15.text)(),
    color: (0, import_fields15.text)(),
    upcharges: (0, import_fields15.json)({ defaultValue: [] }),
    lastOrder: (0, import_fields15.relationship)({ ref: "Order" }),
    ...trackingFields
  }
});

// features/keystone/models/delivery.ts
var import_core12 = require("@keystone-6/core");
var import_fields17 = require("@keystone-6/core/fields");
var hhmm = { regex: /^([01]\d|2[0-3]):[0-5]\d$/, explanation: "Use 24-hour time, e.g. 09:00." };
var normalisePostalCode = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
var Route = (0, import_core12.list)({
  access: configList(permissions.canManageDelivery),
  ui: { labelField: "name", listView: { initialColumns: ["name", "isActive", "defaultDriver", "location"] } },
  hooks: {
    resolveInput: ({ resolvedData }) => {
      if (!Array.isArray(resolvedData.postalCodes)) return resolvedData;
      return { ...resolvedData, postalCodes: [...new Set(resolvedData.postalCodes.map(normalisePostalCode).filter(Boolean))] };
    },
    validate: async ({ operation, item, resolvedData, context, addValidationError }) => {
      if (operation === "delete") return;
      const current = item;
      const codes = resolvedData.postalCodes ?? current?.postalCodes ?? [];
      if (!Array.isArray(codes)) return addValidationError("Postal codes must be a list.");
      const active = resolvedData.isActive ?? current?.isActive ?? true;
      if (!active || !codes.length) return;
      const others = await context.sudo().db.Route.findMany({ where: { isActive: { equals: true } } });
      for (const other of others) {
        if (other.id === current?.id) continue;
        const clash = (Array.isArray(other.postalCodes) ? other.postalCodes : []).find((code) => codes.includes(code));
        if (clash) return addValidationError(`Postal code ${clash} is already on another active route.`);
      }
    }
  },
  fields: {
    name: name(),
    isActive: flag2(true),
    postalCodes: (0, import_fields17.json)({ defaultValue: [] }),
    priceList: (0, import_fields17.relationship)({ ref: "PriceList" }),
    deliveryFeeAmount: (0, import_fields17.integer)({ validation: { min: 0 }, ui: { description: "Empty = the store setting." } }),
    minimumAmount: (0, import_fields17.integer)({ validation: { min: 0 }, ui: { description: "Empty = the store setting." } }),
    defaultDriver: userRef(),
    location: (0, import_fields17.relationship)({ ref: "Location", ui: { description: "Where this route's bags arrive." } }),
    slots: (0, import_fields17.relationship)({ ref: "RouteSlot.route", many: true }),
    customers: (0, import_fields17.relationship)({ ref: "Customer.route", many: true, ...fieldKit.commandOnly }),
    lockerSites: (0, import_fields17.relationship)({ ref: "LockerSite.route", many: true, ...fieldKit.commandOnly }),
    ...trackingFields
  }
});
var RouteSlot = (0, import_core12.list)({
  db: prismaExtras("@@index([routeId, weekday])"),
  access: configList(permissions.canManageDelivery),
  ui: { labelField: "startTime", listView: { initialColumns: ["route", "weekday", "startTime", "endTime", "maxBookings", "availableFor", "isActive"] } },
  hooks: {
    validate: ({ operation, item, resolvedData, addValidationError }) => {
      if (operation === "delete") return;
      const row = item;
      const start = resolvedData.startTime ?? row?.startTime;
      const end = resolvedData.endTime ?? row?.endTime;
      if (start && end && start >= end) addValidationError("The slot must end after it starts.");
    }
  },
  fields: {
    route: requiredRelation("Route.slots"),
    weekday: (0, import_fields17.integer)({ validation: { isRequired: true, min: 0, max: 6 }, ui: { description: "0 = Sunday \u2026 6 = Saturday." } }),
    startTime: (0, import_fields17.text)({ validation: { isRequired: true, match: hhmm } }),
    endTime: (0, import_fields17.text)({ validation: { isRequired: true, match: hhmm } }),
    maxBookings: (0, import_fields17.integer)({ defaultValue: 10, validation: { isRequired: true, min: 1 } }),
    availableFor: choice(["both", "pickup", "delivery"], "both"),
    isActive: flag2(true),
    ...trackingFields
  }
});
var DeliveryStop = (0, import_core12.list)({
  db: prismaExtras("@@index([date, routeId, status])", "@@index([runId, sequence])", "@@index([slotId, date])"),
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: "address1", listView: { initialColumns: ["kind", "date", "windowStart", "customer", "status", "driver"] } }),
  fields: {
    kind: choice(["pickup", "delivery"], "pickup"),
    source: choice(["address", "locker"], "address"),
    order: requiredRelation("Order.stops"),
    customer: (0, import_fields17.relationship)({ ref: "Customer" }),
    route: (0, import_fields17.relationship)({ ref: "Route" }),
    slot: (0, import_fields17.relationship)({ ref: "RouteSlot" }),
    date: (0, import_fields17.calendarDay)({ validation: { isRequired: true } }),
    windowStart: (0, import_fields17.text)(),
    windowEnd: (0, import_fields17.text)(),
    contactName: (0, import_fields17.text)(),
    contactPhone: (0, import_fields17.text)(),
    address1: (0, import_fields17.text)(),
    address2: (0, import_fields17.text)(),
    city: (0, import_fields17.text)(),
    region: (0, import_fields17.text)(),
    postalCode: (0, import_fields17.text)(),
    instructions: longText(),
    leaveAtDoorOk: flag2(false),
    lockerSite: (0, import_fields17.relationship)({ ref: "LockerSite.stops" }),
    lockerNumber: (0, import_fields17.text)(),
    status: choice(["scheduled", "assigned", "en_route", "arrived", "completed", "failed", "cancelled"], "scheduled", { isIndexed: true }),
    run: (0, import_fields17.relationship)({ ref: "RouteRun.stops" }),
    sequence: (0, import_fields17.integer)({ defaultValue: 0, validation: { isRequired: true } }),
    driver: userRef(),
    bagCount: count(0),
    pieceCount: count(0),
    proofNote: longText(),
    leftAt: choice(["none", "handed", "door", "concierge", "locker"], "none"),
    failReason: choice(["none", "not_home", "nothing_out", "no_access", "refused", "other"], "none"),
    failNote: (0, import_fields17.text)(),
    rescheduledFrom: (0, import_fields17.relationship)({ ref: "DeliveryStop.rescheduledTo" }),
    rescheduledTo: (0, import_fields17.relationship)({ ref: "DeliveryStop.rescheduledFrom", many: true }),
    recurring: (0, import_fields17.relationship)({ ref: "RecurringPickup.stops" }),
    arrivedAt: (0, import_fields17.timestamp)(),
    completedAt: (0, import_fields17.timestamp)(),
    photos: (0, import_fields17.relationship)({ ref: "OrderPhoto.stop", many: true }),
    events: (0, import_fields17.relationship)({ ref: "StopEvent.stop", many: true }),
    ...trackingFields
  }
});
var StopEvent = (0, import_core12.list)({
  db: prismaExtras("@@index([stopId, at])"),
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: "toStatus" }),
  fields: {
    stop: requiredRelation("DeliveryStop.events"),
    fromStatus: (0, import_fields17.text)(),
    toStatus: (0, import_fields17.text)({ validation: { isRequired: true } }),
    actor: userRef(),
    actorKind: choice(["staff", "customer", "driver", "system"], "staff"),
    note: (0, import_fields17.text)(),
    at: at({ isIndexed: false }),
    ...trackingFields
  }
});
var RouteRun = (0, import_core12.list)({
  db: prismaExtras("@@unique([routeId, date, driverId])"),
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: "date", listView: { initialColumns: ["route", "date", "driver", "status"] } }),
  fields: {
    route: requiredRelation("Route"),
    date: (0, import_fields17.calendarDay)({ validation: { isRequired: true }, isIndexed: true }),
    driver: requiredRelation("User"),
    status: choice(["planned", "started", "finished"], "planned"),
    startedAt: (0, import_fields17.timestamp)(),
    finishedAt: (0, import_fields17.timestamp)(),
    stops: (0, import_fields17.relationship)({ ref: "DeliveryStop.run", many: true }),
    ...trackingFields
  }
});
var RecurringPickup = (0, import_core12.list)({
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: "frequency", listView: { initialColumns: ["customer", "frequency", "nextDate", "status"] } }),
  fields: {
    customer: requiredRelation("Customer.recurringPickups"),
    address: (0, import_fields17.relationship)({ ref: "CustomerAddress" }),
    route: (0, import_fields17.relationship)({ ref: "Route" }),
    slot: (0, import_fields17.relationship)({ ref: "RouteSlot" }),
    frequency: choice(["weekly", "biweekly", "every_4_weeks"], "weekly"),
    nextDate: (0, import_fields17.calendarDay)({ isIndexed: true }),
    autoDeliverySlot: (0, import_fields17.relationship)({ ref: "RouteSlot" }),
    servicesRequested: (0, import_fields17.json)({ defaultValue: [] }),
    bagCount: (0, import_fields17.integer)({ defaultValue: 1, validation: { isRequired: true, min: 1 } }),
    note: (0, import_fields17.text)(),
    status: choice(["active", "paused", "ended"], "active", { isIndexed: true }),
    skipDates: (0, import_fields17.json)({ defaultValue: [] }),
    lastGeneratedFor: (0, import_fields17.calendarDay)(),
    lastReminderFor: (0, import_fields17.calendarDay)(),
    publicToken: (0, import_fields17.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    stops: (0, import_fields17.relationship)({ ref: "DeliveryStop.recurring", many: true }),
    ...trackingFields
  }
});
var LockerSite = (0, import_core12.list)({
  access: configList(permissions.canManageDelivery),
  ui: { labelField: "name", listView: { initialColumns: ["name", "kind", "city", "isActive"] } },
  fields: {
    name: name(),
    kind: choice(["regular", "drop_location"], "regular"),
    address1: (0, import_fields17.text)(),
    address2: (0, import_fields17.text)(),
    city: (0, import_fields17.text)(),
    region: (0, import_fields17.text)(),
    postalCode: (0, import_fields17.text)(),
    lockerMin: (0, import_fields17.integer)({ defaultValue: 1, validation: { isRequired: true, min: 0 } }),
    lockerMax: (0, import_fields17.integer)({ defaultValue: 20, validation: { isRequired: true, min: 0 } }),
    route: (0, import_fields17.relationship)({ ref: "Route.lockerSites" }),
    location: (0, import_fields17.relationship)({ ref: "Location", ui: { description: "The store that services this site." } }),
    instructions: longText(),
    deliveryFeeAmount: (0, import_fields17.integer)({ validation: { min: 0 } }),
    isActive: flag2(true),
    orders: (0, import_fields17.relationship)({ ref: "Order.lockerSite", many: true, ...fieldKit.commandOnly }),
    stops: (0, import_fields17.relationship)({ ref: "DeliveryStop.lockerSite", many: true, ...fieldKit.commandOnly }),
    ...trackingFields
  }
});

// features/keystone/models/money.ts
var import_core13 = require("@keystone-6/core");
var import_fields19 = require("@keystone-6/core/fields");
var TENDERS = ["card_online", "card_on_file", "card_external", "cash", "check", "bank_transfer", "account_credit"];
var PAYMENT_STATES = ["pending", "succeeded", "failed", "unknown", "cancelled", "partially_refunded", "refunded"];
var INVOICE_STATES = ["draft", "open", "partially_paid", "paid", "void"];
var CREDIT_KINDS = ["topup", "bonus", "spend", "refund", "claim", "goodwill", "referral", "adjustment", "subscription"];
var fn = (description) => (0, import_fields19.text)({ validation: { isRequired: true }, ui: { description } });
var PaymentProvider = (0, import_core13.list)({
  access: { operation: { query: permissions.canReadMoney, create: permissions.canManageSettings, update: permissions.canManageSettings, delete: no } },
  ui: { labelField: "name", hideDelete: true, listView: { initialColumns: ["name", "code", "isInstalled"] } },
  fields: {
    name: name(),
    code: (0, import_fields19.text)({ isIndexed: "unique", validation: { isRequired: true, match: { regex: /^pp_[a-zA-Z0-9-_]+$/, explanation: 'A provider code starts with "pp_".' } } }),
    isInstalled: (0, import_fields19.checkbox)({ defaultValue: true }),
    createPaymentFunction: fn("Adapter function that starts a payment."),
    getPaymentStatusFunction: fn("Adapter function that reads a payment back from the provider."),
    capturePaymentFunction: fn("Adapter function that charges a saved card."),
    refundPaymentFunction: fn("Adapter function that refunds a payment."),
    handleWebhookFunction: fn("Adapter function that verifies and reads a provider webhook."),
    metadata: (0, import_fields19.json)({ defaultValue: {} }),
    payments: (0, import_fields19.relationship)({ ref: "Payment.provider", many: true, ...fieldKit.commandOnly }),
    ...trackingFields
  }
});
var Payment = (0, import_core13.list)({
  db: prismaExtras("@@index([businessDate, locationId, tender])", "@@index([status, nextRetryAt])"),
  access: commandList(permissions.canReadMoney, atMyLocations("location")),
  ui: commandUi({ labelField: "number", listView: { initialColumns: ["number", "tender", "status", "amount", "customer", "businessDate"] } }),
  fields: {
    number: (0, import_fields19.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    provider: (0, import_fields19.relationship)({ ref: "PaymentProvider.payments" }),
    tender: choice(TENDERS, "cash", { isIndexed: true }),
    purpose: choice(["order", "invoice", "credit_topup"], "order"),
    status: choice(PAYMENT_STATES, "pending", { isIndexed: true }),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    tipAmount: amount({ validation: { isRequired: true, min: 0 } }),
    refundedAmount: amount({ validation: { isRequired: true, min: 0 } }),
    bonusAmount: amount({ validation: { isRequired: true, min: 0 }, ui: { description: "Credit top-ups: extra credit granted on top of the amount paid." } }),
    roundingAmount: amount({ ui: { description: "Cash rounding applied to this payment (signed)." } }),
    currencyCode: (0, import_fields19.text)({ defaultValue: "USD", validation: { isRequired: true } }),
    customer: (0, import_fields19.relationship)({ ref: "Customer" }),
    businessAccount: (0, import_fields19.relationship)({ ref: "BusinessAccount" }),
    invoice: (0, import_fields19.relationship)({ ref: "Invoice.payments" }),
    allocations: (0, import_fields19.relationship)({ ref: "PaymentAllocation.payment", many: true }),
    refunds: (0, import_fields19.relationship)({ ref: "Refund.payment", many: true }),
    providerPaymentId: (0, import_fields19.text)({ isIndexed: true }),
    providerSessionId: (0, import_fields19.text)({ isIndexed: true }),
    savedCard: (0, import_fields19.relationship)({ ref: "SavedCard.payments" }),
    idempotencyKey: (0, import_fields19.text)({ isIndexed: "unique", validation: { isRequired: true }, ...fieldKit.secret }),
    reference: (0, import_fields19.text)(),
    failureCode: (0, import_fields19.text)(),
    failureMessage: (0, import_fields19.text)(),
    attempt: count(0),
    nextRetryAt: (0, import_fields19.timestamp)(),
    takenBy: userRef(),
    location: (0, import_fields19.relationship)({ ref: "Location" }),
    businessDate: (0, import_fields19.calendarDay)({ isIndexed: true }),
    capturedAt: (0, import_fields19.timestamp)(),
    ...trackingFields
  }
});
var PaymentAllocation = (0, import_core13.list)({
  db: prismaExtras("@@unique([paymentId, orderId])"),
  access: commandList(permissions.canReadMoney),
  ui: commandUi({ labelField: "amount", listView: { initialColumns: ["payment", "order", "amount"] } }),
  fields: {
    payment: requiredRelation("Payment.allocations"),
    order: requiredRelation("Order.allocations"),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    refundedAmount: amount({ validation: { isRequired: true, min: 0 } }),
    ...trackingFields
  }
});
var Refund = (0, import_core13.list)({
  access: commandList(permissions.canReadMoney),
  ui: commandUi({ labelField: "reason", listView: { initialColumns: ["payment", "amount", "method", "status", "approvedBy"] } }),
  fields: {
    payment: requiredRelation("Payment.refunds"),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    reason: (0, import_fields19.text)(),
    method: choice(["provider", "cash", "check", "credit"], "cash"),
    status: choice(["pending", "succeeded", "failed", "unknown"], "pending", { isIndexed: true }),
    providerRefundId: (0, import_fields19.text)(),
    failureMessage: (0, import_fields19.text)(),
    idempotencyKey: (0, import_fields19.text)({ isIndexed: "unique", validation: { isRequired: true }, ...fieldKit.secret }),
    allocations: (0, import_fields19.json)({ defaultValue: [], ui: { description: "How the refund was taken off each order: [{orderId, amount}]." } }),
    approvedBy: userRef(),
    requestedBy: userRef(),
    claim: (0, import_fields19.relationship)({ ref: "Claim.refunds" }),
    location: (0, import_fields19.relationship)({ ref: "Location" }),
    businessDate: (0, import_fields19.calendarDay)({ isIndexed: true }),
    ...trackingFields
  }
});
var CreditEntry = (0, import_core13.list)({
  db: prismaExtras("@@index([customerId, createdAt])"),
  access: commandList(permissions.canReadMoney),
  ui: commandUi({ labelField: "kind", listView: { initialColumns: ["customer", "kind", "amount", "balanceAfterAmount", "createdAt"] } }),
  fields: {
    customer: requiredRelation("Customer.creditEntries"),
    amount: amount({ ui: { description: "Signed: positive adds credit, negative spends it." } }),
    kind: choice(CREDIT_KINDS, "adjustment"),
    order: (0, import_fields19.relationship)({ ref: "Order" }),
    payment: (0, import_fields19.relationship)({ ref: "Payment" }),
    claim: (0, import_fields19.relationship)({ ref: "Claim" }),
    note: (0, import_fields19.text)(),
    actor: userRef(),
    key: (0, import_fields19.text)({ isIndexed: "unique", validation: { isRequired: true }, ...fieldKit.secret }),
    balanceAfterAmount: amount(),
    ...trackingFields
  }
});
var Invoice = (0, import_core13.list)({
  db: prismaExtras("@@index([businessAccountId, status])", "@@index([status, dueDate])"),
  access: commandList(permissions.canSeeAccounts),
  ui: commandUi({ labelField: "invoiceNumber", listView: { initialColumns: ["invoiceNumber", "businessAccount", "status", "totalAmount", "balanceAmount", "dueDate"] } }),
  fields: {
    invoiceNumber: (0, import_fields19.text)({ isIndexed: "unique", db: { isNullable: true }, ui: { description: "Assigned when the invoice is issued." } }),
    businessAccount: requiredRelation("BusinessAccount.invoices"),
    status: choice(INVOICE_STATES, "draft", { isIndexed: true }),
    periodStart: (0, import_fields19.calendarDay)(),
    periodEnd: (0, import_fields19.calendarDay)(),
    issuedAt: (0, import_fields19.timestamp)(),
    dueDate: (0, import_fields19.calendarDay)(),
    orders: (0, import_fields19.relationship)({ ref: "Order.invoice", many: true }),
    payments: (0, import_fields19.relationship)({ ref: "Payment.invoice", many: true }),
    subtotalAmount: amount(),
    discountAmount: amount(),
    taxAmount: amount(),
    totalAmount: amount(),
    paidAmount: amount(),
    balanceAmount: amount(),
    currencyCode: (0, import_fields19.text)({ defaultValue: "USD", validation: { isRequired: true } }),
    poNumber: (0, import_fields19.text)(),
    note: longText(),
    publicToken: (0, import_fields19.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    idempotencyKey: (0, import_fields19.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    sentAt: (0, import_fields19.timestamp)(),
    voidedAt: (0, import_fields19.timestamp)(),
    voidReason: (0, import_fields19.text)(),
    createdBy: userRef(),
    ...trackingFields
  }
});
var DayClose = (0, import_core13.list)({
  db: prismaExtras("@@unique([locationId, businessDate])"),
  access: commandList(permissions.canReadMoney, atMyLocations("location")),
  ui: commandUi({ labelField: "businessDate", listView: { initialColumns: ["location", "businessDate", "countedCashAmount", "overShortAmount", "closedBy"] } }),
  fields: {
    location: requiredRelation("Location"),
    businessDate: (0, import_fields19.calendarDay)({ validation: { isRequired: true }, isIndexed: true }),
    status: choice(["closed", "reopened"], "closed"),
    expected: (0, import_fields19.json)({ defaultValue: {} }),
    countedCashAmount: amount(),
    overShortAmount: amount(),
    payoutsAmount: amount(),
    note: longText(),
    closedBy: userRef(),
    closedAt: (0, import_fields19.timestamp)(),
    reopenedBy: userRef(),
    reopenedAt: (0, import_fields19.timestamp)(),
    reopenReason: (0, import_fields19.text)(),
    ...trackingFields
  }
});
var DrawerPayout = (0, import_core13.list)({
  db: prismaExtras("@@index([locationId, businessDate])"),
  access: commandList(permissions.canReadMoney, atMyLocations("location")),
  ui: commandUi({ labelField: "reason", listView: { initialColumns: ["location", "businessDate", "amount", "reason", "by"] } }),
  fields: {
    location: requiredRelation("Location"),
    businessDate: (0, import_fields19.calendarDay)({ validation: { isRequired: true } }),
    amount: amount({ validation: { isRequired: true, min: 1 } }),
    reason: (0, import_fields19.text)({ validation: { isRequired: true } }),
    by: userRef(),
    key: (0, import_fields19.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    at: at({ isIndexed: false }),
    ...trackingFields
  }
});
var PaymentWebhookEvent = (0, import_core13.list)({
  ...serverOnly,
  fields: {
    provider: (0, import_fields19.text)({ validation: { isRequired: true } }),
    eventId: (0, import_fields19.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    type: (0, import_fields19.text)(),
    payload: (0, import_fields19.json)({ defaultValue: {} }),
    status: choice(["received", "processed", "ignored", "failed"], "received", { isIndexed: true }),
    error: (0, import_fields19.text)(),
    processedAt: (0, import_fields19.timestamp)(),
    ...trackingFields
  }
});

// features/keystone/models/issues.ts
var import_core14 = require("@keystone-6/core");
var import_fields21 = require("@keystone-6/core/fields");
var ISSUE_KINDS = ["missing_piece", "damage", "stain_remains", "press_quality", "wrong_item_returned", "late", "billing", "other"];
var CLAIM_STATES = ["open", "investigating", "offered", "accepted", "settled", "denied", "rejected_by_customer", "closed", "withdrawn"];
var OrderIssue = (0, import_core14.list)({
  access: commandList(permissions.canSeeIssues),
  ui: commandUi({ labelField: "kind", listView: { initialColumns: ["order", "kind", "status", "reportedBy", "createdAt"] } }),
  fields: {
    order: requiredRelation("Order.issues"),
    garments: (0, import_fields21.relationship)({ ref: "Garment.issues", many: true }),
    kind: choice(ISSUE_KINDS, "other"),
    description: longText(),
    stageWhenReported: (0, import_fields21.text)(),
    status: choice(["open", "resolved"], "open", { isIndexed: true }),
    resolution: longText(),
    reportedBy: userRef(),
    reportedByCustomer: flag2(false),
    resolvedBy: userRef(),
    resolvedAt: (0, import_fields21.timestamp)(),
    redoOrder: (0, import_fields21.relationship)({ ref: "Order" }),
    claim: (0, import_fields21.relationship)({ ref: "Claim.issue" }),
    photos: (0, import_fields21.relationship)({ ref: "OrderPhoto.issue", many: true }),
    ...trackingFields
  }
});
var Claim = (0, import_core14.list)({
  access: commandList(permissions.canManageIssues),
  ui: commandUi({ labelField: "number", listView: { initialColumns: ["number", "customer", "kind", "status", "offeredAmount", "settledAmount"] } }),
  fields: {
    number: (0, import_fields21.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    customer: requiredRelation("Customer"),
    order: requiredRelation("Order.claims"),
    issue: (0, import_fields21.relationship)({ ref: "OrderIssue.claim" }),
    kind: choice(["damaged", "lost"], "damaged"),
    status: choice(CLAIM_STATES, "open", { isIndexed: true }),
    customerStatement: longText(),
    investigationNotes: longText(),
    responsibility: choice(["undetermined", "cleaner", "manufacturer", "customer", "pre_existing"], "undetermined"),
    lines: (0, import_fields21.relationship)({ ref: "ClaimLine.claim", many: true }),
    offeredAmount: amount(),
    settledAmount: amount(),
    method: choice(["account_credit", "refund_to_payment", "cash", "check"], "account_credit"),
    waiveOrderCharges: flag2(false),
    denialReason: longText(),
    offeredAt: (0, import_fields21.timestamp)(),
    acceptedAt: (0, import_fields21.timestamp)(),
    acceptedVia: choice(["none", "link", "in_person", "phone"], "none"),
    settledAt: (0, import_fields21.timestamp)(),
    handledBy: userRef(),
    openedBy: userRef(),
    openedByCustomer: flag2(false),
    publicToken: (0, import_fields21.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    photos: (0, import_fields21.relationship)({ ref: "OrderPhoto.claim", many: true }),
    refunds: (0, import_fields21.relationship)({ ref: "Refund.claim", many: true }),
    ...trackingFields
  }
});
var ClaimLine = (0, import_core14.list)({
  access: commandList(permissions.canManageIssues),
  ui: commandUi({ labelField: "description", listView: { initialColumns: ["claim", "description", "replacementCostAmount", "straightLinePct", "amount"] } }),
  fields: {
    claim: requiredRelation("Claim.lines"),
    garment: (0, import_fields21.relationship)({ ref: "Garment.claimLines" }),
    description: (0, import_fields21.text)(),
    replacementCostAmount: amount({ validation: { isRequired: true, min: 0 } }),
    purchasedOn: (0, import_fields21.calendarDay)(),
    ageMonths: (0, import_fields21.integer)({ validation: { min: 0 } }),
    lifeExpectancyYears: (0, import_fields21.integer)({ validation: { min: 1 } }),
    condition: choice(["excellent", "average", "poor"], "average"),
    straightLinePct: (0, import_fields21.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 }, ui: { description: "Calculated starting point; the manager decides the final amount." } }),
    adjustmentPct: (0, import_fields21.integer)({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 } }),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    ...trackingFields
  }
});

// features/keystone/models/platform.ts
var import_core15 = require("@keystone-6/core");
var import_fields23 = require("@keystone-6/core/fields");
var import_fields25 = require("@keystone-6/core/fields");
var IdempotencyKey = (0, import_core15.list)({
  ...serverOnly,
  fields: {
    key: (0, import_fields23.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    scope: (0, import_fields23.text)({ validation: { isRequired: true } }),
    requestHash: (0, import_fields23.text)(),
    result: (0, import_fields23.json)(),
    status: choice(["started", "done"], "started"),
    ...trackingFields
  }
});
var ManagerApproval = (0, import_core15.list)({
  access: commandList(permissions.canApproveMoney),
  ui: commandUi({ labelField: "action", listView: { initialColumns: ["action", "subjectKind", "requestedBy", "approvedBy", "amount", "at"] } }),
  fields: {
    action: (0, import_fields23.text)({ validation: { isRequired: true }, isIndexed: true }),
    subjectKind: (0, import_fields23.text)(),
    subjectId: (0, import_fields23.text)({ isIndexed: true }),
    requestedBy: userRef(),
    approvedBy: userRef(),
    reason: longText(),
    amount: (0, import_fields25.integer)(),
    status: choice(["approved", "consumed", "expired"], "approved"),
    tokenHash: (0, import_fields23.text)({ isIndexed: "unique", db: { isNullable: true }, ...fieldKit.secret }),
    expiresAt: (0, import_fields23.timestamp)(),
    consumedAt: (0, import_fields23.timestamp)(),
    at: at(),
    ...trackingFields
  }
});
var AuditEvent = (0, import_core15.list)({
  access: commandList(permissions.canManageSettings),
  ui: commandUi({ labelField: "action", listView: { initialColumns: ["action", "subjectKind", "subjectId", "actor", "at"] } }),
  fields: {
    actor: userRef(),
    action: (0, import_fields23.text)({ validation: { isRequired: true }, isIndexed: true }),
    subjectKind: (0, import_fields23.text)({ isIndexed: true }),
    subjectId: (0, import_fields23.text)(),
    before: (0, import_fields23.json)(),
    after: (0, import_fields23.json)(),
    at: at(),
    ...trackingFields
  }
});
var NotificationLog = (0, import_core15.list)({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: "kind", listView: { initialColumns: ["kind", "channel", "to", "status", "createdAt"] } }),
  fields: {
    kind: (0, import_fields23.text)({ validation: { isRequired: true }, isIndexed: true }),
    channel: choice(["email", "sms"], "email"),
    to: (0, import_fields23.text)(),
    subject: (0, import_fields23.text)(),
    body: longText(),
    link: (0, import_fields23.text)(),
    status: choice(["sent", "failed", "skipped", "unknown"], "skipped", { isIndexed: true }),
    error: (0, import_fields23.text)(),
    customer: (0, import_fields23.relationship)({ ref: "Customer" }),
    order: (0, import_fields23.relationship)({ ref: "Order" }),
    stop: (0, import_fields23.relationship)({ ref: "DeliveryStop" }),
    invoice: (0, import_fields23.relationship)({ ref: "Invoice" }),
    claim: (0, import_fields23.relationship)({ ref: "Claim" }),
    deliveryKey: (0, import_fields23.text)({ isIndexed: "unique", validation: { isRequired: true }, ...fieldKit.secret }),
    ...trackingFields
  }
});
var MessageTemplate = (0, import_core15.list)({
  access: configList(permissions.canManageSettings, { delete: false }),
  ui: { labelField: "kind", hideDelete: true, listView: { initialColumns: ["kind", "isEnabled", "emailSubject"] } },
  fields: {
    kind: (0, import_fields23.text)({ isIndexed: "unique", validation: { isRequired: true } }),
    smsText: longText(),
    emailSubject: (0, import_fields23.text)(),
    emailBody: longText(),
    isEnabled: flag2(true),
    ...trackingFields
  }
});
var JobRun = (0, import_core15.list)({
  access: commandList(permissions.canManageSettings),
  ui: commandUi({ labelField: "name", listView: { initialColumns: ["name", "startedAt", "finishedAt"] } }),
  fields: {
    name: (0, import_fields23.text)({ validation: { isRequired: true }, isIndexed: true }),
    startedAt: (0, import_fields23.timestamp)(),
    finishedAt: (0, import_fields23.timestamp)(),
    result: (0, import_fields23.json)(),
    leaseUntil: (0, import_fields23.timestamp)(),
    ...trackingFields
  }
});

// features/keystone/models/index.ts
var models = {
  User,
  Role,
  OAuthApp,
  OAuthToken,
  // business.ts
  StoreSettings,
  Location,
  ClosedDate,
  RackLocation,
  AssemblySlot,
  Counter,
  // catalog.ts
  ServiceSection,
  Product,
  PriceList,
  PriceListEntry,
  Upcharge,
  ItemNoteOption,
  PreferenceOption,
  ReleaseForm,
  PromoCode,
  // people.ts
  Customer,
  CustomerAddress,
  BusinessAccount,
  AccountContact,
  SavedCard,
  // orders.ts
  Order,
  OrderLine,
  Garment,
  GarmentEvent,
  OrderEvent,
  OrderAdjustment,
  OrderPhoto,
  // plant.ts
  AlterationTask,
  TransferBatch,
  OutsourceVendor,
  OutsourceJob,
  GarmentLabel,
  // delivery.ts
  Route,
  RouteSlot,
  DeliveryStop,
  StopEvent,
  RouteRun,
  RecurringPickup,
  LockerSite,
  // money.ts
  PaymentProvider,
  Payment,
  PaymentAllocation,
  Refund,
  CreditEntry,
  Invoice,
  DayClose,
  DrawerPayout,
  PaymentWebhookEvent,
  // issues.ts
  OrderIssue,
  Claim,
  ClaimLine,
  // platform.ts
  IdempotencyKey,
  ManagerApproval,
  AuditEvent,
  NotificationLog,
  MessageTemplate,
  JobRun
};

// features/keystone/index.ts
var import_session = require("@keystone-6/core/session");

// features/keystone/mutations/index.ts
var import_schema = require("@graphql-tools/schema");

// features/keystone/mutations/redirectToInit.ts
async function redirectToInit(root, args, context) {
  const userCount = await context.sudo().query.User.count({});
  if (userCount === 0) {
    return true;
  }
  return false;
}
var redirectToInit_default = redirectToInit;

// features/keystone/mutations/index.ts
var graphql = String.raw;
function extendGraphqlSchema(baseSchema) {
  return (0, import_schema.mergeSchemas)({
    schemas: [baseSchema],
    typeDefs: graphql`
      type Query {
        redirectToInit: Boolean
      }
    `,
    resolvers: {
      Query: {
        redirectToInit: redirectToInit_default
      }
    }
  });
}

// features/keystone/lib/mail.ts
var import_nodemailer = require("nodemailer");
function getBaseUrlForEmails() {
  if (process.env.SMTP_STORE_LINK) {
    return process.env.SMTP_STORE_LINK;
  }
  console.warn("SMTP_STORE_LINK not set. Please add SMTP_STORE_LINK to your environment variables for email links to work properly.");
  return "";
}
var transport = (0, import_nodemailer.createTransport)({
  // @ts-ignore
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD
  }
});
function passwordResetEmail({ url }) {
  const backgroundColor = "#f9f9f9";
  const textColor = "#444444";
  const mainBackgroundColor = "#ffffff";
  const buttonBackgroundColor = "#346df1";
  const buttonBorderColor = "#346df1";
  const buttonTextColor = "#ffffff";
  return `
    <body style="background: ${backgroundColor};">
      <table width="100%" border="0" cellspacing="20" cellpadding="0" style="background: ${mainBackgroundColor}; max-width: 600px; margin: auto; border-radius: 10px;">
        <tr>
          <td align="center" style="padding: 10px 0px 0px 0px; font-size: 18px; font-family: Helvetica, Arial, sans-serif; color: ${textColor};">
            Please click below to reset your password
          </td>
        </tr>
        <tr>
          <td align="center" style="padding: 20px 0;">
            <table border="0" cellspacing="0" cellpadding="0">
              <tr>
                <td align="center" style="border-radius: 5px;" bgcolor="${buttonBackgroundColor}"><a href="${url}" target="_blank" style="font-size: 18px; font-family: Helvetica, Arial, sans-serif; color: ${buttonTextColor}; text-decoration: none; border-radius: 5px; padding: 10px 20px; border: 1px solid ${buttonBorderColor}; display: inline-block; font-weight: bold;">Reset Password</a></td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding: 0px 0px 10px 0px; font-size: 16px; line-height: 22px; font-family: Helvetica, Arial, sans-serif; color: ${textColor};">
            If you did not request this email you can safely ignore it.
          </td>
        </tr>
      </table>
    </body>
  `;
}
async function sendPasswordResetEmail(resetToken, to, baseUrl) {
  const frontendUrl = baseUrl || getBaseUrlForEmails();
  const info = await transport.sendMail({
    to,
    from: process.env.SMTP_FROM,
    subject: "Your password reset token!",
    html: passwordResetEmail({
      url: `${frontendUrl}/dashboard/reset?token=${resetToken}`
    })
  });
  if (process.env.MAIL_USER?.includes("ethereal.email")) {
    console.log(`\u{1F4E7} Message Sent!  Preview it at ${(0, import_nodemailer.getTestMessageUrl)(info)}`);
  }
}

// features/keystone/mcp-oauth/session.ts
async function resolveMcpAccessToken(context, token, listKey = "User") {
  try {
    const sudo = context.sudo();
    const record = await sudo.db.OAuthToken.findOne({ where: { token: digestToken(token) } });
    if (!record || record.tokenType !== "access_token" || record.isRevoked !== "false" || !record.userId || !record.expiresAt || new Date(record.expiresAt).getTime() <= Date.now()) {
      return void 0;
    }
    const app = await sudo.db.OAuthApp.findOne({ where: { clientId: record.clientId } });
    if (!app || app.status !== "active") return void 0;
    const mcp = {
      clientId: record.clientId,
      scopes: storedScopes(record.scopes),
      tokenId: String(record.id)
    };
    return { itemId: String(record.userId), listKey, mcp };
  } catch {
    return void 0;
  }
}
function withMcpBearerSessions(strategy, listKey = "User") {
  return {
    ...strategy,
    async get({ context }) {
      const token = bearerToken(context?.req?.headers?.authorization);
      if (isMcpAccessToken(token)) return resolveMcpAccessToken(context, token, listKey);
      return strategy.get({ context });
    }
  };
}

// features/keystone/lib/storage.ts
var import_node_path = __toESM(require("node:path"));
function fileStorage(type = "file", env = process.env) {
  if (env.S3_BUCKET_NAME) {
    return {
      kind: "s3",
      type,
      bucketName: env.S3_BUCKET_NAME,
      region: env.S3_REGION || "us-east-1",
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      endpoint: env.S3_ENDPOINT || void 0,
      forcePathStyle: true,
      signed: { expiry: 3600 }
    };
  }
  return {
    kind: "local",
    type,
    storagePath: uploadDir(type, env),
    // Not a public path: the guarded route above serves the bytes.
    generateUrl: (file2) => `/api/files/stored${file2}`,
    serverRoute: null
  };
}
function uploadDir(type = "file", env = process.env) {
  return import_node_path.default.resolve(env.UPLOAD_DIR || ".uploads", type === "image" ? "images" : "files");
}

// features/keystone/index.ts
var databaseURL = process.env.DATABASE_URL || "file:./keystone.db";
function requiredEnv(name2) {
  const value = process.env[name2];
  if (!value) throw new Error(`${name2} is required`);
  return value;
}
var sessionSecret = requiredEnv("SESSION_SECRET");
if (sessionSecret.length < 32) {
  throw new Error("SESSION_SECRET must be at least 32 characters long");
}
var sessionConfig = {
  maxAge: 60 * 60 * 24 * 360,
  // How long they stay signed in?
  secret: sessionSecret
};
var { withAuth } = (0, import_auth.createAuth)({
  listKey: "User",
  identityField: "email",
  secretField: "password",
  initFirstItem: {
    fields: ["name", "email", "password"],
    // The first account on a deployment is the owner of the business.
    itemData: { role: { create: { ...OWNER_ROLE } } }
  },
  passwordResetLink: {
    async sendToken(args) {
      await sendPasswordResetEmail(args.token, args.identity);
    }
  },
  sessionData: `
    name
    email
    isActive
    locations { id }
    defaultLocation { id }
    role {${ROLE_SESSION_FIELDS}
    }
  `
});
var keystone_default = withAuth(
  (0, import_core17.config)({
    db: {
      provider: "postgresql",
      url: databaseURL
    },
    lists: models,
    storage: { dc_files: fileStorage("file"), dc_images: fileStorage("image") },
    ui: {
      isAccessAllowed: ({ session }) => Boolean(session?.data.isActive !== false && session?.data.role?.canAccessDashboard)
    },
    // MCP OAuth bearer tokens resolve to the approving user; everything else is unchanged.
    session: withMcpBearerSessions((0, import_session.statelessSessions)(sessionConfig)),
    graphql: {
      extendGraphqlSchema
    }
  })
);

// keystone.ts
var keystone_default2 = keystone_default;
//# sourceMappingURL=config.js.map
