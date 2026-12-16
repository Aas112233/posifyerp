"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EyeIcon, EyeOffIcon, Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Sign-in now asks the server, which is the difference between a login screen and
// a login-shaped screen. This form used to call `router.push("/dashboard")` after
// checking nothing, and printed three working passwords on the page for anyone to
// read. Neither is a control.
//
// WHAT THE CLIENT MAY DECIDE: nothing. Permissions come from
// `app_sessions → staff → role_permissions`, read on every request, so a role
// change lands on the next click rather than the next login. Hiding a button here
// is a courtesy; the refusal happens in `lib/server/http/route.ts`.
//
// THE HEADER `x-posify-request` is not decoration. A cross-origin HTML form cannot
// set custom headers, so requiring one — alongside the SameSite=Lax cookie and the
// Origin check server-side — means a forged request has to defeat all three at
// once. This file builds those headers in one place so no future call forgets them.
//
// "REMEMBER ME" SENDS A BOOLEAN, NOT A DURATION. The server owns how long a
// remembered session lives (`POSIFY_SESSION_REMEMBER_HOURS`); a form that could
// name its own lifetime would be choosing its own security policy.

const REQUEST_HEADER = "x-posify-request";

type SignInData = { staff: { name: string; roleName: string }; expiresAt: string };
type FailureBody = {
  error?: { code?: string; message?: string; details?: { retryAfterSeconds?: number } };
};

/**
 * Where a post-sign-in redirect may point.
 *
 * `?next=` is written by `proxy.ts` so a bookmarked report is not lost, and it is
 * attacker-controllable text the moment someone sends a cashier a link. Only a
 * root-relative path survives, and the double-slash test is what stops
 * `//evil.example` from being treated as internal.
 */
function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  return value;
}

// One input treatment, used twice, so the email and password fields cannot drift
// apart. The neutral focus ring is deliberate: this screen is monochrome, and a
// blue ring on a black-and-white card reads as a different product.
const FIELD_CLASS =
  "h-11 rounded-lg border-input/80 bg-white/70 px-3.5 text-sm shadow-xs placeholder:text-muted-foreground/70 focus-visible:border-foreground/30 focus-visible:ring-foreground/10 dark:bg-white/5";

export function SignInForm() {
  const router = useRouter();
  const [showPassword, setShowPassword] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [remember, setRemember] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [failure, setFailure] = React.useState<{ message: string; code?: string } | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Why is this person here? Either the session died (`session-redirect.ts` sent them, with
  // `reason=expired`) or they signed themselves out (`app-sidebar.tsx`, `reason=signed-out`). Without
  // the sentence, a forced sign-out is indistinguishable from a crash or a second device logging in,
  // and the reasonable conclusion is that the app is unreliable.
  //
  // Read in an effect rather than during render on purpose: this page is prerendered, so a value
  // pulled from `window.location` while rendering is a different value on the server than in the
  // browser. That is the same class of bug as a render-time `crypto.randomUUID()`.
  React.useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get("reason");
    if (reason === "expired") setNotice("Your session ended, so you were signed out. Nothing you had typed on that page was saved.");
    else if (reason === "signed-out") setNotice("You are signed out.");
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    // A double Enter would otherwise fire two sign-ins and mint two sessions.
    if (pending) return;
    setPending(true);
    setFailure(null);

    try {
      const response = await fetch("/api/v1/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json", [REQUEST_HEADER]: "1" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password, remember }),
      });

      const payload = (await response.json().catch(() => null)) as FailureBody | null;

      if (!response.ok) {
        const message = payload?.error?.message ?? "Could not sign in. Try again.";
        const seconds = payload?.error?.details?.retryAfterSeconds;
        setFailure({ message, code: payload?.error?.code });
        toast.error(seconds ? `${message} (${seconds}s)` : message);
        return;
      }

      const data = (payload as unknown as { data: SignInData }).data;
      toast.success(`Welcome back, ${data.staff.name}`);
      // refresh() after push(): the server has to re-render with the new cookie, or
      // the shell it hands over still believes nobody is signed in.
      router.push(safeNext(new URLSearchParams(window.location.search).get("next")));
      router.refresh();
    } catch {
      // A network failure is not a wrong password and must never be reported as
      // one: a cashier told their password is wrong retypes it and locks the account.
      setFailure({ message: "The server could not be reached. Nothing was changed." });
      toast.error("The server could not be reached. Check the connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative z-10 w-full max-w-[420px]">
      {/* The panel is glass over a photographic backdrop, so it needs all three
          of: a translucent fill (texture shows through), a heavy blur (texture
          never competes with text) and an inset top highlight (a light edge, the
          way a real pane catches light). Without the highlight it reads as a flat
          grey box pasted on a photo. */}
      <div className="rounded-2xl border border-white/70 bg-card/70 p-7 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.75),0_30px_80px_-34px_rgba(15,23,42,0.5)] backdrop-blur-2xl backdrop-saturate-150 sm:p-8 dark:border-white/10 dark:bg-card/60 dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_30px_80px_-34px_rgba(0,0,0,0.9)]">
        <div className="mb-7 text-center">
          <h1 className="text-[2rem] font-bold leading-[1.15] tracking-tight">Welcome back</h1>
          <p className="mt-2 text-sm text-muted-foreground">Sign in to your account</p>
        </div>

        {/* `role="status"` because the sentence appears after the page has already loaded, and a
            screen reader should read it rather than leave the person to rediscover it. */}
        {notice && (
          <p
            role="status"
            className="-mt-4 mb-6 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-center text-sm text-muted-foreground"
          >
            {notice}
          </p>
        )}

        <form className="space-y-5" onSubmit={onSubmit}>
          <div className="grid gap-2">
            <Label htmlFor="email" className="text-[0.8125rem] font-medium">
              Email
            </Label>
            <Input
              id="email"
              type="email"
              placeholder="you@company.com"
              className={FIELD_CLASS}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={failure ? true : undefined}
              required
              disabled={pending}
            />
          </div>

          <div className="grid gap-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="password" className="text-[0.8125rem] font-medium">
                Password
              </Label>
              <Link
                href="/forgot-password"
                className="text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter your password"
                className={`${FIELD_CLASS} pr-11`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                aria-invalid={failure ? true : undefined}
                required
                disabled={pending}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-foreground/10 focus-visible:outline-none"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                tabIndex={-1}
              >
                {showPassword ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Checkbox
              id="remember"
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked)}
              disabled={pending}
              // The stock border is `--input`, which is nearly white: on a white
              // glass card the box disappears entirely. The unchecked state has to
              // be visible or the control is not there.
              className="border-foreground/35 bg-white/60 dark:bg-white/10"
            />
            <Label
              htmlFor="remember"
              className="cursor-pointer text-[0.8125rem] font-normal text-muted-foreground"
            >
              Remember me for 30 days
            </Label>
          </div>

          {failure ? (
            // `role="alert"` because `LOCKED_OUT` and "wrong password" need
            // different behaviour from the person reading them.
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {failure.message}
            </p>
          ) : null}

          <Button
            type="submit"
            className="h-11 w-full rounded-lg bg-foreground text-[0.9375rem] font-medium text-background hover:bg-foreground/85 focus-visible:ring-foreground/20"
            disabled={pending}
          >
            {pending ? <Loader2Icon className="size-4 animate-spin" /> : null}
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <p className="mt-6 text-center text-[0.8125rem] text-muted-foreground">
          Don&apos;t have an account?{" "}
          {/* No "Sign up" link: accounts here are created by a manager, and a link
              to a page that does not exist is a worse answer than none. */}
          <span className="font-semibold text-foreground">Ask your administrator</span>
        </p>
      </div>

      <p className="mt-6 text-center text-[0.6875rem] font-medium tracking-[0.2em] text-foreground/30 uppercase">
        Posify
      </p>
    </div>
  );
}
