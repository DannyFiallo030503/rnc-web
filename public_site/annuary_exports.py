"""Exports of the rendered annuary matrix, including its computed totals."""

import csv
import io

from django.http import HttpResponse, HttpResponseBadRequest
from django.utils.translation import gettext as _


def export_tables(fmt, matrix):
    formats = {
        "csv": "text/csv; charset=utf-8",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pdf": "application/pdf",
        "png": "image/png",
        "svg": "image/svg+xml",
    }
    if fmt not in formats:
        return HttpResponseBadRequest(_("Formato no admitido."))
    prefix = [matrix["code_heading"]] if matrix["code"] else []
    row_head = [*prefix, matrix["row_heading"]]
    sections = []
    for block in matrix["blocks"]:
        headers = [*row_head, *(" · ".join(part for part in column if part) for column in block["columns"])]
        rows = [[*([row["code"]] if prefix else []), row["label"], *row["cells"]]
                for row in [*block["rows"], block["total"]]]
        sections.append((block, headers, rows))

    if fmt == "csv":
        stream = io.StringIO()
        writer = csv.writer(stream)
        # Do not expose a spreadsheet formula through a user-defined caption.
        def safe(value):
            return "'" + value if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")) else value

        for block, headers, rows in sections:
            writer.writerow([safe(matrix["title"]), safe(block["label"])])
            writer.writerow([matrix["population_note"]])
            writer.writerow(headers)
            writer.writerows([safe(cell) for cell in row] for row in rows)
            writer.writerow([matrix["created_label"], safe(block["place"])])
            writer.writerows([line] for line in block["legend"])
            writer.writerow([])
        data = "\ufeff" + stream.getvalue()
    elif fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter

        stream = io.BytesIO()
        book = Workbook()
        book.remove(book.active)
        for index, (block, _headers, rows) in enumerate(sections, 1):
            sheet = book.create_sheet(f"Cuadro {index}")
            sheet.append([matrix["title"], block["label"]])
            sheet.append([matrix["population_note"]])
            header_start = sheet.max_row + 1
            for depth, headings in enumerate(block["headers"]):
                sheet.append([*(row_head if depth == 0 else [""] * len(row_head)),
                              *(heading["label"] for heading in headings for _ in range(heading["span"]))])
                column = len(row_head) + 1
                for heading in headings:
                    span = heading["span"]
                    if span > 1:
                        sheet.merge_cells(start_row=sheet.max_row, end_row=sheet.max_row,
                                          start_column=column, end_column=column + span - 1)
                    column += span
            header_end = sheet.max_row
            for row in rows:
                sheet.append(row)
            total_row = sheet.max_row
            for line in [f"{matrix['created_label']} · {block['place']}", *block["legend"]]:
                sheet.append([line])
                sheet.merge_cells(start_row=sheet.max_row, start_column=1,
                                  end_row=sheet.max_row, end_column=len(_headers))
            if header_start < header_end:
                for column in range(1, len(row_head) + 1):
                    sheet.merge_cells(start_row=header_start, start_column=column,
                                      end_row=header_end, end_column=column)
            for line in sheet.iter_rows():
                for cell in line:
                    if cell.data_type == "f":
                        cell.data_type = "s"
                    if header_start <= cell.row <= header_end or cell.row == total_row:
                        cell.font = Font(bold=True)
                        cell.fill = PatternFill("solid", fgColor="E8EEEB")
                        cell.alignment = Alignment(wrap_text=True, vertical="center")
            for column in range(1, sheet.max_column + 1):
                sheet.column_dimensions[get_column_letter(column)].width = 34 if column == len(row_head) else 16
            for row in range(header_start, header_end + 1):
                sheet.row_dimensions[row].height = 24
            sheet.freeze_panes = sheet.cell(header_end + 1, len(row_head) + 1)
        book.save(stream)
        data = stream.getvalue()
    else:
        data, extension = _render_images(fmt, matrix, row_head)
        if extension == "zip":
            formats["zip"] = "application/zip"
            fmt = extension
    response = HttpResponse(data, content_type=formats[fmt])
    response["Content-Disposition"] = f"attachment; filename=rnc-cuadros.{fmt}"
    return response


def append_table_pages(pdf, matrix):
    row_head = [matrix["code_heading"], matrix["row_heading"]] if matrix["code"] else [matrix["row_heading"]]
    _render_images("pdf", matrix, row_head, pdf_target=pdf)


def _render_images(fmt, matrix, row_head, *, pdf_target=None):
    """Keep merged headings in direct downloads, with readable pages."""
    from textwrap import wrap
    from zipfile import ZipFile, ZIP_DEFLATED

    from matplotlib.backends.backend_pdf import PdfPages
    from matplotlib.figure import Figure
    from matplotlib.patches import Rectangle

    from .annuary_tables import _header_paths
    from .templatetags.locale_format import annuary_number

    def lines(value, size):
        return wrap(str(value), size) or [""]

    def partitions(columns):
        start = 0
        while start < len(columns):
            end = min(start + 8, len(columns))
            if end < len(columns):
                splits = [index for index in range(start + 1, end + 1)
                          if columns[index - 1][:-1] != columns[index][:-1]]
                if splits:
                    end = splits[-1]
            yield start, end
            start = end

    def make_parts():
        for block in matrix["blocks"]:
            ranges = list(partitions(block["columns"]))
            for index, (start, end) in enumerate(ranges, 1):
                headings = _header_paths(block["columns"][start:end])
                records = []
                for row in [*block["rows"], block["total"]]:
                    records.append((row["code"], lines(row["label"], 29),
                                    [annuary_number(value) if value is not None else "—"
                                     for value in row["cells"][start:end]]))
                part_label = _("Parte %(current)s de %(total)s") % {
                    "current": index, "total": len(ranges),
                } if len(ranges) > 1 else ""
                yield block, str(part_label), headings, records

    def draw(fig, part, origin, panel_height):
        block, part_label, headings, rows = part
        axis = fig.add_axes((.035, origin, .93, panel_height))
        axis.set_axis_off()
        widths = [1.0, 2.65] if matrix["code"] else [2.65]
        fixed = sum(widths)
        width = fixed + sum(header["span"] for header in headings[-1]) * 1.1
        axis.set_xlim(0, max(6, width))
        y = 0

        def line_text(x, y_pos, values, *, font=9.8, bold=False, center=False):
            for index, value in enumerate(values):
                axis.text(x, y_pos + index * .27, value, ha="center" if center else "left",
                          va="top", fontsize=font, weight="bold" if bold else "normal", color="#273531")

        title = lines(" · ".join(item for item in (matrix["title"], block["label"], part_label) if item), 105)
        line_text(0, y, title, font=12, bold=True)
        y += .3 * len(title) + .1
        context = lines(matrix["population_note"], 135)
        line_text(0, y, context, font=8.8)
        y += .27 * len(context) + .18

        axis.hlines(y, 0, width, color="#38483f", linewidth=1.5)
        first = y
        for heading in headings:
            wrapped = [(cell["span"] * 1.1, lines(cell["label"], cell["span"] * 13)) for cell in heading]
            height = .31 * max(len(text) for _, text in wrapped) + .17
            x = fixed
            for cell_width, text in wrapped:
                line_text(x + cell_width / 2, y + .06, text, font=8.9, bold=True, center=True)
                x += cell_width
            y += height
            axis.hlines(y, fixed, width, color="#83938b", linewidth=.5)
        offset = 0
        for length, label in zip(widths, row_head):
            line_text(offset + .05, first + .10, lines(label, int(length * 12)), font=8.9, bold=True)
            offset += length
        axis.hlines(y, 0, width, color="#83938b", linewidth=.6)

        for index, (code, category, values) in enumerate(rows):
            total = index == len(rows) - 1
            height = (.31 if matrix["style"] == "compact" else .39) + (len(category) - 1) * .27
            if total or (matrix["style"] == "striped" and index % 2):
                axis.add_patch(Rectangle((0, y), width, height, color="#edf2ef", linewidth=0))
            if total:
                axis.hlines(y, 0, width, color="#38483f", linewidth=1.3)
            if matrix["code"]:
                line_text(.05, y + .04, [code], bold=total)
            line_text(fixed - widths[-1] + .05, y + .04, category, bold=True)
            for column, value in enumerate(values):
                axis.text(fixed + 1.1 * (column + 1) - .06, y + .04, value,
                          ha="right", va="top", fontsize=9.8, weight="bold" if total else "normal")
            y += height
            axis.hlines(y, 0, width, color="#38483f" if total else "#d6ddd9", linewidth=1.2 if total else .4)

        y += .14
        stamp = lines(f"{matrix['created_label']} · {block['place']}", 126)
        line_text(0, y, stamp, font=8.8, bold=True)
        y += .27 * len(stamp)
        for legend in block["legend"]:
            wrapped = lines(legend, 135)
            line_text(0, y, wrapped, font=8.6)
            y += .27 * len(wrapped)
        axis.set_ylim(max(7, y + .25), -.05)

    parts = list(make_parts())
    stream = io.BytesIO()
    if fmt == "pdf":
        def add_pages(pdf):
            for part in parts:
                figure = Figure(figsize=(11.69, 8.27))
                draw(figure, part, .045, .91)
                pdf.savefig(figure)

        if pdf_target is not None:
            add_pages(pdf_target)
        else:
            with PdfPages(stream) as pdf:
                add_pages(pdf)
    else:
        def image(batch):
            figure = Figure(figsize=(11.69, 7.5 * len(batch)), dpi=140)
            for index, part in enumerate(batch):
                draw(figure, part, 1 - (index + .96) / len(batch), .90 / len(batch))
            output = io.BytesIO()
            figure.savefig(output, format=fmt)
            return output.getvalue()

        if len(parts) <= 4:
            return image(parts), fmt
        with ZipFile(stream, "w", compression=ZIP_DEFLATED) as archive:
            for index, start in enumerate(range(0, len(parts), 4), 1):
                archive.writestr(f"rnc-cuadros-{index:02}.{fmt}", image(parts[start:start+4]))
        fmt = "zip"
    return stream.getvalue(), fmt
