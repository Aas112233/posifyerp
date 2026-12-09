"use client";

import * as React from "react";

/**
 * Full-screen mode for a focused workspace such as the POS terminal.
 *
 * One piece of state drives two layers:
 *  1. `active` — the caller renders its subtree expanded so it covers the app
 *     shell (sidebar + header) inside the window;
 *  2. native full-screen — the browser is asked to drop tab chrome too, which is
 *     what a real register wants.
 *
 * `document.documentElement` is requested rather than the component subtree on
 * purpose: Radix dialogs, dropdowns and toasts portal to `document.body`, so a
 * subtree request would render those overlays outside the full-screen element
 * and hide them.
 *
 * Native full-screen can be refused (iframe sandbox, unfocused document, a
 * user-gesture requirement). Failures are ignored because the app-level
 * expansion still works, so the toggle never dead-ends.
 */
export function useFullScreen() {
  const [active, setActive] = React.useState(false);

  // Mirror the browser's own state, so Esc, F11 or its "exit full screen"
  // control collapse the app-level expansion too instead of leaving the button
  // stuck reading "Exit full screen".
  React.useEffect(() => {
    const onFullScreenChange = () => {
      if (!document.fullscreenElement) setActive(false);
    };
    document.addEventListener("fullscreenchange", onFullScreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullScreenChange);
  }, []);

  const enter = React.useCallback(() => {
    setActive(true);
    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }, []);

  const exit = React.useCallback(() => {
    setActive(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);

  const toggle = React.useCallback(
    () => (active ? exit() : enter()),
    [active, enter, exit],
  );

  return { active, enter, exit, toggle };
}
