"use strict";
(() => {
  const form = document.querySelector(".language-picker");
  if (!form) return;

  const select = form.elements.namedItem("language");
  const supported = new Set([...select.options].map(option => option.value));
  const preferenceKey = "rnc-language-preference";
  const publicPages = new Set(["/", "/el-rnc/", "/consulta/", "/consulta-sintetica/", "/consulta-offline/", "/nomencladores/"]);
  let applying = false;
  let cookieLanguage = "";
  let cookieTask = Promise.resolve();

  function readPreference() {
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey));
      if (supported.has(saved?.language)) return saved;
    } catch {
      // The language cookie still works when persistent storage is unavailable.
    }
    return null;
  }

  function save(language) {
    const previous = readPreference()?.revision;
    const revision = Math.max(Date.now(), Number.isSafeInteger(previous) ? previous + 1 : 0);
    const preference = {language, revision};
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(preference));
    } catch {
      // Synchronize the cookie and the active worker even without local storage.
    }
    navigator.serviceWorker?.controller?.postMessage({type: "rnc-language", ...preference});
  }

  function synchronize(language) {
    cookieTask = cookieTask.catch(() => {}).then(async () => {
      if (cookieLanguage === language) return;
      const data = new FormData(form);
      data.set("language", language);
      data.delete("next");
      const response = await fetch(form.action, {
        method: "POST", body: data, credentials: "same-origin", cache: "no-store",
        headers: {Accept: "application/json"}, signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw new Error("Language update failed");
      cookieLanguage = language;
    });
    return cookieTask;
  }

  function localizedURL(language) {
    const url = new URL(location.href);
    url.searchParams.set("__rnc_locale", language);
    return url;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const language = select.value;
    if (applying || !supported.has(language)) return;
    applying = true;
    select.disabled = true;
    form.querySelector("button").disabled = true;
    save(language);
    try {
      await synchronize(language);
    } catch {
      // The saved preference and cached public page allow switching offline.
    }
    location.assign(localizedURL(readPreference()?.language || language));
  });
  select.addEventListener("change", () => form.requestSubmit());

  function reconcilePage() {
    const language = readPreference()?.language;
    if (applying || !language || !publicPages.has(location.pathname) ||
        language === document.documentElement.lang) return;
    const destination = localizedURL(language);
    if (destination.href !== location.href) location.replace(destination);
  }

  function restoreCookie() {
    const language = readPreference()?.language;
    if (!applying && language) synchronize(language).catch(() => {});
  }

  addEventListener("storage", event => {
    if (event.key === preferenceKey) reconcilePage();
  });
  addEventListener("pageshow", reconcilePage);
  addEventListener("online", restoreCookie);
  document.addEventListener("rnc-connection", event => {
    if (event.detail.online) restoreCookie();
  });
  reconcilePage();
})();
