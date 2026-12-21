# Internationalization

- **Status:** In progress
- **Milestone:** M0
- **Related:** [User preferences and profile](user-preferences-and-profile.md), [Notifications](notifications.md), [ADR 0009](../decisions/0009-i18next.md), [ADR 0011](../decisions/0011-separate-translation-types-run.md)

## Summary

Verve is translated from day one, starting with English and French, so that the community can add languages without touching code. Numbers, dates and units are formatted according to the user's locale and unit preferences.

## User stories

- As a French-speaking user, I want the whole interface in French.
- As a contributor, I want to add a language by adding one translation file.

## Scope

### In scope

- Translation infrastructure in the SPA.
- English (reference) and French.
- Localized notifications and emails.
- Locale-aware formatting of numbers, dates and durations.

### Out of scope

- Right-to-left layouts (future, when a RTL language is contributed).
- Translating metric names coming from third-party apps (source names stay as received).

## Functional requirements

- **FR-1**: All user-facing strings in the SPA go through i18next (react-i18next) and come from translation files in i18next JSON format, `web/src/locales/<language>/<namespace>.json`, with English as the reference.
- **FR-2**: CI runs `pnpm i18n:check`: `i18next-cli extract --ci --dry-run` (fails when translation files are out of date with the keys used in code, without writing them) and `i18next-cli lint` (fails on hardcoded user-facing strings). It reports translation coverage per language with `i18next-cli status` in the job summary without failing. The brand name "Verve" is accepted as untranslated text by a lint plugin in `web/i18next.config.ts`. `task lint` runs the same check locally.
- **FR-3**: TypeScript types for translation keys are generated with `i18next-cli types` after `i18next-cli extract` (`pnpm i18n:extract`, part of `task generate`) into `web/src/i18n/resources.d.ts`, so an unknown key is a type error. They are always rewritten from the English locale files, so the `generated` CI job fails when the committed types are out of date.
- **FR-4**: Missing translations fall back to English.
- **FR-5**: The language is a user preference ([User preferences and profile](user-preferences-and-profile.md) FR-1). Without one, it is the browser language when supported, else the default language of the instance ([Accounts and administration](accounts-and-administration.md) FR-14, M2), which `GET /api/v1/meta` gives without a session, else English. The pages without a session (login, setup, invitation, password reset) have no preference to read. Regional codes resolve to their language (`fr-FR` gives French), and the first browser language that Verve supports wins (`de-DE, fr` gives French). A change of the preference applies at once, without a reload, and a sign out goes back to the order without a preference. Detection neither reads nor writes `localStorage`: the override of M1, `localStorage["verve.language"]`, is gone.
- **FR-6**: The login page follows the browser language, else the default language of the instance, else English (FR-5).
- **FR-7**: Numbers, dates, times and relative times use the `Intl` APIs with the user's locale (`formatNumber` and `formatDate` in `web/src/i18n/format.ts`). Durations use a shared formatter, `formatDuration(seconds, lng)`, showing hours and minutes, minutes and seconds, or seconds alone, leaving out zero units, from translation keys (for example `7 h 32 min` in French, `7h 32m` in English, `45 s` and `45s`), so the output is the same in every browser.
- **FR-8**: API errors carry a stable `code`. The SPA maps codes to translated messages. The server never returns pre-translated error text for the SPA.
- **FR-9**: Notification and email templates exist per language and use the recipient's language.
- **FR-10**: Metric type display names, descriptions and category values from the catalog are translatable, in the namespace `metrics`, keyed by the metric key (see [Storage and aggregates](data-storage-and-aggregates.md) FR-1). Uncurated types are shown by their identifier.

## UX notes

- Language selector in preferences, showing each language in its own name (English, Français).

## Data and API notes

- Translation files live in `web/src/locales/<language>/<namespace>.json`. Server-side templates live next to the notification code.
- The SPA uses a `common` namespace, imported statically, and a `metrics` namespace for the catalog (FR-10). The keys of `metrics` come from the API rather than from code, so the extractor must keep them all. Plurals use i18next JSON v4 suffixes (`days_one`, `days_other`; French also has `days_many`). Keys not used in code yet are kept by `extract.preservePatterns`.
- `initI18n()` in `web/src/i18n/index.ts` initializes i18next before the first render, in the first browser language that Verve supports, and sets `<html lang>` on every language change. The app shell then applies the order of FR-5 with `useAppLanguage` (`web/src/i18n/use-app-language.ts`), from the preferences of the session and `defaultLanguage` of `GET /api/v1/meta`, through `resolveLanguage` (`web/src/i18n/language.ts`). It applies the language when the one that it resolves changes, so that the setup wizard can show the language that the admin chose at once, before the shell reads it from their preference ([Accounts and administration](accounts-and-administration.md#ux-notes)). The pseudo-locale keeps English whatever that order gives.
- The `errors` group of `common` holds one message per API problem code (FR-8), which `errorMessage` in `web/src/api/errors.ts` shows as it is, so its messages take no variable. A message that adds data to a code, such as the wait of `rate_limited` (`rateLimitedWait`), lives outside the group. A code without a message of its own gets the generic message.
- Tooling: i18next 27, react-i18next 18, i18next-cli 1.x (see [ADR 0009](../decisions/0009-i18next.md)). The generated types use the i18next 27 default `strictInterpolationChecks`: a call to `t()` must pass every variable its message uses.

## Edge cases

- Plural rules differ between languages: translation messages support plural forms.
- Long German or French strings must not break mobile layouts: components are tested with a pseudo-locale that expands strings. In development, `?lng=pseudo` shows every English text accented, about 40 percent longer and wrapped in brackets (`[Ṽéŕṽé~~]`). The pseudo-locale is not part of production builds.

## Acceptance criteria

- [ ] Switching language updates the whole UI without reload.
- [ ] No hardcoded user-facing string remains in components (lint rule).
- [ ] A new language can be added with one JSON file and one entry in the language list.

## Future ideas

- Hosted translation platform (Weblate) for community contributions.
- Right-to-left support.
