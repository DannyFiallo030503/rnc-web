"use strict";

// Uses the aggregate primitives of offline-worker.js. The server sends the
// same preset catalog that builds the online tables.
const ANNUARY_AXES = ["sex", "age_group", "period", "territory", "municipality", "site", "site_group", "morphology", "stage"];
const ANNUARY_MEASURES = ["count", "tumors", "persons", "rate", "asr", "share", "population", "vh", "scd"];
const compareCode = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function annuaryRanges(value) {
  if (!value) return [];
  const ranges = [];
  for (const token of value.replaceAll("–", "-").split(",")) {
    const match = token.match(/^\s*(\d{1,4})(?:\s*(-)\s*(\d{1,4})|(\+))?\s*$/);
    if (!match) throw new Error(t("Escriba grupos separados por comas, por ejemplo 20–29, 30–44, 60+."));
    const first = Number(match[1]), last = match[2] ? Number(match[3]) : match[4] ? 9999 : first;
    if (last < first || ranges.some(([start, end]) => first <= end && start <= last)) {
      throw new Error(t("Los grupos deben tener límites válidos y no solaparse."));
    }
    ranges.push([first, last, match[4] ? `${first}+` : first === last ? String(first) : `${first}–${last}`]);
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

function ageInRange(age, first, last) {
  const start = Number.parseInt(age, 10), end = age.endsWith("+") ? 9999 : start + 4;
  const contained = first <= start && end <= last;
  if (start <= last && end >= first && !contained) {
    throw new Error(t("Use límites que incluyan quinquenios completos. Para el último grupo use 85+."));
  }
  return contained;
}

function annuaryAutomatic(release, params) {
  const axis = params.dimension;
  if (axis === "municipality" || values(params.municipality).length) return "municipality";
  if (axis === "territory") return "province";
  if (!["site", "site_group"].includes(axis)) return "custom";
  if (params.cohort === "child") return "child";
  if (params.cohort !== "adult") return "custom";
  const ages = values(params.age);
  if (!ages.length) return "leading";
  for (const key of ["young", "middle", "older", "senior"]) {
    const [lower, upper] = annuaryRanges(release.annuary_presets[key][5])[0];
    const matching = agesFor(release, "adult").filter(age => ageInRange(age, lower, upper));
    if (ages.length === matching.length && matching.every(age => ages.includes(age))) return key;
  }
  return "adult";
}

function annuaryLabel(release, field, value) {
  if (field === "sex") return t({Hombres: "Masculino", Mujeres: "Femenino"}[value] || value);
  const display = (field === "site_group" ? release.site_group_labels : release.option_labels?.[field])?.[value] || value;
  const split = display.indexOf(" · ");
  if (display.startsWith("Etapa · código ")) return t("Etapa") + " · " + t("código") + " " + display.slice(15);
  return split < 0 ? t(display) : display.slice(0, split + 3) + t(display.slice(split + 3));
}

function annuaryOptions(release, base, axis, periods, ages) {
  if (axis === "site_group") {
    const groups = new Map();
    for (const site of base.site || release.options.site) {
      const group = release.site_groups?.[site];
      if (!group) continue;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(site);
    }
    return [...groups].sort(([a], [b]) => compareCode(a, b)).map(([group, members]) => ({
      label: annuaryLabel(release, axis, group), key: group, filters: {site: members},
    }));
  }
  let choices = base[axis] || release.options[axis] || [];
  if (!choices.length && ["morphology", "stage"].includes(axis)) {
    choices = Object.keys(release.option_labels?.[axis] || {}).sort(compareCode);
  }
  const ranges = axis === "period" ? periods : axis === "age_group" ? ages : [];
  if (ranges.length) return ranges.flatMap(([start, end, label]) => {
    const members = choices.filter(value => axis === "period" ? start <= Number(value) && Number(value) <= end : ageInRange(value, start, end));
    return members.length ? [{label, key: label, filters: {[axis]: members}}] : [];
  });
  if (axis === "sex") {
    choices = [...choices].sort((a, b) =>
      Number(!["Hombres", "Mujeres"].includes(a)) - Number(!["Hombres", "Mujeres"].includes(b)) || compareCode(a, b));
  }
  return choices.map(value => ({label: annuaryLabel(release, axis, value), key: value, filters: {[axis]: [value]}}));
}

function intersectConditions(...parts) {
  const result = {};
  for (const part of parts) {
    for (const [key, members] of Object.entries(part)) {
      result[key] = Object.hasOwn(result, key) ? members.filter(value => result[key].includes(value)) : members;
    }
  }
  return result;
}

function annuaryStatistics(release, conditions, baseline, cohort, unit, measures, rates) {
  if (Object.values(conditions).some(members => !members.length)) return {};
  const stats = summary(release, conditions);
  const count = stats[unit], population = stats.population, scale = rateScale(cohort);
  const result = {
    count, tumors: stats.tumors, persons: stats.persons, population: population || null,
    rate: rates && count !== null && population ? round2(count / population * scale) : null,
    share: baseline && count !== null ? round2(count / baseline * 100) : null,
    asr: null,
  };
  for (const field of ["vh", "scd"]) {
    result[field] = stats.tumors && stats[`${field}_known`] === stats.tumors
      ? round2(stats[field] / stats.tumors * 100) : null;
  }
  const expected = agesFor(release, cohort);
  const selected = conditions.age_group || expected;
  if (measures.includes("asr") && rates && selected.length === expected.length && expected.every(age => selected.includes(age))) {
    let weighted = 0, weightSum = 0;
    for (const age of expected) {
      const ageStats = summary(release, {...conditions, age_group: [age]});
      if (ageStats[unit] === null || ageStats.population <= 0) return result;
      const weight = Number(release.standard_weights[age]);
      weighted += weight * ageStats[unit] / ageStats.population;
      weightSum += weight;
    }
    result.asr = round2(scale * weighted / weightSum);
  }
  return result;
}

function annuaryHeaders(columns) {
  return columns[0].map((_, depth) => {
    const row = [];
    let previous;
    for (const column of columns) {
      const prefix = JSON.stringify(column.slice(0, depth + 1));
      if (prefix === previous) row.at(-1).span++;
      else row.push({label: column[depth], span: 1});
      previous = prefix;
    }
    return row;
  });
}

function annuaryTables(release, original) {
  const catalog = release.annuary_presets;
  if (!catalog) return null;
  const params = original.chart === "table" ? original : {
    ...Object.fromEntries(Object.entries(original).filter(([key]) => !key.startsWith("table_"))),
    table_preset: "custom",
    table_column: ["grouped", "stacked", "percent"].includes(original.chart) ? "sex" : "none",
  };
  const requested = params.table_preset || "auto";
  const validPreset = Object.hasOwn(catalog, requested);
  const preset = validPreset ? requested : annuaryAutomatic(release, params);
  const [name, presetRows, presetColumns, presetPanels, presetMeasures, presetScope] = catalog[preset];
  const axis = params.table_rows || presetRows || params.dimension;
  if (!ANNUARY_AXES.includes(axis)) throw new Error(t("Seleccione una dimensión de filas disponible."));
  let panels = (params.table_panels || "auto") === "auto" ? presetPanels : params.table_panels;
  if (!ANNUARY_AXES.includes(panels) || panels === axis) panels = "";
  const axes = [...new Set([params.table_column || "auto", params.table_column2 || "auto"]
    .map((value, index) => value === "auto" ? presetColumns[index] : value)
    .filter(value => ANNUARY_AXES.includes(value) && value !== axis && value !== panels))];
  const periods = annuaryRanges(params.table_year_groups);
  const ageColumns = preset === "adult" && [axis, panels, ...axes].includes("age_group") ? "20-24,25-29,30-34,35-39,40-44,45-49,50-54,55-59,60+" : "";
  const ages = annuaryRanges(params.table_age_groups || ageColumns);
  const selectedYears = values(params.year).length ? values(params.year) : release.options.period;
  if ((periods.length || selectedYears.length > 1) && ![axis, panels, ...axes].includes("period")) axes.unshift("period");
  const measures = [...new Set((values(params.table_measures).length ? values(params.table_measures) : presetMeasures)
    .filter(measure => ANNUARY_MEASURES.includes(measure)))];
  if (!measures.length) measures.push("count");
  const ranking = params.table_rank || (params.chart !== "table" ? params.metric : "count");
  const rank = ANNUARY_MEASURES.includes(ranking) ? ranking : "count";
  let cohort = params.cohort;
  if (presetScope && validPreset) cohort = preset === "child" ? "child" : "adult";
  const scope = annuaryRanges(params.table_age_range || presetScope);
  if (scope.length > 1) throw new Error(t("Indique un solo intervalo para la población de la tabla."));
  const conditions = conditionsFor(expandTotals(release, params));
  const allowed = agesFor(release, cohort).filter(age => !scope.length || ageInRange(age, ...scope[0]));
  if (cohort !== "all" || scope.length || conditions.age_group) {
    conditions.age_group = allowed.filter(age => !conditions.age_group || conditions.age_group.includes(age));
  }
  if (periods.length) conditions.period = selectedYears.filter(year => periods.some(([start, end]) => start <= Number(year) && Number(year) <= end));
  if (ages.length) conditions.age_group = (conditions.age_group || allowed).filter(age => ages.some(range => ageInRange(age, ...range)));
  const adultPresets = ["leading", "adult", "young", "middle", "older", "senior", "apparatus"];
  let totalCode = "";
  let totalFilters = {};
  if (!values(params.site).length) {
    if (adultPresets.includes(preset)) {
      conditions.site = expandTotals(release, {site: ["ANUARIO:C00-96"]}).site;
      totalCode = "C00–96";
    } else if (preset === "detail") {
      totalFilters = {site: expandTotals(release, {site: ["DOCX:C00-97"]}).site};
      totalCode = "C00–97";
    }
  }
  if (cohort !== "all" && conditions.site) conditions.site = conditions.site.filter(site => release.site_systems?.[site] === (cohort === "adult" ? "C10" : "CICN"));
  if ([axis, panels, ...axes].includes("stage")) conditions.stage = Object.keys(release.option_labels?.stage || {});
  if (Object.values(conditions).some(members => !members.length)) return null;
  const options = (field, base) => annuaryOptions(release, base, field, periods, ages);
  const code = params.table_code !== "no" && !["age_group", "sex", "period"].includes(axis);
  const unit = params.unit;
  const measureNames = {
    count: t(unit === "persons" ? "Personas distintas" : "N.º de tumores"),
    tumors: t("N.º de tumores"), persons: t("Personas distintas"),
    rate: [axis, panels, ...axes].includes("age_group") ? "TE" : "TC",
    asr: "TAM", share: t("Frecuencia (%)"), population: t("Población"), vh: "VH (%)", scd: "SCD (%)",
  };
  const dimension = t(release.display_labels.dimensions[axis]);
  const title = params.table_title?.trim().slice(0, 120) || (preset === "custom" ? fmt("Incidencia por %(dimension)s", {dimension}) : t(name));
  const rates = ![axis, panels, ...axes].includes("stage") && !(cohort === "all" && (conditions.site || [axis, panels, ...axes].some(field => field.startsWith("site"))));
  const fields = [axis, panels, ...axes];
  if ((fields.includes("site") && fields.includes("site_group")) ||
      (fields.includes("morphology") && fields.includes("stage"))) {
    throw new Error(t("Estas dimensiones no pueden cruzarse en el agregado publicado."));
  }
  const blocks = [];
  const panelGroups = panels ? options(panels, conditions) : [{label: "", filters: {}}];
  if (panelGroups.length > 24) throw new Error(t("Reduzca los grupos o seleccione filtros para mostrar hasta 24 cuadros."));
  for (const panel of panelGroups) {
    const base = intersectConditions(conditions, panel.filters);
    const baseline = summary(release, intersectConditions(base, totalFilters))[unit];
    const ranked = options(axis, base).flatMap(row => {
      const filters = intersectConditions(base, row.filters);
      const tumors = summary(release, filters).tumors;
      if (!tumors || Object.values(filters).some(items => !items.length)) return [];
      const value = annuaryStatistics(release, filters, baseline, cohort, unit, [rank], rates)[rank];
      return [{...row, value, tumors}];
    }).sort((a, b) => Number(a.value == null) - Number(b.value == null) || (b.value || 0) - (a.value || 0) || compareCode(a.key, b.key));
    if (!ranked.length) continue;
    let rankLabel = measureNames[rank];
    if (rank !== "count" && ranked.every(row => row.value == null)) {
      ranked.sort((a, b) => b.tumors - a.tumors || compareCode(a.key, b.key));
      rankLabel = t("N.º de tumores");
    }
    const selected = ranked.slice(0, 10);
    if ((params.table_order || (preset === "detail" ? "code" : "rank")) === "code") selected.sort((a, b) => compareCode(a.key, b.key));
    let groups = [{path: [], filters: {}}];
    for (const field of axes) {
      const categories = options(field, base);
      if (groups.length * categories.length * measures.length > 180) {
        throw new Error(t("Seleccione menos columnas o indicadores para mostrar la tabla."));
      }
      groups = groups.flatMap(group => categories.map(item => ({
        path: [...group.path, item.label], filters: intersectConditions(group.filters, item.filters),
      })));
    }
    if (!groups.length) continue;
    const totalColumn = params.table_total_column || "auto";
    const showCombined = totalColumn === "yes" || (totalColumn === "auto" && !["province", "detail"].includes(preset));
    if (axes.length && showCombined) groups.push({
      path: [t(axes.length === 1 && axes[0] === "sex" && !values(params.sex).length ? "Ambos sexos" : "Total")], filters: {},
    });
    const columns = [], columnSexes = [];
    const cells = groups.flatMap(group => {
      const columnBase = intersectConditions(base, group.filters);
      const denominator = summary(release, intersectConditions(columnBase, totalFilters))[unit];
      const available = measures.filter(measure => measure !== "asr" || !group.filters.age_group || measures.length === 1);
      for (const measure of available) {
        columnSexes.push(columnBase.sex?.length === 1 ? columnBase.sex[0] : "");
        columns.push([...group.path, ...Array(axes.length - group.path.length).fill(""), measureNames[measure]]);
      }
      return available.length ? [{columnBase, denominator, available}] : [];
    });
    if (!columns.length) continue;
    function displayRow(row) {
      const visibleCode = row.key.includes(":") ? row.key.slice(row.key.indexOf(":") + 1) : row.key;
      const label = code && row.label.startsWith(visibleCode + " · ") ? row.label.slice(visibleCode.length + 3) : row.label;
      return {label, code: visibleCode, cells: cells.flatMap(group => {
        const stats = annuaryStatistics(release, intersectConditions(group.columnBase, row.filters), group.denominator, cohort, unit, group.available, rates);
        return group.available.map(measure => stats[measure] ?? null);
      })};
    }
    const placeAxis = base.municipality?.length ? "municipality" : "territory";
    const places = (base[placeAxis] || []).map(value => annuaryLabel(release, placeAxis, value));
    blocks.push({
      place: params.table_place?.trim().slice(0, 120) || (places.length > 4
        ? fmt("%(count)s territorios de la consulta", {count: places.length}) : places.join(", ") || t("Cuba")),
      column_sexes: columnSexes,
      label: panel.label, rank: rankLabel, headers: annuaryHeaders(columns), columns, rows: selected.map(displayRow),
      total: displayRow({label: t("Total"), key: totalCode, filters: totalFilters}), hidden: ranked.length - selected.length,
    });
  }
  const populationNote = [
    (conditions.period || selectedYears).join(", "),
    conditions.age_group ? fmt("Edades: %(ages)s", {ages: conditions.age_group.join(", ")}) : t("Todas las edades"),
    totalCode ? fmt("Universo %(code)s", {code: totalCode}) : "",
  ].filter(Boolean).join(" · ");
  return blocks.length ? {
    population_note: populationNote,
    preset, title, row_heading: dimension, rank: measureNames[rank], code,
    code_heading: t(["site", "site_group"].includes(axis) && cohort === "adult" ? "CIE-10" : "Código"),
    blocks, scale: cohort === "child" ? "1 000 000" : "100 000",
    style: ["compact", "striped"].includes(params.table_style) ? params.table_style : "annuary",
  } : null;
}
