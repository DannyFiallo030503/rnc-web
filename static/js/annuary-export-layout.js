"use strict";
(() => {
  const t = message => window.gettext ? window.gettext(message) : message;
  const format = (message, values) => t(message).replace(/%\((\w+)\)s/g, (_, key) => values[key]);
  const measure = document.createElement("canvas").getContext("2d");
  const MARGIN = 32;
  const GAP = 24;
  const FONT = 13;
  const LINE = 17;

  function widthOf(text, size = FONT, bold = false) {
    measure.font = `${bold ? "bold " : ""}${size}px Arial`;
    return measure.measureText(String(text)).width;
  }

  function wrap(text, limit, size = FONT, bold = false) {
    const lines = [];
    let line = "";
    for (const word of String(text || "").split(/\s+/u).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (widthOf(next, size, bold) <= limit) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const character of word) {
        if (line && widthOf(line + character, size, bold) > limit) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
  }

  function subset(block, indexes) {
    const sliceRow = row => ({
      ...row, cells: indexes.map(index => row.cells[index]),
      displayed: indexes.map(index => row.displayed[index]),
    });
    return {
      ...block, columns: indexes.map(index => block.columns[index]),
      rows: block.rows.map(sliceRow), total: sliceRow(block.total),
    };
  }

  function groupedBlocks(matrix, options) {
    const groups = new Map();
    const append = (key, label, block) => {
      if (!groups.has(key)) groups.set(key, {label, blocks: []});
      groups.get(key).blocks.push(block);
    };
    matrix.blocks.forEach((block, index) => {
      if (options.grouping === "sex") {
        const sexGroups = new Map();
        block.columns.forEach((_, column) => {
          const key = block.column_sexes?.[column] || "";
          if (!sexGroups.has(key)) sexGroups.set(key, []);
          sexGroups.get(key).push(column);
        });
        for (const [key, indexes] of sexGroups) {
          const label = t({Hombres: "Masculino", Mujeres: "Femenino"}[key] || "Sin desglose por sexo");
          append(key, label, subset(block, indexes));
        }
      } else if (options.grouping === "table") {
        append(index, block.label || format("Cuadro %(number)s", {number: index + 1}), block);
      } else if (options.grouping === "custom") {
        const name = options.names[index]?.trim() || t("Grupo 1");
        append(name, name, block);
      } else {
        append("all", "", block);
      }
    });
    return [...groups.values()];
  }

  function columnsForWidth(matrix, block, limit) {
    const fixed = matrix.code ? [76, 185] : [190];
    const available = limit - fixed.reduce((sum, value) => sum + value, 0);
    const rows = [...block.rows, block.total];
    const widths = block.columns.map((column, index) => Math.max(
      76,
      Math.min(122, widthOf(column.at(-1), FONT, true) + 18),
      ...rows.map(row => Math.ceil(widthOf(row.displayed[index], FONT, row === block.total)) + 16),
    ));
    const slices = [];
    const prefix = index => JSON.stringify(block.columns[index].slice(0, -1));
    for (let start = 0; start < widths.length;) {
      let end = start, used = 0, boundary = start;
      while (end < widths.length && (end === start || used + widths[end] <= available)) {
        used += widths[end++];
        if (end === widths.length || prefix(end) !== prefix(end - 1)) boundary = end;
      }
      if (boundary > start) end = boundary;
      const indices = Array.from({length: end - start}, (_, index) => start + index);
      slices.push({block: subset(block, indices), fixed, widths: widths.slice(start, end)});
      start = end;
    }
    return slices;
  }

  function headersFor(columns, widths) {
    return columns[0].map((_, depth) => {
      const groups = [];
      for (const [index, column] of columns.entries()) {
        const key = JSON.stringify(column.slice(0, depth + 1));
        if (groups.length && groups.at(-1).key === key) groups.at(-1).width += widths[index];
        else groups.push({key, width: widths[index], label: column[depth]});
      }
      return groups;
    });
  }

  function layout(matrix, slice, rows, maxWidth) {
    const {block, fixed, widths} = slice;
    const tableWidth = [...fixed, ...widths].reduce((sum, width) => sum + width, 0);
    const textWidth = Math.min(maxWidth, Math.max(tableWidth, 520)) - 4;
    const title = wrap(matrix.title, textWidth, 19, true);
    const context = wrap(matrix.population_note, textWidth, 12);
    const caption = block.label ? wrap(block.label, textWidth, 14, true) : [];
    const headerRows = headersFor(block.columns, widths).map(cells => {
      const measured = cells.map(cell => ({...cell, lines: wrap(cell.label, cell.width - 10, FONT, true)}));
      return {cells: measured, height: 8 + LINE * Math.max(...measured.map(cell => cell.lines.length))};
    });
    const fixedHeaders = (matrix.code ? [matrix.code_heading, matrix.row_heading] : [matrix.row_heading])
      .map((label, index) => wrap(label, fixed[index] - 14, FONT, true));
    const lastHeader = headerRows.at(-1);
    const headHeight = headerRows.reduce((sum, row) => sum + row.height, 0);
    lastHeader.height += Math.max(0, 8 + LINE * Math.max(...fixedHeaders.map(lines => lines.length)) - headHeight);
    const padding = matrix.style === "compact" ? 4 : 8;
    const dataRows = [...rows, block.total].map((row, index) => {
      const label = wrap(row.label, fixed.at(-1) - 14, FONT, true);
      return {row, label, index, height: padding + LINE * label.length, total: row === block.total};
    });
    const stamp = wrap(`${matrix.created_label} · ${block.place}`, textWidth, 11, true);
    const legend = (block.legend || []).flatMap(line => wrap(line, textWidth, 11));
    // Reserve one line for the continuation marker before deciding vertical breaks.
    const height = title.length * 25 + context.length * 17 + caption.length * 20 + 26 +
      headerRows.reduce((sum, row) => sum + row.height, 0) +
      dataRows.reduce((sum, row) => sum + row.height, 0) + 12 + (stamp.length + legend.length) * 15;
    return {title, context, caption, headerRows, dataRows, fixedHeaders, stamp, legend, fixed, widths,
      width: Math.max(tableWidth, Math.min(maxWidth, 520)), tableWidth, height};
  }

  function splitBlock(matrix, block, bounds) {
    const parts = [];
    for (const slice of columnsForWidth(matrix, block, bounds.contentWidth)) {
      let rows = [];
      for (const row of slice.block.rows) {
        if (rows.length && layout(matrix, slice, [...rows, row], bounds.contentWidth).height > bounds.contentHeight) {
          parts.push(layout(matrix, slice, rows, bounds.contentWidth));
          rows = [];
        }
        rows.push(row);
      }
      parts.push(layout(matrix, slice, rows, bounds.contentWidth));
    }
    if (parts.length > 1) parts.forEach((part, index) => {
      part.continuation = format("Parte %(current)s de %(total)s", {current: index + 1, total: parts.length});
    });
    return parts;
  }

  function plan(matrix, options) {
    const pdf = options.format === "pdf";
    const landscape = options.orientation !== "portrait";
    const sheet = pdf
      ? {width: landscape ? 1122 : 794, height: landscape ? 794 : 1122}
      : {width: 1250, height: 7000};
    const bounds = {contentWidth: sheet.width - 2 * MARGIN, contentHeight: sheet.height - 2 * MARGIN};
    const buckets = groupedBlocks(matrix, {...options, grouping: pdf ? "all" : options.grouping});
    return buckets.flatMap(group => {
      const frames = [];
      let parts = [], used = 0;
      const flush = () => {
        if (!parts.length) return;
        frames.push({
          label: group.label, parts, style: matrix.style,
          width: pdf ? sheet.width : Math.max(...parts.map(part => part.width)) + 2 * MARGIN,
          height: pdf ? sheet.height : used + 2 * MARGIN,
        });
        parts = [];
        used = 0;
      };
      for (const block of group.blocks) {
        for (const part of splitBlock(matrix, block, bounds)) {
          if (parts.length && used + GAP + part.height > bounds.contentHeight) flush();
          used += part.height + (parts.length ? GAP : 0);
          parts.push(part);
          if (pdf && options.pageMode !== "fit") flush();
        }
      }
      flush();
      return frames;
    });
  }

  function svg(frame) {
    const NS = "http://www.w3.org/2000/svg";
    const graphic = document.createElementNS(NS, "svg");
    const append = (tag, attrs, text) => {
      const element = document.createElementNS(NS, tag);
      for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
      if (text !== undefined) element.textContent = text;
      graphic.append(element);
    };
    const rect = (x, y, width, height, fill) => append("rect", {x, y, width, height, fill});
    const rule = (x, y, width, color, strokeWidth = 1) =>
      append("line", {x1: x, x2: x + width, y1: y, y2: y, stroke: color, "stroke-width": strokeWidth});
    const lines = (texts, x, baseline, {size = FONT, height = LINE, bold = false, anchor = "start", fill = "#273531"} = {}) => {
      texts.forEach((text, index) => append("text", {
        x, y: baseline + index * height, "font-size": size, "font-weight": bold ? 700 : 400, "text-anchor": anchor, fill,
      }, text));
    };
    graphic.setAttribute("width", frame.width);
    graphic.setAttribute("height", frame.height);
    graphic.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`);
    graphic.setAttribute("font-family", "Arial, sans-serif");
    graphic.setAttribute("role", "img");
    append("title", {}, frame.label || t("Cuadros de incidencia"));
    rect(0, 0, frame.width, frame.height, "#ffffff");
    let origin = MARGIN;
    for (const part of frame.parts) {
      const x = MARGIN;
      let y = origin;
      lines(part.title, x, y + 19, {size: 19, height: 25, bold: true});
      y += part.title.length * 25;
      lines(part.context, x, y + 12, {size: 12, height: 17});
      y += part.context.length * 17 + 4;
      lines(part.caption, x, y + 14, {size: 14, height: 20, bold: true});
      y += part.caption.length * 20;
      if (part.continuation) lines([part.continuation], x, y + 12, {size: 11});
      y += 22;

      const headerHeight = part.headerRows.reduce((sum, row) => sum + row.height, 0);
      const headerFill = frame.style === "annuary" ? "#ffffff" : "#edf2ef";
      rect(x, y, part.tableWidth, headerHeight, headerFill);
      rule(x, y, part.tableWidth, "#38483f", 2);
      let fixedX = x;
      for (const [index, width] of part.fixed.entries()) {
        lines(part.fixedHeaders[index], fixedX + width / 2,
          y + (headerHeight - part.fixedHeaders[index].length * LINE) / 2 + 13,
          {anchor: "middle", bold: true});
        fixedX += width;
      }
      for (const heading of part.headerRows) {
        let cellX = fixedX;
        for (const cell of heading.cells) {
          lines(cell.lines, cellX + cell.width / 2, y + (heading.height - cell.lines.length * LINE) / 2 + 13,
            {anchor: "middle", bold: true});
          cellX += cell.width;
        }
        y += heading.height;
        rule(fixedX, y, part.tableWidth - fixedX, "#83938b");
      }
      rule(x, y, part.tableWidth, "#83938b");
      for (const item of part.dataRows) {
        if (item.total || (frame.style === "striped" && item.index % 2)) {
          rect(x, y, part.tableWidth, item.height, item.total ? "#edf2ef" : "#f2f6f4");
        }
        if (item.total) rule(x, y, part.tableWidth, "#38483f", 2);
        const baseline = y + (item.height - LINE) / 2 + 13;
        if (part.fixed.length === 2) lines([item.row.code], x + 7, baseline, {bold: item.total});
        lines(item.label, fixedX - part.fixed.at(-1) + 7,
          y + (item.height - item.label.length * LINE) / 2 + 13, {bold: true});
        let end = fixedX;
        item.row.displayed.forEach((value, index) => {
          end += part.widths[index];
          lines([value], end - 7, baseline, {anchor: "end", bold: item.total});
        });
        y += item.height;
        rule(x, y, part.tableWidth, item.total ? "#38483f" : "#d6ddd9", item.total ? 2 : 1);
      }
      y += 20;
      lines(part.stamp, x, y, {size: 11, height: 15, bold: true});
      y += 15 * part.stamp.length;
      lines(part.legend, x, y, {size: 11, height: 15, fill: "#52635b"});
      origin += part.height + GAP;
    }
    return graphic;
  }

  window.RncAnnuaryLayout = {plan, svg};
})();
