"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EyeIcon, EyeOffIcon, MailIcon, UserRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/layout/theme-toggle";

const demoAccounts = [
  { role: "Owner", email: "owner@example.com", password: "Owner@123" },
  { role: "Manager", email: "manager@example.com", password: "Manager@123" },
  { role: "Cashier", email: "cashier@example.com", password: "Cashier@123" },
];

export function SignInForm() {
  const router = useRouter();
  const [showPassword, setShowPassword] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");

  function fill(account: (typeof demoAccounts)[number]) {
    setEmail(account.email);
    setPassword(account.password);
  }

  return (
    <div className="w-full max-w-5xl [&>*:not(.auth-wide)]:mx-auto [&>*:not(.auth-wide)]:max-w-md [&:has(.auth-wide)>*:not(.auth-wide)]:hidden">
      <div className="mb-6 flex flex-col items-center gap-2 text-center">
        <div className="grid size-12 place-items-center rounded-xl bg-primary/10 text-xl font-bold text-primary" aria-hidden="true">
          P
        </div>
        <h1 className="text-lg font-semibold">Posify</h1>
      </div>
      <div className="auth-wide mx-auto grid w-full max-w-md items-center gap-6 lg:max-w-none lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div>
          <div className="mb-6 flex flex-col items-center gap-2 text-center lg:hidden">
            <div className="grid size-12 place-items-center rounded-xl bg-primary/10 text-xl font-bold text-primary" aria-hidden="true">
              P
            </div>
            <h1 className="text-lg font-semibold">Posify</h1>
          </div>
          <Card className="shadow-lg">
            <CardHeader className="text-center">
              <CardTitle className="text-2xl font-bold">Welcome back</CardTitle>
              <CardDescription>Sign in</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  router.push("/dashboard");
                }}
              >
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
                    />
                  </div>
                </div>
                <div className="grid gap-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>
                    <Link href="#" className="text-xs text-muted-foreground hover:text-foreground">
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
                <Button type="submit" className="w-full" size="lg">
                  Sign in
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        <Card className="hidden bg-muted/40 lg:block">
          <CardHeader className="space-y-1">
            <CardTitle className="text-base">Demo accounts</CardTitle>
            <CardDescription>Pick an account to fill the sign-in form.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {demoAccounts.map((a) => (
              <button
                key={a.role}
                onClick={() => fill(a)}
                className="group flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary"
              >
                <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <UserRoundIcon className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{a.role}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {a.email} · {a.password}
                  </div>
                </div>
                <span className="shrink-0 text-xs font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
                  Fill &amp; sign in
                </span>
              </button>
            ))}
            <p className="pt-1 text-xs text-muted-foreground">
              Demo mode: deletes, settings changes and outgoing messages are disabled. Everything else works.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
