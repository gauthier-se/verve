import { http, HttpResponse } from "msw";

import type { Profile, UpdateProfileInputBody } from "@/api/generated";
import { server } from "@/test/server";

/** The path of the profile of the user of the session. */
export const profilePath = "/api/v1/account/profile";

/** The profile of a user without any value, of theirs or of Apple Health. */
export const noProfile: Profile = {
  dateOfBirth: null,
  sex: null,
  height: null,
};

/**
 * The profile of `stored` once `body` changed it, as the server stores it:
 * a field left out stays, a value is stored with the origin `user`, and
 * `null` gives a value of the user back to the one of `appleHealth`, and
 * keeps a value of Apple Health.
 */
function patched(
  stored: Profile,
  body: UpdateProfileInputBody,
  appleHealth: Profile,
): Profile {
  const next = { ...stored };
  if (body.dateOfBirth !== undefined) {
    next.dateOfBirth =
      body.dateOfBirth === null
        ? stored.dateOfBirth?.origin === "user"
          ? appleHealth.dateOfBirth
          : stored.dateOfBirth
        : { value: body.dateOfBirth, origin: "user" };
  }
  if (body.sex !== undefined) {
    next.sex =
      body.sex === null
        ? stored.sex?.origin === "user"
          ? appleHealth.sex
          : stored.sex
        : {
            value: body.sex as NonNullable<Profile["sex"]>["value"],
            origin: "user",
          };
  }
  if (body.height !== undefined) {
    next.height =
      body.height === null
        ? stored.height?.origin === "user"
          ? appleHealth.height
          : stored.height
        : { value: body.height, origin: "user" };
  }
  return next;
}

/**
 * Fakes the profile of the user of the session, starting from `initial`,
 * with `appleHealth` the values that Apple Health holds for each field: GET
 * answers the profile, and PATCH changes it as the server does and answers
 * it. Returns the bodies of the PATCH requests, in order.
 */
export function fakeProfile(
  initial: Profile = noProfile,
  appleHealth: Profile = noProfile,
) {
  let stored = initial;
  const bodies: UpdateProfileInputBody[] = [];
  server.use(
    http.get(profilePath, () => HttpResponse.json(stored)),
    http.patch<never, UpdateProfileInputBody>(
      profilePath,
      async ({ request }) => {
        const body = await request.json();
        bodies.push(body);
        stored = patched(stored, body, appleHealth);
        return HttpResponse.json(stored);
      },
    ),
  );
  return bodies;
}
