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

  function render(matrix, payload) {
    const panel = node("section", undefined, "panel annuary-result");
    panel.append(node("h2", matrix.title), node("p", matrix.population_note, "muted"));
    if (payload.filter_summary) {
      const filters = node("details", undefined, "query-table-context");
      filters.append(node("summary", t("Filtros aplicados")), node("p", payload.filter_summary, "muted"));
      panel.append(filters);
    }
    for (const block of matrix.blocks) {
      panel.append(createTable(matrix, block));
      if (block.hidden) panel.append(node("p", fmt(
        "Diez categorías principales por %(indicator)s. El total incluye todo el universo seleccionado del cuadro.",
        {indicator: block.rank},
      ), "muted annuary-note"));
    }
    panel.append(node("p", fmt(
      "TC: tasa cruda. TE: tasa específica. TAM: tasa ajustada Segi–Doll. Tasas por %(scale)s habitantes. — indica un cálculo no disponible.",
      {scale: matrix.scale},
    ), "muted"), node("p", payload.note, "muted"));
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

  function svg(matrix, source) {
    const NS = "http://www.w3.org/2000/svg";
    const graphic = document.createElementNS(NS, "svg");
    const append = (tag, attrs, value) => {
      const item = document.createElementNS(NS, tag);
      for (const [key, property] of Object.entries(attrs)) item.setAttribute(key, property);
      if (value !== undefined) item.textContent = value;
      graphic.append(item);
    };
    const fixed = matrix.code ? 2 : 1, width = 1900;
    let top = 15;
    for (const section of sections(matrix)) {
      for (let start = fixed; start < section.headers.length; start += 8) {
        const end = Math.min(start + 8, section.headers.length);
        const slice = row => [...row.slice(0, fixed), ...row.slice(start, end)];
        const header = slice(section.headers), rows = [header, ...section.rows.map(slice)];
        append("text", {x: 15, y: top + 22, "font-size": 21, "font-weight": 700},
          [matrix.title, section.label].filter(Boolean).join(" · "));
        top += 38;
        for (let index = 0; index < rows.length; index++) {
          let left = 15;
          rows[index].forEach((cell, column) => {
            const cellWidth = column === fixed - 1 ? 330 : 168, rowHeight = 52;
            const strong = index === 0 || index === rows.length - 1;
            append("rect", {x: left, y: top, width: cellWidth, height: rowHeight,
              fill: strong ? "#e8efec" : "#fff", stroke: "#aab7b3"});
            const wrapped = window.RncChartLayout.wrap(String(number(cell)), column === fixed - 1 ? 37 : 18);
            wrapped.slice(0, 2).forEach((line, lineIndex) => append("text", {
              x: left + 8, y: top + 20 + lineIndex * 18, "font-size": 15,
              "font-weight": strong ? 700 : 400,
            }, line));
            left += cellWidth;
          });
          top += 52;
        }
        append("text", {x: 15, y: top + 24, "font-size": 14}, `${source} · ${matrix.scale} hab.`);
        top += 58;
      }
    }
    graphic.setAttribute("viewBox", `0 0 ${width} ${top}`);
    graphic.setAttribute("width", width);
    graphic.setAttribute("height", top);
    graphic.setAttribute("font-family", "sans-serif");
    const background = document.createElementNS(NS, "rect");
    background.setAttribute("width", "100%");
    background.setAttribute("height", "100%");
    background.setAttribute("fill", "white");
    graphic.prepend(background);
    return graphic;
  }

  window.RncAnnuaryView = {keys, fillForm, render, sections, svg};
})();
