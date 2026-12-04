"""The analysis's calculations as plain functions (only the standard library), so they are tested
without pandas or Jupyter: python3 -m unittest"""
import csv
from collections import OrderedDict


def read_rows(path):
    """The CSV's rows as dicts, with units and price as numbers."""
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r["units"] = int(r["units"])
        r["price"] = float(r["price"])
        r["revenue"] = round(r["units"] * r["price"], 2)
    return rows


def totals_by(rows, key, value="revenue"):
    """Sum of `value` per `key`, in the order the keys first appear."""
    out = OrderedDict()
    for r in rows:
        out[r[key]] = round(out.get(r[key], 0) + r[value], 2)
    return out


def growth(series):
    """Percent change from each value to the next (the first has none)."""
    values = list(series.values())
    return [None] + [round((b - a) / a * 100, 1) if a else None for a, b in zip(values, values[1:])]
