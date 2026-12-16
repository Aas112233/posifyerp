import { z } from 'zod'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')

/** `branchId` null = every branch. Overlap is the EXCLUDE constraint's decision, not this schema's. */
export const periodCreateSchema = z
  .object({ branchId: z.string().uuid().nullish(), startsOn: day, endsOn: day })
  .refine((period) => period.startsOn <= period.endsOn, { message: 'The period ends before it starts.', path: ['endsOn'] })

export type PeriodCreateInput = z.infer<typeof periodCreateSchema>
