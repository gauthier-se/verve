import { mutationOptions } from "@tanstack/react-query";

import { withRetryAfter } from "@/api/errors";
import {
  changePassword,
  type ChangePasswordInputBody,
  deleteAccount,
  type DeleteAccountInputBody,
  login,
  type LoginInputBody,
} from "@/api/generated";

/**
 * The mutation of a login. Unlike `loginMutation()` of the generated client,
 * its error keeps the wait that a 429 `rate_limited` gives in its Retry-After
 * header, which the generated client leaves out of the errors it throws.
 */
export function loginMutationOptions() {
  return mutationOptions({
    mutationFn: async (body: LoginInputBody) => {
      const { data, error, response } = await login({ body });
      if (error !== undefined) {
        throw withRetryAfter(error, response);
      }
      return data;
    },
  });
}

/**
 * The mutation that changes the password of the user of the session. Its
 * error keeps the wait of a 429 `rate_limited`, as the login does.
 */
export function changePasswordMutationOptions() {
  return mutationOptions({
    mutationFn: async (body: ChangePasswordInputBody) => {
      const { error, response } = await changePassword({ body });
      if (error !== undefined) {
        throw withRetryAfter(error, response);
      }
    },
  });
}

/**
 * The mutation that deletes the account of the user of the session, once they
 * entered their password. Its error keeps the wait of a 429 `rate_limited`, as
 * the login does.
 */
export function deleteAccountMutationOptions() {
  return mutationOptions({
    mutationFn: async (body: DeleteAccountInputBody) => {
      const { error, response } = await deleteAccount({ body });
      if (error !== undefined) {
        throw withRetryAfter(error, response);
      }
    },
  });
}
