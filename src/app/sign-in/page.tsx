import type { Metadata } from "next";
import Image from "next/image";
import { SignInForm } from "@/components/auth/sign-in-form";
import { ThemeToggle } from "@/components/layout/theme-toggle";

export const metadata: Metadata = {
  title: "Posify — Sign in",
};

// The backdrop is a single decorative bitmap behind a glass card. It is a
// background, not content: `alt=""` and `aria-hidden` keep it out of the
// accessibility tree, and `priority` is right here because this is the first
// paint of the whole application.
//
// The image is light silk, so dark mode does not swap the file — it drops the
// image to a dimmed, low-opacity layer over the dark background and lets the
// theme show through. One asset, one download, both themes.
export default function SignInPage() {
  return (
    <div className="relative flex min-h-svh flex-col items-center justify-center overflow-hidden p-4">
      <Image
        src="/login-backdrop.jpg"
        alt=""
        aria-hidden="true"
        fill
        priority
        sizes="100vw"
        className="pointer-events-none select-none object-cover [filter:contrast(0.92)_brightness(1.05)] dark:opacity-20 dark:[filter:brightness(0.55)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-background/30 bg-gradient-to-b from-background/10 via-transparent to-background/30 dark:bg-background/60 dark:from-background/40 dark:via-background/50 dark:to-background/80"
      />
      <div className="absolute right-3 top-3 z-20">
        <ThemeToggle />
      </div>
      <SignInForm />
    </div>
  );
}
