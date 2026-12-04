import { type RefObject, useRef } from "react";

/**
 * The focus of a revoke confirmation whose action leaves the page once the
 * revocation succeeded: closing it then moves the focus to `target`, instead
 * of to the removed action. Call `revoked` once the revocation succeeded,
 * `reset` when the confirmation opens again, and pass `onCloseAutoFocus` to
 * the content of the confirmation. A confirmation closed without a
 * revocation gives the focus back to its action.
 */
export function useFocusAfterRevoke(target: RefObject<HTMLElement | null>) {
  const done = useRef(false);

  return {
    revoked: () => {
      done.current = true;
    },
    reset: () => {
      done.current = false;
    },
    onCloseAutoFocus: (event: Event) => {
      if (done.current) {
        event.preventDefault();
        target.current?.focus();
      }
    },
  };
}
