// Shows the last theme of the session before the first render, so that a
// reload does not flash the other theme until the preferences load. The web
// app keeps it in localStorage["verve.theme"] (web/src/theme/theme.ts), and
// the theme follows the system preference without it. index.html loads this
// file in its <head>, before the bundle, since the security policy allows no
// inline script. It stays as is: Vite copies it without bundling it.
(() => {
  let theme = null;
  try {
    theme = localStorage.getItem("verve.theme");
  } catch {
    // Local storage can throw, as in a private window.
  }
  const dark =
    theme === "dark" ||
    (theme !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
})();
