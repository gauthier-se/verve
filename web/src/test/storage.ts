import { onTestFinished, vi } from "vitest";

/** Makes local storage throw on every access, as in a private window. */
export function denyStorage() {
  const denied = () => {
    throw new DOMException("The storage is not available.", "SecurityError");
  };
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(denied);
  }
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
}
