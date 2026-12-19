import { z } from 'zod'

export const FORM_NAME = /^[a-z0-9][a-z0-9-]{0,49}$/
export const FORMS_DIR = '_forms/'
const MAX_BODY = 64 * 1024

const fieldSchema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,49}$/).refine((n) => n !== '_hp'),
  type: z.enum(['text', 'email', 'tel', 'textarea', 'select', 'checkbox']),
  required: z.boolean().optional(),
  maxLength: z.number().int().positive().max(MAX_BODY).optional(),
  options: z.array(z.string()).optional(),
})
const formSchema = z.object({ fields: z.array(fieldSchema).max(50), successMessage: z.string().max(1000).optional() })
export type FormDef = z.infer<typeof formSchema>

/** Parsea una definición `_forms/<nombre>.json`; devuelve el error legible si está mal formada. */
export function parseFormDef(text: string): { def: FormDef } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { error: 'JSON inválido' }
  }
  const r = formSchema.safeParse(raw)
  if (!r.success) return { error: r.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; ') }
  for (const f of r.data.fields) if (f.type === 'select' && !f.options?.length) return { error: `${f.name}: select sin options` }
  return { def: r.data }
}

