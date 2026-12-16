"use client"

// The two dialogs that change a credential, and the password suggestion that supports them.
//
// WHY THESE ARE DIALOGS ON THEIR OWN ROW ACTIONS AND NOT FIELDS ON THE EDIT FORM
//   The register's edit form changes what a person IS: name, role, branch, start day. These change
//   what a person can DO: sign in at a desk, sign in at a till. The second kind of change revokes
//   every session the person has, and a dialog that quietly logged somebody out of three devices in
//   among a name correction would be a side effect hidden in an unrelated form.
//
// WHY THE PASSWORD FIELD IS NOT TYPE="PASSWORD"
//   Nobody types this password into anything. A manager reads it out over a counter or writes it on a
//   card and hands it over, and masking a value that is about to be read aloud produces a typo with a
//   mask over it. The field is visible; the value is never sent until submit, never returned by the
//   server, and never written to the audit row.
//
// WHY THE SUGGESTED PHRASE IS MADE IN THE BROWSER
//   A server endpoint that hands out a password would put the credential in a response body, a Next
//   route log and possibly a cache — three places a secret has no business being. Four words and two
//   digits assembled from `crypto.getRandomValues` in a click handler are the same strength for the
//   only party that needs it, and the value exists in exactly one place: the field the manager is
//   reading. It is a starting point, not a policy — typing your own is the normal path.

import * as React from "react"
import { toast } from "sonner"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import { FormDialog } from "@/components/shared/form-dialog"
import { TextInput } from "@/components/shared/form-field"
import { setCounter, setSignInPassword } from "@/lib/api/staff"
import { useIdempotencyKey } from "@/lib/api/use-idempotency-key"

const SUGGESTED_WORDS = [
  "amber", "anchor", "basket", "beacon", "bridge", "cedar", "circle", "cobalt", "compass", "copper",
  "domain", "ebony", "ember", "fabric", "garden", "granite", "harbour", "hollow", "indigo", "ivory",
  "jasmine", "lantern", "ledger", "marble", "meadow", "nectar", "nomad", "onyx", "orbit", "pantry",
  "pedal", "quartz", "raven", "ribbon", "saffron", "solar", "summit", "tundra", "velvet", "walnut",
]

/**
 * Four words and two digits: about 4·log2(40) + 6.6 ≈ 31 bits of a wordlist the caller can see, which
 * is not a strong password and is not pretending to be one. It is a phrase the person can read, type
 * and remember on a shift, and it is 12 characters or more by construction — the minimum the server
 * would accept anyway. Change it on the first day, which the dialog says.
 */
function suggestPassphrase(): string {
  const pool = new Uint32Array(SUGGESTED_WORDS.length + 1)
  crypto.getRandomValues(pool)
  const words: string[] = []
  for (let index = 0; index < 4; index += 1) {
    words.push(SUGGESTED_WORDS[pool[index] % SUGGESTED_WORDS.length])
  }
  const digits = String(pool[4] % 100).padStart(2, "0")
  return `${words.join("-")}-${digits}`
}

// ---------------------------------------------------------------------------
// The sign-in password
// ---------------------------------------------------------------------------

const passwordSchema = z
  .object({
    password: z.string().min(12, "A password needs at least 12 characters."),
    confirm: z.string().min(1, "Type it twice. Somebody else has to be able to read it off the screen."),
  })
  .superRefine((values, issue) => {
    if (values.confirm !== values.password) {
      issue.addIssue({ code: "custom", path: ["confirm"], message: "The two entries do not match." })
    }
  })

type PasswordValues = z.infer<typeof passwordSchema>

export function SignInPasswordDialog({
  person,
  open,
  onOpenChange,
  onSaved,
}: {
  person: { id: string; name: string; status: string; canSignIn: boolean } | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const key = useIdempotencyKey("staff-password")

  async function submit(values: PasswordValues) {
    if (!person) return
    await setSignInPassword(person.id, values.password, key.current)
    // A new intent, a new key: the next person's password is not a retry of this one.
    key.rotate()
    onSaved?.()
  }

  return (
    <FormDialog
      key={person?.id ?? "no-person"}
      open={open}
      onOpenChange={onOpenChange}
      hideTrigger
      trigger={person?.canSignIn ? "Reset password" : "Give a sign-in"}
      title={person?.canSignIn ? `Reset the sign-in for ${person.name}` : `Give ${person?.name ?? "them"} a sign-in`}
      description={
        person?.status === "invited"
          ? "This person is on the register with no credential. A password is what turns that row into an account that can sign in."
          : "Their existing password stops working immediately, on every device they are signed in to."
      }
      submitLabel="Save password"
      successMessage="Sign-in saved"
      schema={passwordSchema}
      defaultValues={{ password: "", confirm: "" }}
      onSubmit={submit}
    >
      {({ control, setValue }) => (
        <>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <TextInput
                control={control}
                name="password"
                label="Password"
                required
                description="At least 12 characters. Read it out or write it down — it is shown on purpose, and the server never sends it back."
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const phrase = suggestPassphrase()
                setValue("password", phrase, { shouldValidate: true })
                setValue("confirm", phrase, { shouldValidate: true })
              }}
            >
              Suggest
            </Button>
          </div>
          <TextInput control={control} name="confirm" label="Type it again" required />
        </>
      )}
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// The counter code and PIN
// ---------------------------------------------------------------------------

const counterSchema = z.object({
  counterId: z
    .string()
    .trim()
    .min(2, "A counter code needs at least two characters.")
    .max(24)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "Use letters, numbers, hyphens or underscores — it is typed at a till."),
  pin: z.string().regex(/^\d{4,12}$/, "A counter PIN is 4 to 12 digits."),
})

type CounterValues = z.infer<typeof counterSchema>

export function CounterDialog({
  person,
  open,
  onOpenChange,
  onSaved,
}: {
  person: { id: string; name: string; counterId: string | null; hasPin: boolean; canSignIn: boolean } | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const key = useIdempotencyKey("staff-counter")

  async function submit(values: CounterValues) {
    if (!person) return
    const outcome = await setCounter(person.id, { counterId: values.counterId, pin: values.pin }, key.current)
    key.rotate()
    onSaved?.()
    // The number is the part of the answer the manager cannot get from anywhere else: it says how
    // many devices just had to sign in again.
    if (outcome.sessionsRevoked > 0) {
      toast.info(`${person.name} was signed out of ${outcome.sessionsRevoked} device${outcome.sessionsRevoked === 1 ? "" : "s"}.`)
    }
  }

  return (
    <FormDialog
      key={person?.id ?? "no-person"}
      open={open}
      onOpenChange={onOpenChange}
      hideTrigger
      trigger={person?.counterId ? "Change till details" : "Give a till code"}
      title={`Counter code for ${person?.name ?? "this person"}`}
      description={
        person && !person.canSignIn
          ? "They also need a sign-in password: a till refuses an account that is not active, whatever PIN it is typed with."
          : "They will type this code at the till, then the PIN. Setting a PIN signs them out of every till and device."
      }
      submitLabel="Save counter details"
      successMessage="Counter details saved"
      schema={counterSchema}
      defaultValues={person ? { counterId: person.counterId ?? "", pin: "" } : { counterId: "", pin: "" }}
      onSubmit={submit}
    >
      {({ control }) => (
        <>
          <TextInput
            control={control}
            name="counterId"
            label="Counter code"
            required
            description="The number on their card. It is matched case-insensitively, so it is stored in upper case."
          />
          <TextInput control={control} name="pin" label="PIN" required description="4 to 12 digits. It is hashed, never stored as typed." />
        </>
      )}
    </FormDialog>
  )
}
