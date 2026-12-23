import { z } from "zod";
import {
  guestPageHistorySchema,
  guestPageSchema,
  propertyLogoSchema,
} from "./guest-page";
// Compatibility bounds for stored staff grants. Authorization uses the staff
// flag, so these timestamps never impose a time window on staff access.
export const STAFF_ACCESS_START = "1970-01-01T00:00:00.000Z";
export const STAFF_ACCESS_END = "9999-12-31T23:59:59.999Z";
export const guestLinksSchema = z.object({
  defaultCheckinLink: z
    .union([
      z.literal(""),
      z
        .url()
        .refine(
          (value) => ["https:", "http:"].includes(new URL(value).protocol),
          "Use an HTTP or HTTPS link",
        ),
    ])
    .default(""),
  defaultInstructionsLink: z
    .union([
      z.literal(""),
      z
        .url()
        .refine(
          (value) => ["https:", "http:"].includes(new URL(value).protocol),
          "Use an HTTP or HTTPS link",
        ),
    ])
    .default(""),
});
export const propertySchema = z.object({
  active: z.boolean().default(true),
  ...guestLinksSchema.shape,
  logo: propertyLogoSchema.optional(),
  guestPage: guestPageSchema.optional(),
  guestPageHistory: guestPageHistorySchema.optional(),
  guestPageUpdatedAt: z.iso.datetime().optional(),
  name: z.string().min(1).max(120),
  timezone: z.string().refine((v) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, "Invalid timezone"),
  checkIn: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .default("15:00"),
  checkOut: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .default("11:00"),
});
const webhookConfig = z.record(z.string(), z.string());
export const doorConnectionSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  integration: z.literal("webhook"),
  config: webhookConfig,
});
const namedConfigs = z
  .strictObject({
    active: z.number().int().nonnegative(),
    profiles: z
      .array(
        doorConnectionSchema.extend({
          integration:
            doorConnectionSchema.shape.integration.default("webhook"),
        }),
      )
      .min(1),
  })
  .refine(
    ({ active, profiles }) => active < profiles.length,
    "Select an active configuration",
  )
  .refine(
    ({ profiles }) =>
      new Set(profiles.map((p) => p.name.toLowerCase())).size ===
      profiles.length,
    "Configuration names must be unique",
  );
export type NamedConfigs = z.infer<typeof namedConfigs>;
export type DoorConfig = NamedConfigs | Record<string, string>;

function isNamedConfig(config: DoorConfig): config is NamedConfigs {
  return Array.isArray(config.profiles);
}

export function doorConfigurations(config: DoorConfig): NamedConfigs {
  if (isNamedConfig(config)) {
    // Older encrypted profiles predate per-connection integration types.
    return namedConfigs.parse(config);
  }
  if (!Object.keys(config).length) return { active: 0, profiles: [] };
  return {
    active: 0,
    profiles: [{ name: "Default", integration: "webhook", config }],
  };
}

export const doorSchema = z.object({
  propertyId: z.string(),
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  description: z.string().max(5000).default(""),
  descriptionTranslations: z
    .record(z.string(), z.string().max(5000))
    .default({}),
  photos: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        url: z
          .string()
          .max(1500000)
          .regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/),
        alt: z.string().max(300).default(""),
      }),
    )
    .max(4)
    .default([]),
  primaryPhotoId: z.string().nullable().default(null),
  order: z.number().int().nonnegative().default(0),
  common: z.boolean().default(false),
  singleUse: z.boolean().default(false),
  integration: z.enum(["none", "webhook"]),
  config: z.union([namedConfigs, webhookConfig]),
  translations: z.record(z.string(), z.string()).default({}),
});
export const grantSchema = z
  .object({
    doorId: z.string(),
    start: z.iso.datetime().transform((v) => new Date(v).toISOString()),
    end: z.iso.datetime().transform((v) => new Date(v).toISOString()),
    singleUse: z.boolean(),
    active: z.boolean().optional(),
  })
  .refine((v) => v.start < v.end, "Start must precede end");
export const codeSchema = z.object({
  staff: z.boolean().default(false),
  propertyId: z.string(),
  label: z.string().min(1).max(200),
  notes: z.string().max(5000).default(""),
  checkinLink: z.string().default(""),
  instructionsLink: z.string().default(""),
  grants: z.array(grantSchema),
  breakfast: z
    .object({
      total: z.number().int().nonnegative(),
      start: z.iso.date(),
      end: z.iso.date(),
    })
    .refine((v) => v.start <= v.end)
    .nullable()
    .default(null),
});
// Staff API clients may omit timestamps; dated guest grants still require them.
export const codeInputSchema = z.union([
  codeSchema.extend({
    staff: z.literal(true),
    grants: z.array(
      z
        .object({
          ...grantSchema.shape,
          start: z
            .unknown()
            .transform(() => STAFF_ACCESS_START)
            .default(STAFF_ACCESS_START),
          end: z
            .unknown()
            .transform(() => STAFF_ACCESS_END)
            .default(STAFF_ACCESS_END),
        })
        .refine((g) => g.start < g.end, "Start must precede end"),
    ),
  }),
  codeSchema,
]);
export type AccessCodeDraft = z.input<typeof codeSchema>;
export type DeviceResult = {
  status: "accepted" | "failed" | "uncertain";
  detail: string;
};
export const defaultTemplates = {
  en: {
    access:
      "Hello {{guest}},\nHere is your door access link:\n{{link}}\nPlease check each door’s validity and single-use notice.",
    checkin:
      "Hello {{guest}},\nPlease complete online check-in:\n{{checkinLink}}",
    instructions:
      "Hello {{guest}},\nYour arrival instructions:\n{{instructionsLink}}",
  },
  it: {
    access:
      "Ciao {{guest}},\nEcco il link per accedere alle porte:\n{{link}}\nControlla la validità e gli avvisi di uso singolo.",
    checkin: "Ciao {{guest}},\nCompleta il check-in online:\n{{checkinLink}}",
    instructions:
      "Ciao {{guest}},\nLe istruzioni per il tuo arrivo:\n{{instructionsLink}}",
  },
};
export function localDate(timezone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
