"""Category priority, partitions, and timestamps shared by chart views and exports."""

from django.utils import timezone
from django.utils.translation import gettext as _

DISPLAY_SIZE = 10
MAX_EXPORT_SIZE = 20
ORDERED_AXES = {"age_group", "period"}


def rank_rows(rows):
    rows.sort(key=lambda row: (-row["value"] if row["value"] is not None else float("inf"), row["label"]))


def indices_for_chart(payload, start, stop):
    indices = list(range(start, min(stop, len(payload["labels"]))))
    if payload.get("dimension") in ORDERED_AXES:
        indices.sort(key=lambda index: int(payload["category_keys"][index].split("-", 1)[0].rstrip("+")))
    elif payload.get("category_order") == "code" and payload.get("dimension") in {"site", "site_group"}:
        indices.sort(key=lambda index: payload["category_keys"][index])
    return indices


def slice_chart(payload, rows, start, stop):
    indices = indices_for_chart(payload, start, stop)
    datasets = []
    for dataset in payload["datasets"]:
        points = [dataset["data"][index] for index in indices]
        if payload["type"] in {"strip", "swarm"}:
            points = [{**point, "y": position + point["y"] - source_index}
                      for position, (source_index, point) in enumerate(zip(indices, points))]
        datasets.append({**dataset, "data": points})
    return {**payload, "labels": [payload["labels"][index] for index in indices],
            "datasets": datasets}, [rows[index] for index in indices]


def export_slices(total, scope="visible", size=DISPLAY_SIZE):
    if scope == "visible":
        return [(0, min(DISPLAY_SIZE, total))]
    start = min(DISPLAY_SIZE, total) if scope == "remaining" else 0
    size = min(MAX_EXPORT_SIZE, max(1, size))
    return [(i, min(i + size, total)) for i in range(start, total, size)]


def chart_stamp(display_zone=None):
    created = timezone.localtime(timezone=display_zone)
    zone = str(created.tzinfo)
    offset = created.strftime("%z")
    zone_label = zone if zone == "UTC" else f"{zone} (UTC{offset[:3]}:{offset[3:]})"
    return {"created_at": created.isoformat(timespec="seconds"),
            "created_label": f"{created:%Y-%m-%d %H:%M:%S} · {zone_label}"}


def chart_range(start, stop, total):
    return str(_("Categorías %(first)s–%(last)s de %(total)s") % {
        "first": start + 1, "last": stop, "total": total,
    })
