import type { TFunction } from "i18next";

import type { CurrentUser } from "@/api/generated";

/** The name of the role of a user. */
export function roleLabel(t: TFunction, role: CurrentUser["role"]) {
  switch (role) {
    case "admin":
      return t("account.roles.admin");
    case "member":
      return t("account.roles.member");
  }
}
