"""Exports of the rendered annuary matrix, including its computed totals."""

import csv
import io

from django.http import HttpResponse, HttpResponseBadRequest
from django.utils.translation import gettext as _


def export_tables(fmt, matrix, source, filters):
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

        writer.writerow([_("Publicación"), source])
        writer.writerow([_("Población y período"), matrix["population_note"]])
        writer.writerow([_("Filtros aplicados"), filters])
        writer.writerow([_("Unidad de tasa"), f"{matrix['scale']} hab."])
        writer.writerow([])
        for block, headers, rows in sections:
            writer.writerow([safe(matrix["title"]), safe(block["label"])])
            writer.writerow(headers)
            writer.writerows([safe(cell) for cell in row] for row in rows)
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
            sheet.append([str(_("Publicación")), source])
            sheet.append([str(_("Población y período")), matrix["population_note"]])
            sheet.append([str(_("Filtros aplicados")), filters])
            sheet.append([str(_("Unidad de tasa")), f"{matrix['scale']} hab."])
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
            for line in sheet.iter_rows():
                for cell in line:
                    if cell.data_type == "f":
                        cell.data_type = "s"
                    if header_start <= cell.row <= header_end or cell.row == sheet.max_row:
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
        data = _render_images(fmt, matrix, source, sections, len(row_head))
    response = HttpResponse(data, content_type=formats[fmt])
    response["Content-Disposition"] = f"attachment; filename=rnc-cuadros.{fmt}"
    return response


def _render_images(fmt, matrix, source, sections, fixed_columns):
    from matplotlib.backends.backend_pdf import PdfPages
    from matplotlib.figure import Figure
    from textwrap import fill

    pages = []
    for block, headers, rows in sections:
        for offset in range(fixed_columns, len(headers), 8):
            indexes = [*range(fixed_columns), *range(offset, min(offset + 8, len(headers)))]
            pages.append((block["label"], [fill(headers[i], 17) for i in indexes],
                          [[fill(str(row[i]), 26 if i < fixed_columns else 15) if row[i] is not None else "—"
                            for i in indexes] for row in rows]))
    stream = io.BytesIO()

    def draw(figure, page, rect):
        label, headers, rows = page
        axis = figure.add_axes(rect)
        axis.set_axis_off()
        axis.set_title(" · ".join(value for value in (matrix["title"], label) if value),
                       loc="left", fontsize=12, fontweight="bold")
        table = axis.table(cellText=rows, colLabels=headers, loc="center", cellLoc="right",
                           bbox=(0, .12, 1, .82))
        table.auto_set_font_size(False)
        table.set_fontsize(8)
        for (row, column), cell in table.get_celld().items():
            cell.set_edgecolor("#63716b")
            cell.set_linewidth(.4)
            if row in (0, len(rows)):
                cell.set_facecolor("#e8eeeb")
                cell.set_text_props(weight="bold")
            if column < fixed_columns:
                cell.set_text_props(ha="left")
        note = " · ".join([source, matrix["population_note"], f"{matrix['scale']} hab."])
        axis.text(0, .04, fill(note, 170), transform=axis.transAxes, fontsize=8)

    if fmt == "pdf":
        with PdfPages(stream) as pdf:
            for page in pages:
                fig = Figure(figsize=(12, 6))
                draw(fig, page, (.04, .06, .92, .87))
                pdf.savefig(fig)
    else:
        count = len(pages)
        figure = Figure(figsize=(12, count * 5), dpi=min(130, 17000 / (count * 5)))
        for index, page in enumerate(pages):
            draw(figure, page, (.04, 1 - (index + .94) / count, .92, .83 / count))
        figure.savefig(stream, format=fmt)
    return stream.getvalue()
