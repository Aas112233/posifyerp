"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EyeIcon, EyeOffIcon, Loader2Icon, MailIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

export function SignInForm() {
  const router = useRouter();
  const [showPassword, setShowPassword] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [failure, setFailure] = React.useState<{ message: string; code?: string } | null>(null);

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
        body: JSON.stringify({ email, password }),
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
    <div className="w-full max-w-md">
      <div className="mb-6 flex flex-col items-center gap-2 text-center">
        <div
          className="grid size-12 place-items-center rounded-xl bg-primary/10 text-xl font-bold text-primary"
          aria-hidden="true"
        >
          P
        </div>
        <h1 className="text-lg font-semibold">Posify</h1>
      </div>
      <Card className="shadow-lg">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">Welcome back</CardTitle>
          <CardDescription>Sign in to the back office</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <div className="relative">
                <MailIcon className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  className="pl-9"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  disabled={pending}
                />
              </div>
            </div>
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link href="/forgot-password" className="text-xs text-muted-foreground hover:text-foreground">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  className="pr-9"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  disabled={pending}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                </button>
              </div>
            </div>

            {failure ? (
              // `role="alert"` because `LOCKED_OUT` and "wrong password" need
              // different behaviour from the person reading them.
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {failure.message}
              </p>
            ) : null}

            <Button type="submit" className="w-full" size="lg" disabled={pending}>
              {pending ? <Loader2Icon className="size-4 animate-spin" /> : null}
              {pending ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
