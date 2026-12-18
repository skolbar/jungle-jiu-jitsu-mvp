import "server-only"

import { NextResponse } from "next/server"
import { z } from "zod"

export const uuidSchema = z.string().uuid()
export const beltSchema = z.enum(["white", "blue", "purple", "brown", "black"])
export const roleSchema = z.enum(["student", "admin"])
export const checkInStatusSchema = z.enum(["approved", "rejected"])

export const degreeSchema = z.coerce.number().int().min(0).max(4)
export const classQuantitySchema = z.coerce.number().int().min(1).max(500)

const trimmedString = (max: number) => z.string().trim().min(1).max(max)
const webUrl = z.string().trim().url().max(2048).refine((value) => {
  try {
    const url = new URL(value)
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}, { message: "Use an HTTP or HTTPS URL without credentials" })

export const createUserSchema = z.object({
  full_name: trimmedString(120),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(6).max(128),
  belt: beltSchema,
  degree: degreeSchema.default(0),
  role: roleSchema.default("student"),
})

export const legacyStudentCreateSchema = z.object({
  name: trimmedString(120),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  belt: beltSchema,
  degree: degreeSchema.default(0),
  classCount: z.coerce.number().int().min(0).max(10000).default(0),
})

export const legacyStudentUpdateSchema = legacyStudentCreateSchema.extend({
  id: uuidSchema,
})

export const studentPatchSchema = z
  .object({
    full_name: trimmedString(120).optional(),
    belt: beltSchema.optional(),
    degree: degreeSchema.optional(),
    expected_cycle: z.number().int().nonnegative().optional(),
    expected_total: z.number().int().nonnegative().optional(),
    expected_belt: beltSchema.optional(),
    expected_degree: degreeSchema.optional(),
    reset_cycle_classes: z.boolean().optional().default(false),
  })
  .refine((value) => value.full_name !== undefined || value.belt !== undefined || value.degree !== undefined, {
    message: "At least one field must be provided",
  })

export const progressCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("leave"), start: z.string().date(), end: z.string().date() }).strict(),
  z.object({ action: z.literal("reverse"), eventId: uuidSchema, reason: trimmedString(500) }).strict(),
]).refine(command => command.action !== "leave" || command.start <= command.end)

export const absenceRunSchema = z.object({ apply: z.boolean().default(false) }).strict()

export const addClassesSchema = z.object({
  quantity: classQuantitySchema,
})

export const createAttendanceSchema = z.object({
  studentId: uuidSchema,
  date: z
    .string()
    .trim()
    .optional()
    .refine((value) => !value || z.string().datetime({ offset: true }).safeParse(value).success || z.string().date().safeParse(value).success, {
      message: "Invalid date",
    }),
})

export const checkInDecisionSchema = z.object({
  id: uuidSchema,
  status: checkInStatusSchema,
})

export const bulkCheckInDecisionSchema = z.object({
  ids: z.array(uuidSchema).min(1).max(1000).refine(ids => new Set(ids).size === ids.length).optional(),
  status: checkInStatusSchema,
})

export const announcementCreateSchema = z.object({
  title: trimmedString(160),
  message: trimmedString(5000),
})

export const contentCreateSchema = z.object({
  title: trimmedString(160),
  description: z.string().trim().max(1000).optional().default(""),
  type: trimmedString(50),
  url: webUrl,
  required_belt: beltSchema,
  required_degree: degreeSchema.default(0),
  module_slug: z.string().trim().min(1).max(120).regex(/^[a-z0-9-]+$/i),
  category: trimmedString(80),
})

export const profileUpdateSchema = z
  .object({
    full_name: trimmedString(120).optional(),
    avatar_url: webUrl.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  })

export const passwordUpdateSchema = z.object({
  newPassword: z.string().min(6).max(128),
})

export const partnerPayloadSchema = z.object({
  image_url: webUrl,
  caption: z.string().trim().max(280).default(""),
  is_featured: z.boolean().default(false),
  is_active: z.boolean().default(true),
  display_order: z.coerce.number().int().min(0).max(100000).default(0),
})

export const studentPasswordResetSchema = z.object({
  newPassword: z.string().min(6).max(128),
})

export const beltLockSchema = z.object({
  belt: beltSchema,
  degree: degreeSchema,
})

export async function parseJsonBody<TSchema extends z.ZodType>(
  request: Request,
  schema: TSchema,
): Promise<{ data: z.infer<TSchema> } | { response: NextResponse }> {
  let body: unknown

  try {
    // Enforce the limit while streaming, including requests without Content-Length.
    const reader = request.body?.getReader()
    if (!reader) throw new Error("Missing body")
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 64 * 1024) {
          await reader.cancel()
          return { response: NextResponse.json({ error: "Request body too large" }, { status: 413 }) }
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    return { response: NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }) }
  }

  const parsed = schema.safeParse(body)

  if (!parsed.success) {
    return {
      response: NextResponse.json(
        {
          error: "Invalid request body",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      ),
    }
  }

  return { data: parsed.data }
}
