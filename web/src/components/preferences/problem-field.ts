import type { i18n } from "i18next";

import { errorMessage, hasProblemCode } from "@/api/errors";

/** A code of the API that the translations of the errors know. */
type ErrorCode = Parameters<typeof hasProblemCode>[1];

/**
 * Where the error of a save shows in a section: next to the field whose code
 * the API answered, by the codes of `fieldCodes`, or for the whole section
 * when no field has its code. Both are undefined without an error.
 */
export function saveErrors<F extends string>(
  error: unknown,
  fieldCodes: Record<F, ErrorCode>,
  i18n: i18n,
) {
  if (error === null || error === undefined) {
    return { field: () => undefined, section: undefined };
  }
  const message = errorMessage(error, i18n);
  const named = (Object.keys(fieldCodes) as F[]).find((name) =>
    hasProblemCode(error, fieldCodes[name]),
  );
  return {
    /** The message next to the field `name`, if the error is about it. */
    field: (name: F) => (name === named ? message : undefined),
    /** The message of the section, if the error is about no field. */
    section: named === undefined ? message : undefined,
  };
}
