"use strict";
(() => {
  const encode = new TextEncoder();
  const t = message => window.gettext ? window.gettext(message) : message;
  const crcTable = Uint32Array.from({length: 256}, (_, index) => {
    let crc = index;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    return crc;
  });

  function zip(files, type = "application/zip") {
    const chunks = [], central = [];
    let offset = 0;
    function header(length, entries) {
      const bytes = new Uint8Array(length), view = new DataView(bytes.buffer);
      for (const [position, value, size] of entries) {
        if (size === 2) view.setUint16(position, value, true);
        else view.setUint32(position, value, true);
      }
      return bytes;
    }
    for (const [filename, content] of files) {
      const name = encode.encode(filename), data = typeof content === "string" ? encode.encode(content) : content;
      let crc = 0xffffffff;
      for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
      crc = (crc ^ 0xffffffff) >>> 0;
      chunks.push(header(30, [
        [0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [14, crc, 4],
        [18, data.length, 4], [22, data.length, 4], [26, name.length, 2],
      ]), name, data);
      central.push(header(46, [
        [0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [16, crc, 4],
        [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4],
      ]), name);
      offset += 30 + name.length + data.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    return new Blob([...chunks, ...central, header(22, [
      [0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, centralSize, 4], [16, offset, 4],
    ])], {type});
  }

  const escape = value => String(value ?? "").replace(/[<>&"']/g, char => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;",
  })[char]);

  function columnName(index) {
    let name = "";
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
      name = String.fromCharCode(65 + (n - 1) % 26) + name;
    }
    return name;
  }

  function workbook(matrix) {
    const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const packageRelationships = "http://schemas.openxmlformats.org/package/2006/relationships";
    const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const files = [], declarations = [], rels = [], sheets = [];
    const fixed = matrix.code ? [matrix.code_heading, matrix.row_heading] : [matrix.row_heading];
    for (const [index, block] of matrix.blocks.entries()) {
      const content = [], merges = [], width = fixed.length + block.columns.length;
      const lastColumn = columnName(width - 1);
      function add(cells, style = 0) {
        const row = content.length + 1;
        content.push(`<row r="${row}">${cells.map((value, column) => {
          const attrs = `r="${columnName(column)}${row}" s="${style}"`;
          if (typeof value === "number") return `<c ${attrs}><v>${value}</v></c>`;
          return `<c ${attrs} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
        }).join("")}</row>`);
        return row;
      }
      function fullWidth(value, style = 0) {
        const row = add([value], style);
        merges.push(`A${row}:${lastColumn}${row}`);
      }
      fullWidth(matrix.title, 1);
      if (matrix.population_note) fullWidth(matrix.population_note);
      if (block.label) fullWidth(block.label, 1);
      const firstHeader = content.length + 1;
      block.headers.forEach((headers, depth) => {
        const cells = depth === 0 ? [...fixed] : fixed.map(() => "");
        for (const header of headers) {
          const column = cells.length, row = content.length + 1;
          cells.push(header.label, ...Array(header.span - 1).fill(""));
          if (header.span > 1) merges.push(`${columnName(column)}${row}:${columnName(column + header.span - 1)}${row}`);
        }
        add(cells, 1);
      });
      const lastHeader = content.length;
      if (lastHeader > firstHeader) fixed.forEach((_, column) => {
        const name = columnName(column);
        merges.push(`${name}${firstHeader}:${name}${lastHeader}`);
      });
      function values(row) {
        return [...(matrix.code ? [row.code] : []), row.label, ...row.cells.map(value => value ?? "—")];
      }
      block.rows.forEach(row => add(values(row)));
      add(values(block.total), 1);
      fullWidth(`${matrix.created_label} · ${block.place}`, 1);
      block.legend.forEach(line => fullWidth(line));

      const id = index + 1, target = `worksheets/sheet${id}.xml`;
      sheets.push(`<sheet name="${escape(t("Cuadro"))} ${id}" sheetId="${id}" r:id="rId${id}"/>`);
      rels.push(`<Relationship Id="rId${id}" Type="${relationships}/worksheet" Target="${target}"/>`);
      declarations.push(`<Override PartName="/xl/${target}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
      const header = `<sheetViews><sheetView workbookViewId="0"><pane xSplit="${fixed.length}" ySplit="${lastHeader}" topLeftCell="${columnName(fixed.length)}${lastHeader+1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`;
      const sizes = `<cols><col min="1" max="${fixed.length}" width="24" customWidth="1"/><col min="${fixed.length+1}" max="${width}" width="16" customWidth="1"/></cols>`;
      files.push([`xl/${target}`, `<worksheet xmlns="${main}">${header}${sizes}<sheetData>${content.join("")}</sheetData><mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells></worksheet>`]);
    }
    rels.push(`<Relationship Id="rIdStyles" Type="${relationships}/styles" Target="styles.xml"/>`);
    files.push(
      ["[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${declarations.join("")}</Types>`],
      ["_rels/.rels", `<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ["xl/_rels/workbook.xml.rels", `<Relationships xmlns="${packageRelationships}">${rels.join("")}</Relationships>`],
      ["xl/workbook.xml", `<workbook xmlns="${main}" xmlns:r="${relationships}"><bookViews><workbookView/></bookViews><sheets>${sheets.join("")}</sheets></workbook>`],
      ["xl/styles.xml", `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EFEC"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    );
    return zip(files, type);
  }

  function csv(matrix) {
    const records = window.RncAnnuaryView.sections(matrix).flatMap((section, index) => {
      const block = matrix.blocks[index];
      return [[matrix.title, section.label], [matrix.population_note], section.headers, ...section.rows,
        [matrix.created_label, block.place], ...block.legend.map(line => [line]), []];
    });
    const quote = value => {
      let content = String(value ?? "");
      if (typeof value === "string" && /^[=+@-]/u.test(content.trimStart())) content = "'" + content;
      return '"' + content.replaceAll('"', '""') + '"';
    };
    return new Blob(["\ufeff", records.map(row => row.map(quote).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
  }

  async function raster(graphic, type) {
    const svg = new XMLSerializer().serializeToString(graphic);
    const url = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const resolution = type === "image/jpeg" ? 2 : 1.5;
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(image.width * resolution);
      canvas.height = Math.ceil(image.height * resolution);
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type, .96));
      if (!blob) throw new Error(t("No se pudo generar el archivo."));
      return {blob, width: canvas.width, height: canvas.height};
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function pdf(frames, orientation) {
    // Put the shared SVG drawing on each A4 page at its intended physical size.
    const chunks = [], offsets = [0];
    let size = 0;
    const put = value => {
      const bytes = typeof value === "string" ? encode.encode(value) : value;
      chunks.push(bytes);
      size += bytes.length;
    };
    function object(id, ...parts) {
      offsets[id] = size;
      put(`${id} 0 obj\n`);
      parts.forEach(put);
      put("\nendobj\n");
    }
    const [width, height] = orientation === "portrait" ? [595.28, 841.89] : [841.89, 595.28];
    put("%PDF-1.4\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    const pages = frames.map((_, index) => index * 3 + 3);
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(id => `${id} 0 R`).join(" ")}] >>`);
    for (const [index, frame] of frames.entries()) {
      const page = pages[index];
      const bitmap = await raster(window.RncAnnuaryLayout.svg(frame), "image/jpeg");
      const jpeg = new Uint8Array(await bitmap.blob.arrayBuffer());
      object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Picture ${page+1} 0 R >> >> /Contents ${page+2} 0 R >>`);
      object(page+1, `<< /Type /XObject /Subtype /Image /Width ${bitmap.width} /Height ${bitmap.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream");
      const draw = `q ${width} 0 0 ${height} 0 0 cm /Picture Do Q`;
      object(page+2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    }
    const xref = size;
    put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (const offset of offsets.slice(1)) put(`${String(offset).padStart(10, "0")} 00000 n \n`);
    put(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, {type: "application/pdf"});
  }

  function save(name, blob) {
    const address = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = address;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(address), 30000);
  }

  window.RncAnnuaryDownload = {zip, csv, workbook, raster, pdf, save};
})();
