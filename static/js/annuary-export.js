"use strict";
(() => {
  const dialog = document.getElementById("annuary-export-dialog");
  if (!dialog) return;
  const t = message => window.gettext ? window.gettext(message) : message;
  const fmt = (message, values) => t(message).replace(/%\((\w+)\)s/g, (_, key) => values[key]);
  const form = dialog.querySelector("form"), summary = dialog.querySelector("[data-export-summary]");
  const PDF = dialog.querySelector("[data-export-pdf]"), images = dialog.querySelector("[data-export-image]");
  const custom = dialog.querySelector("[data-export-groups]");
  const groupFields = dialog.querySelector("[data-export-group-fields]");
  const submit = form.querySelector('button[type="submit"]');
  const download = window.RncAnnuaryDownload;
  let matrix, panel, places, frames, running = false, options;

  function readMatrix(panel) {
    const result = JSON.parse(panel.querySelector("#annuary-export-data").textContent);
    const tables = panel.querySelectorAll(".annuary-table");
    result.blocks.forEach((block, index) => {
      const rows = [...tables[index].tBodies[0].rows, ...tables[index].tFoot.rows];
      [...block.rows, block.total].forEach((row, number) => {
        row.displayed = [...rows[number].querySelectorAll(".numeric")].map(cell => cell.textContent.trim());
      });
    });
    return result;
  }
  window.RncAnnuaryExport = {readMatrix};

  function update() {
    const data = new FormData(form);
    options = {
      format: data.get("format"),
      pageMode: data.get("page_mode"),
      orientation: data.get("orientation"),
      grouping: data.get("grouping"),
      names: data.getAll("group_name"),
    };
    const place = data.get("place")?.trim();
    matrix.blocks.forEach((block, index) => { block.place = place || places[index]; });
    const pdf = options.format === "pdf", image = ["png", "svg"].includes(options.format);
    PDF.hidden = !pdf;
    images.hidden = !image;
    custom.hidden = !image || options.grouping !== "custom";
    frames = pdf || image ? window.RncAnnuaryLayout.plan(matrix, options) : [];
    if (pdf) {
      summary.textContent = fmt("%(count)s páginas A4. Se repiten encabezados, identificadores y total al dividir una tabla.", {count: frames.length});
    } else if (image) {
      summary.textContent = frames.length === 1
        ? t("Una imagen. Las tablas anchas se dividen en partes legibles.")
        : fmt("%(count)s imágenes en un ZIP. Las tablas grandes se dividen sin reducir el texto.", {count: frames.length});
    } else {
      summary.textContent = options.format === "xlsx"
        ? t("Un libro con una hoja por tabla.")
        : t("Un CSV con los encabezados de cada grupo.");
    }
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-annuary-export]");
    if (!button) return;
    panel = button.closest(".annuary-result");
    matrix = readMatrix(panel);
    places = matrix.blocks.map(block => block.place);
    form.reset();
    if (places.every(place => place === places[0])) {
      form.elements.place.value = places[0].length <= 120 ? places[0] : "";
    }
    groupFields.replaceChildren();
    matrix.blocks.forEach((block, index) => {
      const item = document.createElement("label");
      item.textContent = block.label || fmt("Cuadro %(number)s", {number: index + 1});
      const input = document.createElement("input");
      input.name = "group_name";
      input.maxLength = 50;
      input.value = t("Grupo 1");
      item.append(input);
      groupFields.append(item);
    });
    update();
    dialog.showModal();
  });
  form.addEventListener("change", update);
  groupFields.addEventListener("input", () => {
    // Recalculate the plan on change or submit to keep typing responsive.
    summary.textContent = t("Los cuadros del mismo grupo se reunirán en una imagen.");
  });
  dialog.querySelector("[data-export-cancel]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (running) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (!running) summary.textContent = "";
  });

  function filename(label, number, extension) {
    const slug = label.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 45);
    return ["rnc", String(number).padStart(2, "0"), slug].filter(Boolean).join("-") + "." + extension;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (running) return;
    update();
    running = true;
    submit.disabled = true;
    const cancel = dialog.querySelector("[data-export-cancel]");
    cancel.disabled = true;
    const controls = [...form.querySelectorAll("select, input")];
    controls.forEach(control => { control.disabled = true; });
    const {format, orientation} = options;
    const planned = frames;
    summary.textContent = t("Preparando la exportación…");
    try {
      if (format === "csv") download.save("rnc-cuadros.csv", download.csv(matrix));
      else if (format === "xlsx") download.save("rnc-cuadros.xlsx", download.workbook(matrix));
      else if (format === "pdf") download.save("rnc-cuadros.pdf", await download.pdf(planned, orientation));
      else {
        const files = [];
        for (const [index, frame] of planned.entries()) {
          const graphic = window.RncAnnuaryLayout.svg(frame);
          const blob = format === "svg"
            ? new Blob([new XMLSerializer().serializeToString(graphic)], {type: "image/svg+xml"})
            : (await download.raster(graphic, "image/png")).blob;
          if (planned.length === 1) {
            download.save(`rnc-cuadros.${format}`, blob);
          } else {
            files.push([filename(frame.label, index + 1, format), new Uint8Array(await blob.arrayBuffer())]);
          }
        }
        if (files.length) download.save(`rnc-cuadros-${format}.zip`, download.zip(files));
      }
      panel.querySelectorAll(".annuary-place").forEach((node, index) => {
        node.textContent = matrix.blocks[index].place;
      });
      panel.querySelector("#annuary-export-data").textContent = JSON.stringify(matrix);
      dialog.close();
    } catch {
      summary.textContent = t("No se pudo generar el archivo.");
    } finally {
      running = false;
      submit.disabled = false;
      cancel.disabled = false;
      controls.forEach(control => { control.disabled = false; });
    }
  });
})();
