"use strict";
(() => {
  const t = window.gettext || (message => message);
  const dialog = document.getElementById("chart-export-dialog");
  if (!dialog) return;
  const layout = window.RncChartLayout, download = window.RncAnnuaryDownload;
  const form = dialog.querySelector("form"), summary = dialog.querySelector("[data-export-summary]");
  const submit = form.querySelector('[type="submit"]'), cancel = form.querySelector("[data-export-cancel]");
  const sizeField = dialog.querySelector("[data-chart-size]"), annex = dialog.querySelector("[data-chart-annex]");
  const chartSelector = "[data-chart-result]";
  const NS = "http://www.w3.org/2000/svg";
  let source, busy = false;

  function readPayload(panel) {
    const data = panel?.querySelector("#chart-payload");
    if (!data) return null;
    const payload = JSON.parse(data.textContent);
    const hasTimestamp = Boolean(payload.created_at);
    window.RncAnnuaryView.stamp(payload);
    if (!hasTimestamp) data.textContent = JSON.stringify(payload);
    const stamp = panel.querySelector(".annuary-stamp time");
    if (stamp) {
      stamp.dateTime = payload.created_at;
      stamp.textContent = payload.created_label;
    }
    return payload;
  }

  function options() {
    const scope = form.elements.scope.value, format = form.elements.format.value;
    const size = Math.max(1, Math.min(20, Math.trunc(Number(form.elements.size.value)) || layout.displaySize));
    return {format, scope, size, includeTable: format === "pdf" && annex.hidden === false && form.elements.append_table.checked};
  }

  function groups(total, {scope, size}) {
    if (scope === "visible") return [[0, Math.min(layout.displaySize, total)]];
    const ranges = [];
    for (let start = scope === "remaining" ? layout.displaySize : 0; start < total; start += size) {
      ranges.push([start, Math.min(start + size, total)]);
    }
    return ranges;
  }

  function refresh() {
    const {payload, panel} = source;
    const {format, scope, size} = options();
    sizeField.hidden = scope === "visible";
    form.elements.size.disabled = scope === "visible";
    annex.hidden = format !== "pdf" || !panel.closest(".query-workspace").querySelector(".annuary-result");
    const count = groups(payload.labels.length, {scope, size}).length;
    const message = format === "pdf"
      ? t("%(count)s gráficos, uno por página.")
      : count === 1 ? t("Un gráfico.") : t("%(count)s gráficos en un ZIP.");
    summary.textContent = message.replace("%(count)s", count);
  }

  function open(panel, format) {
    const payload = readPayload(panel);
    if (!payload?.labels.length || busy) return;
    source = {panel, payload};
    form.reset();
    if (format) form.elements.format.value = format;
    form.elements.scope.querySelector('[value="remaining"]').disabled = payload.labels.length <= layout.displaySize;
    refresh();
    dialog.showModal();
  }

  function svgNode(tag, attributes, content) {
    const element = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (content !== undefined) element.textContent = content;
    return element;
  }

  function mapFor(panel, payload) {
    const original = panel.querySelector(".province-map svg");
    const chart = original.cloneNode(true);
    const palette = [...panel.querySelectorAll("[data-map-swatch]")].map(item => item.style.getPropertyValue("--map-color"));
    const values = new Map(payload.labels.map((label, index) => [label, payload.map_values[index]]));
    const [minimum, maximum] = payload.map_range;
    for (const path of chart.querySelectorAll("[data-region]")) {
      const value = values.get(path.dataset.region);
      const bin = value == null ? -1 : maximum > minimum ? Math.min(4, Math.floor((value - minimum) / (maximum - minimum) * 5)) : 0;
      path.setAttribute("fill", palette[bin] || "#dedede");
      path.dataset.mapBin = bin;
      const valueLabel = value == null ? t("Sin datos mostrados") : window.RncAnnuaryView.number(value);
      const text = `${path.dataset.region}: ${valueLabel}`;
      path.removeAttribute("tabindex");
      path.setAttribute("aria-label", text);
      path.querySelector("title").textContent = text;
    }
    return chart;
  }

  function transferStyle(original, chart) {
    if (!original) return;
    for (const plugin of ["title", "subtitle", "legend"]) {
      chart.options.plugins[plugin].display = original.options.plugins[plugin].display;
    }
    chart.options.plugins.title.text = original.options.plugins.title.text;
    chart.options.plugins.rncValueLabels = {display: original.options.plugins.rncValueLabels?.display !== false};
    if (original.options.cutout) chart.options.cutout = original.options.cutout;
    for (const [index, dataset] of chart.data.datasets.entries()) {
      const style = original.data.datasets[index];
      for (const key of ["backgroundColor", "borderColor", "borderWidth", "pointRadius", "pointHoverRadius", "barPercentage"]) {
        if (style?.[key] !== undefined) dataset[key] = style[key];
      }
    }
    if (chart.options.indexAxis === original.options.indexAxis) {
      for (const key of Object.keys(chart.scales)) {
        const previous = original.options.scales[key];
        if (!previous) continue;
        const scale = chart.options.scales[key];
        scale.title.text = previous.title.text;
        scale.title.display = previous.title.display;
        scale.grid.display = previous.grid.display;
        scale.beginAtZero = previous.beginAtZero;
      }
    }
  }

  function graphFor(panel, payload, width, height) {
    if (payload.type === "map") {
      const map = mapFor(panel, payload);
      map.setAttribute("width", width);
      map.setAttribute("height", height);
      return map;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const chart = window.RncCharts.render(payload, canvas, true);
    transferStyle(window.Chart.getChart(panel.querySelector("#result-chart")), chart);
    chart.update("none");
    const source = canvas.toDataURL("image/png");
    chart.destroy();
    return svgNode("image", {width, height, href: source});
  }

  function graphic(panel, payload, span, pdfMode) {
    const [start, stop] = span;
    const block = layout.slice(payload, start, stop);
    const heading = layout.range(start, stop, payload.labels.length);
    const width = pdfMode ? 1122 : 1300;
    const height = pdfMode ? 794 : Math.max(660, 240 + block.labels.length * 34);
    const outer = svgNode("svg", {width, height, viewBox: `0 0 ${width} ${height}`,
      "font-family": "Arial, sans-serif", role: "img"});
    const title = [payload.chart_label, block.type === "map" && payload.metric, heading].filter(Boolean).join(" · ");
    outer.append(svgNode("title", {}, title));
    outer.append(svgNode("rect", {x: 0, y: 0, width, height, fill: "#fff"}));
    const text = (value, y, size = 13) => svgNode("text", {
      x: 24, y, fill: "#273531", "font-size": size,
    }, value);
    outer.append(text(title, 28, 17));
    let y = 47;
    if (block.type === "map") {
      const legend = panel.querySelector(".province-map-legend");
      if (legend && !legend.hidden) {
        const [minimum, maximum] = block.map_range.map(window.RncAnnuaryView.number);
        outer.append(text(`${payload.axis_unit} · ${minimum}–${maximum} · ${t("Gris: sin datos mostrados")}`, y, 12));
        Array.from(legend.querySelectorAll("[data-map-swatch]")).forEach((swatch, index) => {
          outer.append(svgNode("rect", {
            x: 24 + index * 21, y: y + 8, width: 18, height: 10,
            fill: swatch.style.getPropertyValue("--map-color"),
          }));
        });
        y += 34;
      }
      outer.append(text("geoBoundaries · © OpenStreetMap contributors / Wambacher · ODbL 1.0 · 2017", y, 12));
      y += 16;
    }
    if (block.composition_note) {
      for (const line of layout.wrap(block.composition_note, 115)) {
        outer.append(text(line, y, 12));
        y += 16;
      }
    }
    const drawing = graphFor(panel, block, width - 48, height - y - 47);
    const region = svgNode("g", {transform: `translate(24 ${y})`});
    region.append(drawing);
    outer.append(region, text(payload.created_label, height - 16, 12));
    return outer;
  }

  async function filesFor(panel, payload, opts) {
    const ranges = groups(payload.labels.length, opts);
    if (opts.format === "pdf") {
      const pages = ranges.map(span => ({span}));
      if (opts.includeTable) {
        const table = panel.closest(".query-workspace").querySelector(".annuary-result");
        const matrix = window.RncAnnuaryExport.readMatrix(table);
        pages.push(...window.RncAnnuaryLayout.plan(matrix, {
          format: "pdf", orientation: "landscape", pageMode: "fit",
        }).map(frame => ({frame})));
      }
      download.save("rnc-graficos.pdf", await download.pdf(pages, "landscape", ({span, frame}) =>
        span ? graphic(panel, payload, span, true) : window.RncAnnuaryLayout.svg(frame)));
      return;
    }
    const files = [];
    for (const [index, span] of ranges.entries()) {
      const page = graphic(panel, payload, span, false);
      const blob = opts.format === "svg"
        ? new Blob([new XMLSerializer().serializeToString(page)], {type: "image/svg+xml"})
        : (await download.raster(page, "image/png")).blob;
      if (ranges.length === 1) download.save(`rnc-grafico.${opts.format}`, blob);
      else files.push([`rnc-grafico-${String(index + 1).padStart(2, "0")}.${opts.format}`,
        new Uint8Array(await blob.arrayBuffer())]);
    }
    if (files.length) download.save(`rnc-graficos-${opts.format}.zip`, download.zip(files));
  }

  document.addEventListener("click", event => {
    const trigger = event.target.closest("[data-chart-export]");
    if (!trigger) return;
    open(trigger.closest(chartSelector) || document.querySelector(chartSelector), trigger.dataset.chartExport || null);
  });
  form.addEventListener("change", refresh);
  form.elements.size.addEventListener("input", refresh);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    submit.disabled = cancel.disabled = true;
    const selected = options();
    summary.textContent = t("Preparando la exportación…");
    try {
      await filesFor(source.panel, source.payload, selected);
      dialog.close();
    } catch {
      summary.textContent = t("No se pudo generar el archivo.");
    } finally {
      busy = false;
      submit.disabled = cancel.disabled = false;
    }
  });

  function initialize(root = document) {
    root.querySelectorAll(chartSelector).forEach(readPayload);
  }
  window.RncChartExport = {initialize, exportVisible(format) {
    const panel = document.querySelector(chartSelector);
    const payload = panel && readPayload(panel);
    if (payload?.labels.length) return filesFor(panel, payload, {format, scope: "visible", size: layout.displaySize});
  }};
  document.addEventListener("rnc-query-rendered", () => initialize());
  initialize();
})();
