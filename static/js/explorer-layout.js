"use strict";
(() => {
  function initialize(root = document) {
  const form = root.querySelector("#query-form[data-query-form]");
  if (!form) return;
  const t = text => window.gettext ? window.gettext(text) : text;
  const workspace = form.closest(".query-workspace");
  const sidebar = form.closest(".query-filter-sidebar");
  const originalPanel = form.closest(".query-filter-panel");
  const select = form.elements.namedItem("chart");
  if (!workspace || !sidebar || !select) return;
  const kind = select.value;
  const circular = ["pie", "doughnut"].includes(kind);
  const points = ["scatter", "strip", "swarm"].includes(kind);
  const paths = {
    bar: "M4 4v16h16M7 6h11v3H7zM7 12h7v3H7z",
    ranking: "M4 4v16h16M7 5h12v3H7zM7 10h8v3H7zM7 15h4v3H7z",
    column: "M4 4v16h16M7 11h3v6H7zM13 6h3v11h-3z",
    line: "M4 4v16h16M6 16l4-7 4 3 5-7",
    trend: "M4 4v16h16M6 17l4-5 4 2 6-9M16 5h4v4",
    curve: "M4 4v16h16M6 17C13 17 17 13 19 5",
    map: "M3 10l4-3 4 1 3 4 5 1 2 3-5 1-4-2-3-3-5 1z",
    table: "M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16",
    grouped: "M3 20h18M5 10h3v7H5zM9 6h3v11H9zM15 12h3v5h-3zM19 8h2v9h-2z",
    stacked: "M4 20h16M6 5h4v12H6zM6 10h4M14 8h4v9h-4zM14 13h4",
    percent: "M4 20h16M6 4h4v13H6zM6 9h4M14 4h4v13h-4zM14 12h4",
    scatter: "M4 4v16h16M8 15h.1M10 9h.1M14 12h.1M18 6h.1",
    strip: "M4 4v16h16M7 9h.1M10 9h.1M15 9h.1M9 15h.1M17 15h.1",
    swarm: "M4 4v16h16M9 10h.1M12 7h.1M12 13h.1M15 10h.1M18 13h.1",
    pie: "M12 3v9h9A9 9 0 0 0 12 3zM8 4a9 9 0 1 0 12 12H8z",
    doughnut: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8",
  };
  const rail = document.createElement("nav");
  rail.className = "query-chart-rail";
  rail.setAttribute("aria-label", select.dataset.label || t("Tipo de gráfico"));
  for (const option of select.options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "query-chart-button";
    button.setAttribute("aria-label", option.textContent);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", paths[option.value] || paths.bar);
    svg.append(path);
    const label = document.createElement("span");
    label.textContent = option.textContent;
    button.append(svg, label);
    const positionLabel = () => {
      const rect = button.getBoundingClientRect();
      label.style.left = `${rect.right + 10}px`;
      label.style.top = `${rect.top + rect.height / 2}px`;
    };
    button.addEventListener("pointerenter", positionLabel);
    button.addEventListener("focus", positionLabel);
    button.setAttribute("aria-pressed", String(option.selected));
    button.title = option.textContent;
    const years = form.querySelectorAll('input[name="year"]').length;
    button.disabled = ["line", "trend"].includes(option.value) && years < 2;
    if (button.disabled) button.title = t("La serie temporal requiere al menos dos años disponibles.");
    button.addEventListener("click", () => {
      if (select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new Event("change", {bubbles: true}));
    });
    rail.append(button);
  }
  workspace.insertBefore(rail, sidebar);
  select.closest(".form-field").hidden = true;
  // Move the existing controls, preserving widgets, names and event listeners.
  const grid = form.querySelector(".form-grid");
  const tablist = document.createElement("div");
  tablist.className = "query-control-tabs";
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", t("Opciones del gráfico"));
  form.insertBefore(tablist, grid);
  const tabs = [];
  function addTab(id, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.id = `query-tab-${id}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", `query-panel-${id}`);
    button.textContent = t(label);
    const panel = document.createElement("section");
    panel.id = `query-panel-${id}`;
    panel.className = "form-grid";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    form.insertBefore(panel, grid);
    tablist.append(button);
    tabs.push({id, button, panel});
    button.addEventListener("click", () => activate(id));
    button.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const index = tabs.findIndex(tab => tab.id === id);
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
      activate(tabs[next].id);
      tabs[next].button.focus();
    });
    return panel;
  }
  function activate(id) {
    if (kind === "table") {
      try { sessionStorage.setItem("rnc-table-tab", id); } catch {}
    }
    tabs.forEach(tab => {
      const active = tab.id === id;
      tab.button.setAttribute("aria-selected", String(active));
      tab.button.tabIndex = active ? 0 : -1;
      tab.panel.hidden = !active;
    });
  }
  const filters = addTab("filters", "Filtros");
  const comparison = addTab("comparison", "Comparación");
  [...grid.children].forEach(field => {
    if (field.dataset.field === "chart") return;
    (["unit", "metric", "dimension"].includes(field.dataset.field) ? comparison : filters).append(field);
  });
  grid.hidden = true;
  originalPanel.querySelector(":scope > summary").hidden = true;
  originalPanel.open = true;
  if (kind === "table") {
    form.querySelector('[data-field="metric"]').hidden = true;
    const controls = form.querySelector("[data-annuary-controls]");
    if (controls) {
      for (const [id, label] of [
        ["templates", "Plantillas"], ["structure", "Estructura"], ["presentation", "Presentación"],
      ]) {
        const content = controls.querySelector(`[data-annuary-tab="${id}"]`);
        if (content) addTab(id, label).append(content);
      }
      controls.remove();
    }
    let savedTab = "templates";
    try { savedTab = sessionStorage.getItem("rnc-table-tab") || savedTab; } catch {}
    activate(tabs.some(tab => tab.id === savedTab) ? savedTab : "templates");
    workspace.classList.add("query-workspace-with-rail");
    return;
  }
  if (kind === "map") {
    const mapPanel = addTab("appearance", "Presentación");
    const map = workspace.querySelector(".province-map");
    if (map) {
      const palettes = {
        default: ["#e1f0ec", "#abd7cc", "#69b8a6", "#258e7b", "#075e5b"],
        blue: ["#e4eef9", "#b2d1eb", "#77abd7", "#3677ac", "#144573"],
        orange: ["#fff1df", "#f9d2a6", "#edaa65", "#c97637", "#8d421c"],
      };
      const paletteLabel = document.createElement("label");
      paletteLabel.textContent = t("Paleta del mapa");
      const selectPalette = document.createElement("select");
      for (const [key, label] of Object.entries({default: "Verde", blue: "Azul", orange: "Naranja"})) {
        selectPalette.add(new Option(t(label), key));
      }
      const legendLabel = document.createElement("label");
      const legend = document.createElement("input");
      legend.type = "checkbox";
      legendLabel.append(legend, ` ${t("Mostrar leyenda")}`);
      try {
        const chosen = localStorage.getItem("rnc-map-palette");
        selectPalette.value = Object.hasOwn(palettes, chosen) ? chosen : "default";
        legend.checked = localStorage.getItem("rnc-map-legend") !== "false";
      } catch { legend.checked = true; }
      function updateMap(event) {
        event?.stopPropagation();
        const colors = palettes[selectPalette.value];
        for (const path of map.querySelectorAll("[data-map-bin]")) {
          path.setAttribute("fill", colors[path.dataset.mapBin] || "#dedede");
        }
        for (const swatch of map.querySelectorAll("[data-map-swatch]")) {
          swatch.style.setProperty("--map-color", colors[swatch.dataset.mapSwatch]);
        }
        const mapLegend = map.querySelector(".province-map-legend");
        if (mapLegend) mapLegend.hidden = !legend.checked;
        try {
          localStorage.setItem("rnc-map-palette", selectPalette.value);
          localStorage.setItem("rnc-map-legend", String(legend.checked));
        } catch {}
      }
      selectPalette.addEventListener("change", updateMap);
      legend.addEventListener("change", updateMap);
      paletteLabel.append(selectPalette);
      const download = document.createElement("button");
      download.type = "button";
      download.className = "button-secondary";
      download.textContent = t("Descargar mapa configurado");
      download.addEventListener("click", () => {
        const svg = new XMLSerializer().serializeToString(map.querySelector("svg"));
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
        link.download = "rnc-mapa.svg";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      });
      mapPanel.append(paletteLabel, legendLabel, download);
      updateMap();
    }
    activate("filters");
    workspace.classList.add("query-workspace-with-rail");
    return;
  }
  const view = addTab("view", circular ? "Composición" : points ? "Puntos" : ["line", "trend", "curve"].includes(kind) ? "Líneas" : "Barras");
  const canvas = document.getElementById("result-chart");
  const chart = window.Chart && canvas ? Chart.getChart(canvas) : null;
  const preferenceKey = `rnc-chart-style-${kind}`;
  let preferences = {};
  try { preferences = JSON.parse(localStorage.getItem(preferenceKey)) || {}; } catch {}
  if (!preferences || typeof preferences !== "object") preferences = {};
  function updateChart() {
    chart?.update("none");
  }
  function setting(label, type, initial, apply, bounds = {}, target = view) {
    const wrapper = document.createElement("label");
    wrapper.className = "query-view-setting";
    const title = document.createElement("span");
    title.textContent = t(label);
    const input = document.createElement("input");
    input.type = type;
    Object.assign(input, bounds);
    const remembered = Object.hasOwn(preferences, label) ? preferences[label] : initial;
    if (type === "checkbox") input.checked = Boolean(remembered);
    else input.value = remembered;
    input.disabled = !chart;
    const current = () => type === "checkbox" ? input.checked : type === "range" ? Number(input.value) : input.value;
    if (chart && Object.hasOwn(preferences, label)) apply(current());
    wrapper.append(title, input);
    target.append(wrapper);
    wrapper.addEventListener("change", event => {
      event.stopPropagation();
      if (!chart) return;
      apply(current());
      preferences[label] = current();
      try { localStorage.setItem(preferenceKey, JSON.stringify(preferences)); } catch {}
      updateChart();
    });
  }
  setting("Título del gráfico", "text", chart?.options.plugins.title.text || "", value => {
    chart.options.plugins.title.text = value.trim();
    chart.options.plugins.title.display = Boolean(value.trim());
  }, {maxLength: 120});
  setting("Mostrar subtítulo", "checkbox", true, value => {
    chart.options.plugins.subtitle.display = value;
  });
  if (chart) {
    const colors = circular ? chart.data.datasets[0].backgroundColor : chart.data.datasets.map(dataset => dataset.backgroundColor);
    colors.forEach((color, index) => {
      const label = circular
        ? `${t("Color de categoría")} ${index + 1}`
        : `${t("Color de serie")} ${index + 1}`;
      setting(label, "color", color, value => {
        if (circular) chart.data.datasets[0].backgroundColor[index] = value;
        else {
          const dataset = chart.data.datasets[index];
          dataset.backgroundColor = value;
          dataset.borderColor = value;
        }
      });
    });
  }
  if (points) {
    setting("Tamaño de los puntos", "range", 6, value => {
      chart.data.datasets.forEach(dataset => { dataset.pointRadius = value; dataset.pointHoverRadius = value + 3; });
    }, {min: 3, max: 12, step: 1});
  } else if (["line", "trend", "curve"].includes(kind)) {
    setting("Grosor de la línea", "range", 2, value => {
      chart.data.datasets.forEach(dataset => { dataset.borderWidth = value; });
    }, {min: 1, max: 6, step: 1});
    setting("Mostrar puntos", "checkbox", true, value => {
      chart.data.datasets.forEach(dataset => { dataset.pointRadius = value ? 3 : 0; });
    });
  } else if (!circular) {
    setting("Grosor de las barras", "range", 90, value => {
      chart.data.datasets.forEach(dataset => { dataset.barPercentage = value / 100; });
    }, {min: 20, max: 100, step: 5});
  }
  if (kind === "doughnut") setting("Tamaño del centro", "range", 50, value => { chart.options.cutout = `${value}%`; }, {min: 20, max: 80, step: 5});
  if (!points) setting("Mostrar valores", "checkbox", true, value => {
    chart.options.plugins.rncValueLabels = {display: value};
  });
  setting("Mostrar leyenda", "checkbox", Boolean(chart?.options.plugins.legend.display), value => { chart.options.plugins.legend.display = value; });
  if (!circular && kind !== "percent") {
    const axes = addTab("axes", "Escala");
    setting("Iniciar escala en cero", "checkbox", true, value => {
      const names = kind === "scatter" ? ["x", "y"] : points || chart.options.indexAxis === "y" ? ["x"] : ["y"];
      names.forEach(name => { chart.options.scales[name].beginAtZero = value; });
    }, {}, axes);
    for (const name of ["x", "y"]) {
      setting(name === "x" ? "Título del eje horizontal" : "Título del eje vertical", "text",
        chart?.options.scales[name]?.title.text || "", value => {
          chart.options.scales[name].title.text = value.trim();
          chart.options.scales[name].title.display = Boolean(value.trim());
        }, {maxLength: 80}, axes);
      setting(name === "x" ? "Cuadrícula vertical" : "Cuadrícula horizontal", "checkbox",
        Boolean(chart?.options.scales[name]?.grid.display), value => {
          chart.options.scales[name].grid.display = value;
        }, {}, axes);
    }
  }
  if (chart) {
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "button-secondary";
    preview.textContent = t("Descargar gráfico configurado");
    preview.addEventListener("click", () => {
      chart.stop();
      updateChart();
      canvas.toBlob(blob => {
        if (!blob) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "rnc-grafico.png";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }, "image/png");
    });
    view.append(preview);
    updateChart();
  }
  activate("filters");
  workspace.classList.add("query-workspace-with-rail");
  }
  window.RncExplorer = {initialize};
  initialize();
})();
