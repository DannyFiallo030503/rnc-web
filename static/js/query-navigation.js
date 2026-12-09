"use strict";
(() => {
  const workspace = document.querySelector(".query-workspace");
  if (!workspace || !window.fetch || !window.RncForms?.cancelPending || !window.RncExplorer?.refresh) return;
  const results = workspace.querySelector(".query-results");
  const controlSelector = "input[name], select[name], textarea[name]";
  const scrollSelector = ".chart-scroll, .table-scroll, .annuary-scroll";
  const t = value => window.gettext ? window.gettext(value) : value;
  let pending;
  const queryKey = url => url.pathname + url.search;
  let renderedQuery = queryKey(location);

  function key(input) {
    return [input.name, input.type, ["checkbox", "radio"].includes(input.type) ? input.value : ""].join("|");
  }

  function updateForm(form, source) {
    const previous = [...form.querySelectorAll(controlSelector)];
    const next = [...source.querySelectorAll(controlSelector)];
    if (previous.length !== next.length || form.dataset.personsDisjoint !== source.dataset.personsDisjoint ||
        form.querySelector(".has-error") || source.querySelector(".has-error")) return false;

    const byKey = new Map(next.map(input => [key(input), input]));
    for (const input of previous) {
      const fresh = byKey.get(key(input));
      if (!fresh) return false;
      if (input instanceof HTMLSelectElement &&
          (input.options.length !== fresh.options.length || [...input.options].some((option, index) =>
            option.value !== fresh.options[index].value || option.text !== fresh.options[index].text))) return false;
    }
    for (const input of previous) {
      const fresh = byKey.get(key(input));
      if (["checkbox", "radio"].includes(input.type)) input.checked = fresh.checked;
      else input.value = fresh.value;
    }
    window.RncForms.refresh(form);
    return true;
  }

  function apply(next, mode) {
    const form = workspace.querySelector("#query-form");
    const freshForm = next.querySelector("#query-form");
    const freshResults = next.querySelector(".query-results");
    const chart = freshForm.elements.chart.value;
    const sameChart = workspace.dataset.renderedChart === chart;
    const focus = document.activeElement;
    const tabId = workspace.querySelector('.query-control-tabs [aria-selected="true"]')?.id.slice("query-tab-".length);
    const anchors = [".annuary-result", "[data-chart-result]"];
    const position = anchors.map(selector => [selector, results.querySelector(selector)?.getBoundingClientRect().top])
      .find(([, offset]) => offset != null && offset < 0);
    const scrollers = [...results.querySelectorAll(scrollSelector)];
    const focusIndex = scrollers.indexOf(focus);
    const scroll = scrollers.map(element => [element.scrollLeft, element.scrollTop]);
    const top = window.scrollY;
    const left = window.scrollX;
    const sameChartControls = Boolean(results.querySelector("canvas")) === Boolean(freshResults.querySelector("canvas"));
    const reuseForm = sameChart && sameChartControls && updateForm(form, freshForm);
    if (!reuseForm) {
      const oldSidebar = workspace.querySelector(".query-filter-sidebar");
      const sidebar = next.querySelector(".query-filter-sidebar");
      const opened = new Map([...form.querySelectorAll(".query-multi-field")].map(details =>
        [details.closest("[data-field]").dataset.field, [details.open, details.querySelector("fieldset").scrollTop]]));
      const panelScroll = oldSidebar.querySelector(".query-filter-panel").scrollTop;
      const railScroll = workspace.querySelector(".query-chart-rail")?.scrollTop;
      const focusedControl = focus?.dataset.chartKind ? `[data-chart-kind="${CSS.escape(focus.dataset.chartKind)}"]`
        : focus?.id && oldSidebar.contains(focus) ? `#${CSS.escape(focus.id)}` : null;
      workspace.querySelector(".query-chart-rail")?.remove();
      oldSidebar.replaceWith(sidebar);
      window.RncForms.initialize(sidebar, false);
      renderResults(freshResults);
      window.RncExplorer.initialize(workspace, sameChart || chart !== "table" ? tabId : undefined);
      for (const details of freshForm.querySelectorAll(".query-multi-field")) {
        const state = opened.get(details.closest("[data-field]").dataset.field);
        if (!state) continue;
        details.open = state[0];
        details.querySelector("fieldset").scrollTop = state[1];
      }
      sidebar.querySelector(".query-filter-panel").scrollTop = panelScroll;
      const rail = workspace.querySelector(".query-chart-rail");
      if (rail && railScroll != null) rail.scrollTop = railScroll;
      if (focusedControl) workspace.querySelector(focusedControl)?.focus({preventScroll: true});
    } else {
      renderResults(freshResults);
      window.RncExplorer.refresh(workspace);
    }
    workspace.dataset.renderedChart = chart;
    document.documentElement.dataset.queryMode = mode;
    for (const [index, element] of [...results.querySelectorAll(scrollSelector)].entries()) {
      if (sameChart && scroll[index]) {
        [element.scrollLeft, element.scrollTop] = scroll[index];
        if (index === focusIndex) element.focus({preventScroll: true});
      }
    }
    const anchor = position && results.querySelector(position[0]);
    const targetTop = anchor ? window.scrollY + anchor.getBoundingClientRect().top - position[1] : top;
    window.scrollTo({top: targetTop, left, behavior: "instant"});
    for (const panel of results.querySelectorAll(".annuary-result")) window.RncAnnuaryView.readStampedMatrix(panel);
    document.dispatchEvent(new CustomEvent("rnc-query-rendered"));
  }

  function renderResults(next) {
    const canvas = results.querySelector("#result-chart");
    if (canvas) window.Chart?.getChart(canvas)?.destroy();
    results.className = next.className;
    results.replaceChildren(...next.childNodes);
    window.RncCharts?.renderResult(results);
  }

  async function navigate(url, {pop = false} = {}) {
    window.RncForms.cancelPending(workspace.querySelector("#query-form"));
    pending?.abort();
    const request = new AbortController();
    pending = request;
    results.setAttribute("aria-busy", "true");
    let completed = false;
    try {
      const local = window.RncLocalQuery;
      if (local?.offline()) {
        completed = await local.run(url, request.signal);
      } else {
        let page;
        try {
          const response = await fetch(url, {
            headers: {"X-RNC-Query": "workspace"}, signal: request.signal, cache: "no-store",
            credentials: local ? "omit" : "same-origin",
          });
          if (!response.ok) throw new Error("Query failed");
          const document = new DOMParser().parseFromString(await response.text(), "text/html");
          page = document.querySelector(".query-workspace");
          if (!page) throw new Error("Query view missing");
        } catch (error) {
          if (!request.signal.aborted && local?.available()) {
            completed = await local.run(url, request.signal);
          } else throw error;
        }
        if (page && !request.signal.aborted) {
          apply(page, "online");
          completed = true;
        }
      }
      if (!completed || request.signal.aborted) return;
      renderedQuery = queryKey(url);
      if (!pop && renderedQuery !== queryKey(location)) history.pushState({}, "", url);
    } catch {
      if (request.signal.aborted) return;
      const message = document.createElement("p");
      message.id = "local-query-status";
      message.setAttribute("role", "status");
      message.textContent = t("No se pudo actualizar la consulta.");
      results.querySelector("#local-query-status")?.remove();
      results.prepend(message);
    } finally {
      if (pending === request) {
        pending = null;
        results.removeAttribute("aria-busy");
      }
    }
  }

  function cancelPendingEdit(event) {
    if (event.target.matches(controlSelector) && event.target.closest("#query-form")) pending?.abort();
  }
  workspace.addEventListener("input", cancelPendingEdit);
  workspace.addEventListener("change", cancelPendingEdit);
  workspace.addEventListener("submit", event => {
    if (event.defaultPrevented || event.target.id !== "query-form" || event.submitter?.name === "format") return;
    event.preventDefault();
    const url = new URL(event.target.action);
    url.search = new URLSearchParams(new FormData(event.target));
    url.searchParams.set("__rnc_locale", document.documentElement.lang);
    navigate(url);
  });
  workspace.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest(".query-filter-actions a, .query-results .pagination a");
    if (!link || link.origin !== location.origin || link.target || link.hasAttribute("download")) return;
    event.preventDefault();
    const url = new URL(link.href);
    url.searchParams.set("__rnc_locale", document.documentElement.lang);
    navigate(url);
  });
  addEventListener("popstate", () => {
    if (queryKey(location) !== renderedQuery) navigate(new URL(location.href), {pop: true});
    else {
      window.RncForms.cancelPending(workspace.querySelector("#query-form"));
      pending?.abort();
    }
  });

  window.RncQueryNavigation = {apply};
})();
