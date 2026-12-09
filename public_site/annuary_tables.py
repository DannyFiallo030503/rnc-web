"""Configurable incidence tables over the public cube."""

from itertools import product
import re

from django.utils import timezone
from django.utils.translation import gettext as _

from .aggregate_statistics import (
    COHORT_AGES, FILTER_FIELDS, WEIGHTS, _expanded_site_filters,
    _has_multiple_values, _summary, rate_scale,
)
from .labels import category_label

# Filter keys and cube keys differ for age and year.
AXES = ("sex", "age_group", "period", "territory", "municipality", "site", "site_group", "morphology", "stage")
MEASURES = ("count", "tumors", "persons", "rate", "asr", "share", "population", "vh", "scd")
PRESETS = {
    "custom": ("Personalizada", "", ("sex",), "", ("tumors", "persons", "share", "rate", "asr", "population", "vh", "scd"), ""),
    "province": ("Provincias", "territory", ("sex",), "", ("count", "rate", "asr"), ""),
    "municipality": ("Municipios", "municipality", ("sex",), "", ("count", "rate", "asr"), ""),
    "leading": ("Principales localizaciones", "site", (), "sex", ("count", "rate", "asr"), "20+"),
    "child": ("Infancia por edad", "site_group", ("age_group",), "", ("count", "rate", "asr"), "0-19"),
    "adult": ("Adultos por edad", "site", ("age_group",), "sex", ("count", "rate"), "20+"),
    "young": ("Adultos de 20 a 29", "site", ("age_group",), "sex", ("count", "rate"), "20-29"),
    "middle": ("Adultos de 30 a 44", "site", ("age_group",), "sex", ("count", "rate"), "30-44"),
    "older": ("Adultos de 45 a 59", "site", ("age_group",), "sex", ("count", "rate"), "45-59"),
    "senior": ("Adultos de 60 y más", "site", ("age_group",), "sex", ("count", "rate"), "60+"),
    "detail": ("Detalle CIE-10", "site", ("sex",), "", ("count", "rate", "asr"), "20+"),
    "apparatus": ("Grupos tumorales principales", "site_group", ("sex",), "", ("count", "rate", "asr"), "20+"),
}
SETTINGS = (
    "table_preset", "table_rows", "table_column", "table_column2", "table_panels",
    "table_measures", "table_rank", "table_order", "table_age_range", "table_age_groups",
    "table_year_groups", "table_style", "table_total_column", "table_code", "table_title", "table_place",
)
SET_OPTIONS = {"table_measures"}
ADULT_C00_96_PRESETS = {"leading", "adult", "young", "middle", "older", "senior", "apparatus"}
ADULT_AGE_COLUMNS = "20-24,25-29,30-34,35-39,40-44,45-49,50-54,55-59,60+"


def control_catalog():
    return {key: [_(name), rows, list(columns), panels, list(measures), age_range]
            for key, (name, rows, columns, panels, measures, age_range) in PRESETS.items()}


def _ranges(value):
    """Parse a comma-separated list of inclusive intervals, e.g. 2014-2016,2022."""
    if not value:
        return []
    parsed = []
    for token in value.replace("–", "-").split(","):
        match = re.fullmatch(r"\s*(\d{1,4})(?:\s*(-)\s*(\d{1,4})|(\+))?\s*", token)
        if not match:
            raise ValueError(_("Escriba grupos separados por comas, por ejemplo 20–29, 30–44, 60+."))
        start = int(match[1])
        end = int(match[3]) if match[2] else (9999 if match[4] else start)
        if end < start or any(start <= old_end and old_start <= end for old_start, old_end, _ in parsed):
            raise ValueError(_("Los grupos deben tener límites válidos y no solaparse."))
        parsed.append((start, end, f"{start}+" if match[4] else f"{start}–{end}" if start != end else str(start)))
    return sorted(parsed)


def _in_range(age, start, end):
    lower = int(re.match(r"\d+", age)[0])
    upper = 9999 if age.endswith("+") else lower + 4
    if lower <= end and upper >= start and not (start <= lower and upper <= end):
        raise ValueError(_("Use límites que incluyan quinquenios completos. Para el último grupo use 85+."))
    return start <= lower and upper <= end


def _automatic(params):
    axis = params["dimension"]
    if axis == "municipality" or params.get("municipality"):
        return "municipality"
    if axis == "territory":
        return "province"
    if axis not in {"site", "site_group"}:
        return "custom"
    if params["cohort"] == "child":
        return "child"
    if params["cohort"] == "adult":
        ages = params.get("age") or []
        if ages:
            for key in ("young", "middle", "older", "senior"):
                start, end, _label = _ranges(PRESETS[key][-1])[0]
                if set(ages) == {age for age in COHORT_AGES["adult"] if _in_range(age, start, end)}:
                    return key
            return "adult"
        return "leading"
    return "custom"


def _label(release, field, value):
    if field == "sex":
        return str(_({"Hombres": "Masculino", "Mujeres": "Femenino"}.get(value, value)))
    labels = release.get("option_labels", {}).get(field, {})
    if field == "site_group":
        labels = release.get("site_group_labels", {})
    return category_label(labels.get(value, value))


def _member_options(release, conditions, axis, periods, ages):
    if axis == "site_group":
        by_group = {}
        for site in conditions.get("site", release["options"]["site"]):
            group = release.get("site_groups", {}).get(site)
            if group:
                by_group.setdefault(group, []).append(site)
        return [(_label(release, axis, group), group, {"site": members})
                for group, members in sorted(by_group.items())]

    choices = conditions.get(axis, release["options"].get(axis, []))
    if not choices and axis in {"morphology", "stage"}:
        choices = sorted(release.get("option_labels", {}).get(axis, {}))
    ranges = periods if axis == "period" else ages if axis == "age_group" else []
    if ranges:
        return [(label, label, {axis: members}) for start, end, label in ranges
                if (members := [value for value in choices if
                    (start <= int(value) <= end if axis == "period" else _in_range(value, start, end))])]
    if axis == "sex":
        choices = sorted(choices, key=lambda value: (value not in ("Hombres", "Mujeres"), value))
    return [(_label(release, axis, value), value, {axis: [value]}) for value in choices]


def _merge(*parts):
    combined = {}
    for part in parts:
        for key, values in part.items():
            combined[key] = [value for value in values if value in combined[key]] if key in combined else list(values)
    return combined


def _statistic(release, conditions, baseline, cohort, unit, measures, rates):
    if any(not members for members in conditions.values()):
        return dict.fromkeys(measures)
    stats = _summary(release, conditions)
    persons = stats["persons"]
    if not release.get("persons_disjoint") and _has_multiple_values(conditions):
        persons = None
    count, population = persons if unit == "persons" else stats["tumors"], stats["population"]
    scale = rate_scale(cohort)
    result = {
        "count": count,
        "tumors": stats["tumors"],
        "persons": persons,
        "population": population or None,
        "rate": round(count / population * scale, 2) if rates and count is not None and population else None,
        "share": round(count / baseline * 100, 2) if baseline and count is not None else None,
    }
    for field in ("vh", "scd"):
        result[field] = (round(stats[field] / stats["tumors"] * 100, 2)
                         if stats["tumors"] and stats[f"{field}_known"] == stats["tumors"] else None)
    result["asr"] = None
    expected_ages = COHORT_AGES[cohort]
    # Reuse the current standard; age-limited cells receive specific rates.
    if "asr" in measures and rates and set(conditions.get("age_group", expected_ages)) == set(expected_ages):
        age_stats = [_summary(release, {**conditions, "age_group": [age]}) for age in expected_ages]
        if all(item[unit] is not None and item["population"] > 0 for item in age_stats):
            weighted = sum(WEIGHTS[age] * item[unit] / item["population"] for age, item in zip(expected_ages, age_stats))
            result["asr"] = round(scale * weighted / sum(WEIGHTS[age] for age in expected_ages), 2)
    return result


def _header_paths(columns):
    levels = max(map(len, columns), default=0)
    matrix = []
    for depth in range(levels):
        row = []
        previous = None
        for column in columns:
            name = column[depth] if depth < len(column) else ""
            prefix = column[:depth + 1]
            if row and prefix == previous:
                row[-1]["span"] += 1
            else:
                row.append({"label": name, "span": 1})
            previous = prefix
        matrix.append(row)
    return matrix


def build_tables(params, controls, release, dimensions):
    """Resolve presets, calculate the top ten and compute totals from the full filter."""
    get = controls.get
    requested = get("table_preset", "auto")
    active = _automatic(params) if requested not in PRESETS else requested
    name, preset_rows, columns, panels, measures, age_range = PRESETS[active]
    axis = get("table_rows") or preset_rows or params["dimension"]
    if axis not in AXES or axis not in dimensions:
        raise ValueError(_("Seleccione una dimensión de filas disponible."))
    axes = (get("table_column", "auto"), get("table_column2", "auto"))
    axes = [columns[index] if value == "auto" and index < len(columns) else value
            for index, value in enumerate(axes)]
    panels = get("table_panels", "auto") if get("table_panels", "auto") != "auto" else panels
    panels = panels if panels in AXES and panels != axis else ""
    axes = list(dict.fromkeys(value for value in axes if value in AXES and value not in (axis, panels)))
    periods = _ranges(get("table_year_groups", ""))
    age_columns = ADULT_AGE_COLUMNS if active == "adult" and "age_group" in (axis, panels, *axes) else ""
    ages = _ranges(get("table_age_groups") or age_columns)
    selected_years = params.get("year") or release["options"]["period"]
    if (periods or len(selected_years) > 1) and "period" not in (axis, panels, *axes):
        axes.insert(0, "period")

    requested_measures = get("table_measures") or measures
    measures = list(dict.fromkeys(value for value in requested_measures if value in MEASURES)) or ["count"]
    rank = get("table_rank") or (params["metric"] if params["chart"] != "table" else "count")
    rank = rank if rank in MEASURES else "count"
    cohort, unit = params["cohort"], params["unit"]
    if age_range and requested in PRESETS:
        cohort = "child" if active == "child" else "adult"
    scope = _ranges(get("table_age_range") or age_range) if age_range or get("table_age_range") else []
    if len(scope) > 1:
        raise ValueError(_("Indique un solo intervalo para la población de la tabla."))
    normalized = _expanded_site_filters(params, release)
    conditions = {field: list(normalized[key]) for key, field in FILTER_FIELDS.items() if normalized.get(key)}
    # Full-cohort totals can use an exact margin only when no age subset is imposed.
    allowed = COHORT_AGES[cohort]
    if scope:
        start, end, _label = scope[0]
        allowed = [age for age in allowed if _in_range(age, start, end)]
    if cohort != "all" or scope or "age_group" in conditions:
        conditions["age_group"] = [age for age in allowed if age in conditions.get("age_group", allowed)]
    if periods:
        conditions["period"] = [year for year in selected_years if any(start <= int(year) <= end for start, end, _ in periods)]
    if ages:
        included = [age for age in allowed if any(_in_range(age, start, end) for start, end, _ in ages)]
        conditions["age_group"] = [age for age in included if age in conditions.get("age_group", allowed)]
    total_code = ""
    total_filters = {}
    if not params.get("site"):
        if active in ADULT_C00_96_PRESETS:
            conditions["site"] = _expanded_site_filters({"site": ["ANUARIO:C00-96"]}, release)["site"]
            total_code = "C00–96"
        elif active == "detail":
            total_filters["site"] = _expanded_site_filters({"site": ["DOCX:C00-97"]}, release)["site"]
            total_code = "C00–97"
    if cohort != "all" and "site" in conditions:
        system = "C10" if cohort == "adult" else "CICN"
        conditions["site"] = [site for site in conditions["site"] if release.get("site_systems", {}).get(site) == system]
    if axis == "stage" or "stage" in (*axes, panels):
        conditions["stage"] = list(release.get("option_labels", {}).get("stage", {}))
    if any(not values for values in conditions.values()):
        return None

    def options(field, base):
        return _member_options(release, base, field, periods, ages)

    code_column = get("table_code", "yes") != "no" and axis in {"site", "site_group", "territory", "municipality", "morphology", "stage"}
    measure_names = {
        "count": _("Personas distintas") if unit == "persons" else _("N.º de tumores"),
        "tumors": _("N.º de tumores"), "persons": _("Personas distintas"),
        "rate": _("TE") if "age_group" in (*axes, panels, axis) else _("TC"),
        "asr": _("TAM"), "share": _("Frecuencia (%)"), "population": _("Población"),
        "vh": _("VH (%)"), "scd": _("SCD (%)"),
    }
    title = get("table_title", "").strip()[:120]
    if not title:
        title = _("Incidencia por %(dimension)s") % {"dimension": dimensions[axis]} if active == "custom" else _(name)
    display_order = get("table_order") or ("code" if active == "detail" else "rank")
    output = []
    panel_groups = options(panels, conditions) if panels else [("", "", {})]
    total_column = get("table_total_column", "auto")
    show_combined = total_column == "yes" or (total_column == "auto" and active not in {"province", "detail"})
    rates = "stage" not in (*axes, axis, panels) and not (
        cohort == "all" and ("site" in conditions or any(field.startswith("site") for field in (*axes, axis, panels)))
    )
    fields = [axis, panels, *axes]
    if {"site", "site_group"} <= set(fields) or {"morphology", "stage"} <= set(fields):
        raise ValueError(_("Estas dimensiones no pueden cruzarse en el agregado publicado."))
    if len(panel_groups) > 24:
        raise ValueError(_("Reduzca los grupos o seleccione filtros para mostrar hasta 24 cuadros."))
    for panel_label, _key, panel_filter in panel_groups:
        base = _merge(conditions, panel_filter)
        baseline = _summary(release, _merge(base, total_filters))[unit]
        candidates = options(axis, base)
        ranked = []
        for label, key, filters in candidates:
            row_filters = _merge(base, filters)
            if any(not items for items in row_filters.values()) or not _summary(release, row_filters)["tumors"]:
                continue
            stats = _statistic(release, row_filters, baseline, cohort, unit, [rank], rates)
            value = stats[rank]
            ranked.append((value is None, -(value or 0), key, label, filters))
        rank_label = measure_names[rank]
        if ranked and all(row[0] for row in ranked) and rank != "count":
            ranked = [(False, -_summary(release, _merge(base, filters))["tumors"], key, label, filters)
                      for _, _, key, label, filters in ranked]
            rank_label = _("N.º de tumores")
        ranked.sort(key=lambda row: row[:3])
        if not ranked:
            continue
        selected = ranked[:10]
        if display_order == "code":
            selected.sort(key=lambda row: row[2])
        members = [options(field, base) for field in axes]
        if any(not values for values in members):
            continue
        if not axes:
            groups = [((), {})]
        else:
            size = 1
            for categories in members:
                size *= len(categories)
            if size * len(measures) > 180:
                raise ValueError(_("Seleccione menos columnas o indicadores para mostrar la tabla."))
            groups = [(tuple(item[0] for item in combo), _merge(*(item[2] for item in combo)))
                      for combo in product(*members)]
            if show_combined:
                combined_label = _("Ambos sexos") if axes == ["sex"] and not params.get("sex") else _("Total")
                groups.append(((combined_label,), {}))
        columns_out = []
        column_sexes = []
        cells_out = []
        for path, filters in groups:
            column_base = _merge(base, filters)
            group_count = _summary(release, _merge(column_base, total_filters))[unit]
            group_measures = [
                measure for measure in measures
                if measure != "asr" or not filters.get("age_group") or measures == ["asr"]
            ]
            column_sex = column_base.get("sex", [])
            for measure in group_measures:
                column_sexes.append(column_sex[0] if len(column_sex) == 1 else "")
                columns_out.append([*path, *([""] * (len(axes) - len(path))), str(measure_names[measure])])
            cells_out.append((column_base, group_count, group_measures))

        def row_cells(filters):
            cells = []
            for column_base, group_count, group_measures in cells_out:
                stats = _statistic(release, _merge(column_base, filters), group_count, cohort, unit, group_measures, rates)
                cells.extend(stats[measure] for measure in group_measures)
            return cells

        def display_row(code, label, filters):
            visible_code = code.partition(":")[2] if ":" in code else code
            if code_column:
                if " · " in label and label.partition(" · ")[0] == visible_code:
                    label = label.partition(" · ")[2]
                elif axis == "site_group" and code.startswith("CICN:"):
                    visible_code = code.partition(":")[2]
            return {"label": str(label), "code": visible_code, "cells": row_cells(filters)}

        place_axis = "municipality" if base.get("municipality") else "territory"
        places = [_label(release, place_axis, code) for code in base.get(place_axis, [])]
        place = ", ".join(places) or str(_("Cuba"))
        if len(places) > 4:
            place = _("%(count)s territorios de la consulta") % {"count": len(places)}
        output.append({
            "place": get("table_place", "").strip()[:120] or str(place),
            "column_sexes": column_sexes,
            "label": str(panel_label), "rank": str(rank_label), "headers": _header_paths(columns_out), "columns": columns_out,
            "rows": [display_row(code, label, filters) for _, _, code, label, filters in selected],
            "total": display_row(total_code, _("Total"), total_filters), "hidden": max(0, len(ranked) - 10),
        })
    if not output:
        return None
    effective_years = conditions.get("period", selected_years)
    selected_ages = conditions.get("age_group")
    population_note = " · ".join(filter(None, [
        ", ".join(effective_years),
        _("Edades: %(ages)s") % {"ages": ", ".join(selected_ages)} if selected_ages else _("Todas las edades"),
        _("Universo %(code)s") % {"code": total_code} if total_code else "",
    ]))
    scale = "1 000 000" if cohort == "child" else "100 000"
    for block in output:
        labels = {column[-1] for column in block["columns"]}
        definitions = [str(_(description)) for key, description in (
            ("TC", "TC: tasa cruda."), ("TE", "TE: tasa específica."),
            ("TAM", "TAM: tasa ajustada Segi–Doll."), ("VH (%)", "VH: verificación histológica."),
            ("SCD (%)", "SCD: solo certificado de defunción."),
        ) if key in labels]
        if labels.intersection({"TC", "TE", "TAM"}):
            definitions.append(str(_("Tasas por %(scale)s habitantes.") % {"scale": scale}))
        if any(None in row["cells"] for row in [*block["rows"], block["total"]]):
            definitions.append(str(_("— indica un cálculo no disponible.")))
        block["legend"] = [" ".join(definitions)] if definitions else []
        if block["hidden"]:
            block["legend"].append(str(
                _("Diez categorías principales por %(indicator)s. El total incluye todo el universo seleccionado del cuadro.")
                % {"indicator": block["rank"]}
            ))
    created = timezone.localtime()
    return {
        "created_at": created.isoformat(timespec="seconds"),
        "created_label": created.strftime("%Y-%m-%d %H:%M:%S UTC%z"),
        "population_note": str(population_note),
        "preset": active, "title": str(title), "row_heading": str(dimensions[axis]), "rank": str(measure_names[rank]),
        "code_heading": str(_("CIE-10") if axis in {"site", "site_group"} and cohort == "adult" else _("Código")),
        "code": code_column, "blocks": output, "scale": scale,
        "style": get("table_style") if get("table_style") in {"compact", "striped"} else "annuary",
    }
