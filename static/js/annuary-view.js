"use strict";
(() => {
  const t = message => window.gettext ? window.gettext(message) : message;
  const fmt = (message, values) => t(message).replace(/%\((\w+)\)s/g, (_, key) => values[key]);
  const numbers = new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits: 2});
  const number = value => typeof value === "number" ? numbers.format(value) : value ?? "—";
  const node = (tag, value, className) => {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  };
  const keys = [
    "table_preset", "table_rows", "table_column", "table_column2", "table_panels",
    "table_measures", "table_rank", "table_order", "table_age_range", "table_age_groups",
    "table_year_groups", "table_style", "table_total_column", "table_code", "table_title",
  ];

  function fillForm(form, params) {
    const controls = form.querySelector("[data-annuary-controls]");
    if (!controls) return;
    controls.hidden = params.chart !== "table";
    for (const input of controls.querySelectorAll("input, select")) {
      const value = params[input.name];
      if (input.type === "checkbox") input.checked = (value || []).includes(input.value);
      else if (value != null) input.value = value;
      else if (input instanceof HTMLSelectElement) input.selectedIndex = 0;
      else input.value = "";
    }
  }

  function createTable(matrix, block) {
    const scroll = node("div", undefined, "table-scroll annuary-scroll");
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", [matrix.title, block.label].filter(Boolean).join(" · "));
    const table = node("table", undefined, `result-table annuary-table annuary-${matrix.style}`);
    table.append(node("caption", block.label || matrix.title));
    const header = table.createTHead();
    block.headers.forEach((cells, depth) => {
      const row = header.insertRow();
      if (!depth) {
        const labels = matrix.code ? [matrix.code_heading, matrix.row_heading] : [matrix.row_heading];
        for (const [index, label] of labels.entries()) {
          const cell = node("th", label, index === labels.length - 1 ? "annuary-row-heading" : undefined);
          cell.scope = "col";
          cell.rowSpan = block.headers.length;
          row.append(cell);
        }
      }
      for (const {label, span} of cells) {
        const cell = node("th", label);
        cell.scope = depth === block.headers.length - 1 ? "col" : "colgroup";
        cell.colSpan = span;
        row.append(cell);
      }
    });
    function addRow(target, {label, code, cells}) {
      const row = target.insertRow();
      if (matrix.code) row.append(node("td", code, "annuary-code"));
      const heading = node("th", label);
      heading.scope = "row";
      row.append(heading, ...cells.map(value => node("td", number(value), "numeric")));
    }
    const body = table.createTBody();
    block.rows.forEach(row => addRow(body, row));
    addRow(table.createTFoot(), block.total);
    scroll.append(table);
    return scroll;
  }

  const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  function formatTimestamp(instant) {
    const timeZone = deviceTimeZone();
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
      timeZoneName: "longOffset",
    });
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant))
      .map(({type, value}) => [type, value]));
    const offset = parts.timeZoneName.replace("GMT", "UTC");
    const zoneLabel = offset === timeZone ? timeZone : `${timeZone} (${offset})`;
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} · ${zoneLabel}`;
  }

  function stamp(matrix) {
    matrix.created_at ||= new Date().toISOString();
    matrix.created_label = formatTimestamp(matrix.created_at);
  }

  function readStampedMatrix(panel) {
    const data = panel.querySelector("#annuary-export-data");
    if (!data) return null;
    const matrix = JSON.parse(data.textContent);
    stamp(matrix);
    for (const time of panel.querySelectorAll(".annuary-stamp time")) {
      time.textContent = matrix.created_label;
    }
    const publication = panel.querySelector(".annuary-publication-time");
    if (publication) publication.textContent = formatTimestamp(publication.dateTime);
    return matrix;
  }

  function legend(matrix, block) {
    const labels = new Set(block.columns.map(column => column.at(-1)));
    const definitions = [
      ["TC", "TC: tasa cruda."], ["TE", "TE: tasa específica."],
      ["TAM", "TAM: tasa ajustada Segi–Doll."], ["VH (%)", "VH: verificación histológica."],
      ["SCD (%)", "SCD: solo certificado de defunción."],
    ].filter(([key]) => labels.has(key)).map(([, description]) => t(description));
    if (["TC", "TE", "TAM"].some(key => labels.has(key))) {
      definitions.push(fmt("Tasas por %(scale)s habitantes.", {scale: matrix.scale}));
    }
    if ([...block.rows, block.total].some(row => row.cells.includes(null))) {
      definitions.push(t("— indica un cálculo no disponible."));
    }
    const lines = definitions.length ? [definitions.join(" ")] : [];
    if (block.hidden) lines.push(fmt(
      "Diez categorías principales por %(indicator)s. El total incluye todo el universo seleccionado del cuadro.",
      {indicator: block.rank},
    ));
    return lines;
  }

  function render(matrix, payload) {
    stamp(matrix);
    const panel = node("section", undefined, "panel annuary-result");
    panel.append(node("h2", matrix.title), node("p", matrix.population_note, "muted"));
    if (payload.filter_summary) {
      const filters = node("details", undefined, "query-table-context");
      filters.append(node("summary", t("Filtros aplicados")), node("p", payload.filter_summary, "muted"));
      if (payload.note) filters.append(node("p", payload.note, "muted"));
      if (payload.published_at) {
        const time = node("time", formatTimestamp(payload.published_at), "annuary-publication-time");
        time.dateTime = payload.published_at;
        const publication = node("p", undefined, "muted");
        publication.append(t("Fecha de publicación") + " · ", time);
        filters.append(publication);
      }
      panel.append(filters);
    }
    for (const block of matrix.blocks) {
      block.legend = legend(matrix, block);
      const footer = node("footer", undefined, "annuary-footer");
      const time = node("time", matrix.created_label);
      time.dateTime = matrix.created_at;
      const info = node("p", undefined, "annuary-stamp");
      info.append(time);
      if (block.legend.length) {
        const notes = node("div", undefined, "annuary-notes");
        notes.append(...block.legend.map(line => node("p", line)));
        panel.append(notes);
      }
      footer.append(info);
      panel.append(createTable(matrix, block), footer);
    }
    const script = node("script", JSON.stringify(matrix));
    script.id = "annuary-export-data";
    script.type = "application/json";
    const actions = node("div", undefined, "actions export-actions");
    const button = node("button", t("Exportar tablas"));
    button.type = "button";
    button.dataset.annuaryExport = "";
    actions.append(button);
    panel.append(script, actions);
    return panel;
  }

  function sections(matrix) {
    const fixed = matrix.code ? [matrix.code_heading, matrix.row_heading] : [matrix.row_heading];
    return matrix.blocks.map(block => ({
      label: block.label,
      headers: [...fixed, ...block.columns.map(column => column.filter(Boolean).join(" · "))],
      rows: [...block.rows, block.total].map(row => [
        ...(matrix.code ? [row.code] : []), row.label, ...row.cells,
      ]),
    }));
  }

  window.RncAnnuaryView = {keys, fillForm, render, createTable, sections, number, stamp, readStampedMatrix};
  document.querySelectorAll(".annuary-result").forEach(readStampedMatrix);
  document.addEventListener("formdata", event => {
    if (event.target.id === "query-form" && event.formData.has("format")) {
      event.formData.set("table_timezone", deviceTimeZone());
    }
  }, true);
})();
