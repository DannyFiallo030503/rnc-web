"use strict";
(() => {
  const wrap = (text, width = 34) => {
    const words = String(text).split(/\s+/), lines = [];
    let line = "";
    for (let word of words) {
      if (line && line.length + word.length + 1 > width) { lines.push(line); line = ""; }
      while (word.length > width) { if (line) { lines.push(line); line = ""; } lines.push(word.slice(0, width)); word = word.slice(width); }
      line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
  };
  function prepare(canvas, kind, labels, fixed = false) {
    const horizontal = ["bar", "ranking", "strip", "swarm"].includes(kind) || (["grouped", "stacked", "percent"].includes(kind) && labels.length > 10);
    if (fixed) return {horizontal, wrapped: labels.map(label => wrap(label, 40)), pixelRatio: 1};
    const frame = canvas.parentElement;
    let viewport = frame.parentElement;
    if (!viewport.classList.contains("chart-scroll")) {
      viewport = document.createElement("div"); viewport.className = "chart-scroll";
      frame.before(viewport); viewport.append(frame);
      viewport.tabIndex = 0; viewport.setAttribute("role", "region");
      viewport.setAttribute("aria-label", canvas.getAttribute("aria-label") || "Gráfico");
    }
    const width = viewport.clientWidth || 800;
    const wrapped = labels.map(label => wrap(label, width < 600 ? 26 : 40));
    const rowHeight = Math.max(34, ...wrapped.map(lines => lines.length * 15 + 14));
    frame.style.height = `${horizontal ? Math.max(390, labels.length * rowHeight + 150) : 460}px`;
    // Preserve room for each category instead of compressing columns into the viewport.
    const categoricalX = ["column", "line", "trend", "curve", "grouped", "stacked", "percent"].includes(kind);
    const categoryWidth = labels.length * 112 + 80;
    const minWidth = horizontal ? 650 : categoricalX && categoryWidth > width ? categoryWidth : 0;
    frame.style.minWidth = `${minWidth}px`;
    frame.style.maxWidth = "none"; frame.style.margin = "0";
    return {horizontal, wrapped, pixelRatio:Math.min(window.devicePixelRatio || 1, 16000 / parseFloat(frame.style.height), 16000 / Math.max(width, minWidth))};
  }
  const displaySize = 10;
  function slice(payload, start = 0, stop = displaySize) {
    const indices = [];
    for (let index = start; index < Math.min(stop, payload.labels.length); index++) indices.push(index);
    if (["period", "age_group"].includes(payload.dimension)) {
      indices.sort((a, b) => Number.parseInt(payload.category_keys[a], 10) - Number.parseInt(payload.category_keys[b], 10));
    } else if (payload.category_order === "code" && ["site", "site_group"].includes(payload.dimension)) {
      indices.sort((a, b) => {
        const first = payload.category_keys[a], second = payload.category_keys[b];
        return first < second ? -1 : first > second ? 1 : 0;
      });
    }
    const datasets = payload.datasets.map(dataset => ({
      ...dataset,
      data: indices.map((index, position) => {
        const point = dataset.data[index];
        return ["strip", "swarm"].includes(payload.type) ? {...point, y: position + point.y - index} : point;
      }),
    }));
    return {...payload, labels: indices.map(index => payload.labels[index]), datasets,
      map_values: payload.map_values && indices.map(index => payload.map_values[index])};
  }

  function range(start, stop, total) {
    const t = window.gettext || (value => value);
    return t("Categorías %(first)s–%(last)s de %(total)s").replace("%(first)s", start + 1).replace("%(last)s", stop).replace("%(total)s", total);
  }

  window.RncChartLayout = {wrap, prepare, slice, range, displaySize};
})();
