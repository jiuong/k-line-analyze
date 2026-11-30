#!/usr/bin/env python3
"""Write (or append) a score-assessment payload to a styled XLSX workbook.

Payload shape (produced by `score-assess`):

    {
      "schemaVersion": 2,
      "generatedAt": "2026-11-29T…Z",
      "append": true,
      "sheets": [
        {"name": "Summary", "title": "…",
         "columns": [{"key": "run_id", "label": "Run ID", "width": 20, "format": "0.0%"}],
         "rows": [["r1", "…"]]}
      ]
    }

Each sheet is laid out as: title banner (row 1), header (row 2), data (row 3+).
With `append` the script loads the existing workbook, verifies that every sheet's
header still matches the payload columns, and appends the new rows below the
last data row.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

TITLE_FILL = PatternFill("solid", fgColor="1F4E78")
HEADER_FILL = PatternFill("solid", fgColor="2F5597")
ERROR_FILL = PatternFill("solid", fgColor="FCE4D6")
ALT_FILL = PatternFill("solid", fgColor="F7F9FC")
WIN_FILL = PatternFill("solid", fgColor="E2EFDA")
LOSS_FILL = PatternFill("solid", fgColor="FCE4D6")
OPEN_FILL = PatternFill("solid", fgColor="FFF2CC")
WHITE_FONT = Font(color="FFFFFF", bold=True)
TITLE_FONT = Font(color="FFFFFF", bold=True, size=14)
THIN = Side(style="thin", color="D9D9D9")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
TOP_WRAP = Alignment(vertical="top", wrap_text=True)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)

TITLE_ROW = 1
HEADER_ROW = 2
FIRST_DATA_ROW = 3

OUTCOME_FILLS = {"win": WIN_FILL, "loss": LOSS_FILL, "open": OPEN_FILL}


def fail(message: str) -> None:
    print(f"score_xlsx: {message}", file=sys.stderr)
    raise SystemExit(2)


def style_header(cell) -> None:
    cell.fill = HEADER_FILL
    cell.font = WHITE_FONT
    cell.alignment = CENTER
    cell.border = BORDER


def paint_row(ws, row: int, columns: int, fill: PatternFill | None) -> None:
    for column in range(1, columns + 1):
        cell = ws.cell(row=row, column=column)
        cell.border = BORDER
        cell.alignment = TOP_WRAP
        if fill is not None:
            cell.fill = fill


def write_title(ws, title: str, column_count: int) -> None:
    ws.sheet_view.showGridLines = False
    last_column = max(1, column_count)
    ws.merge_cells(
        start_row=TITLE_ROW, start_column=1, end_row=TITLE_ROW, end_column=last_column
    )
    cell = ws.cell(row=TITLE_ROW, column=1, value=title)
    cell.fill = TITLE_FILL
    cell.font = TITLE_FONT
    cell.alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[TITLE_ROW].height = 24


def write_header(ws, columns: list[dict[str, Any]]) -> None:
    for index, column in enumerate(columns, start=1):
        style_header(ws.cell(row=HEADER_ROW, column=index, value=column.get("label")))


def set_widths(ws, columns: list[dict[str, Any]]) -> None:
    for index, column in enumerate(columns, start=1):
        width = column.get("width")
        if isinstance(width, (int, float)) and width > 0:
            ws.column_dimensions[get_column_letter(index)].width = width


def last_data_row(ws, columns: list[dict[str, Any]]) -> int:
    last = HEADER_ROW
    for row in range(HEADER_ROW + 1, ws.max_row + 1):
        has_value = any(
            ws.cell(row=row, column=column).value not in (None, "")
            for column in range(1, len(columns) + 1)
        )
        if has_value:
            last = row
    return last


def write_rows(
    ws,
    columns: list[dict[str, Any]],
    rows: list[list[Any]],
    start_row: int,
) -> int:
    keys = [column.get("key") for column in columns]
    formats = [column.get("format") for column in columns]
    for offset, values in enumerate(rows):
        excel_row = start_row + offset
        for index, value in enumerate(values, start=1):
            cell = ws.cell(row=excel_row, column=index, value=value)
            number_format = formats[index - 1]
            if number_format:
                cell.number_format = number_format
        fill = None
        if "outcome" in keys:
            outcome_index = keys.index("outcome")
            if outcome_index < len(values):
                fill = OUTCOME_FILLS.get(values[outcome_index])
        elif "error" in keys:
            error_index = keys.index("error")
            if error_index < len(values) and values[error_index]:
                fill = ERROR_FILL
        if fill is None and excel_row % 2 == 1:
            fill = ALT_FILL
        paint_row(ws, excel_row, len(columns), fill)
    return start_row + len(rows) - 1 if rows else start_row - 1


def finalize_sheet(ws, columns: list[dict[str, Any]]) -> None:
    last = last_data_row(ws, columns)
    ws.freeze_panes = f"A{FIRST_DATA_ROW}"
    if last >= FIRST_DATA_ROW:
        ws.auto_filter.ref = (
            f"A{HEADER_ROW}:{get_column_letter(len(columns))}{last}"
        )
    else:
        ws.auto_filter.ref = None


def create_sheet(workbook: Workbook, sheet: dict[str, Any]) -> Any:
    columns = sheet["columns"]
    ws = workbook.create_sheet(sheet["name"])
    write_title(ws, str(sheet.get("title") or sheet["name"]), len(columns))
    write_header(ws, columns)
    set_widths(ws, columns)
    write_rows(ws, columns, sheet.get("rows") or [], FIRST_DATA_ROW)
    return ws


def check_sheet_header(ws, sheet: dict[str, Any]) -> None:
    columns = sheet["columns"]
    expected = [column.get("label") for column in columns]
    actual = [
        ws.cell(row=HEADER_ROW, column=column).value
        for column in range(1, ws.max_column + 1)
    ]
    while actual and actual[-1] in (None, ""):
        actual.pop()
    if actual != expected:
        fail(
            f"sheet {ws.title!r}: the existing header does not match this report "
            f"layout ({len(actual)} vs {len(expected)} columns). "
            "Use a new file or drop --append."
        )


def append_to_sheet(ws, sheet: dict[str, Any]) -> None:
    check_sheet_header(ws, sheet)
    columns = sheet["columns"]
    start = last_data_row(ws, columns) + 1
    write_rows(ws, columns, sheet.get("rows") or [], start)


def verify(output_path: Path, written: dict[str, tuple[list[dict[str, Any]], int]]) -> None:
    workbook = load_workbook(output_path, data_only=False)
    try:
        for name, (columns, expected_last) in written.items():
            if name not in workbook.sheetnames:
                fail(f"saved workbook is missing sheet {name!r}")
            ws = workbook[name]
            expected_labels = [column.get("label") for column in columns]
            actual = [
                ws.cell(row=HEADER_ROW, column=column).value
                for column in range(1, len(expected_labels) + 1)
            ]
            if actual != expected_labels:
                fail(f"sheet {name!r} lost its header after saving")
            if exp_last := expected_last:
                if ws.max_row < exp_last:
                    fail(f"sheet {name!r} lost rows after saving")
    finally:
        workbook.close()


def main() -> None:
    if len(sys.argv) != 3:
        fail("usage: score_xlsx.py <payload.json> <output.xlsx>")
    payload_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])
    try:
        payload = json.loads(payload_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as err:
        fail(f"cannot read {payload_path}: {err}")
    if not isinstance(payload, dict):
        fail("payload root must be an object")
    sheets = payload.get("sheets")
    if not isinstance(sheets, list) or not sheets:
        fail("payload.sheets must be a non-empty array")
    for sheet in sheets:
        if not isinstance(sheet, dict) or not isinstance(sheet.get("columns"), list):
            fail("every sheet needs a columns array")
        if not isinstance(sheet.get("rows"), list):
            fail("every sheet needs a rows array")

    append = bool(payload.get("append"))
    existing = output_path.exists() and append
    workbook: Workbook | None = None
    if existing:
        try:
            workbook = load_workbook(output_path)
        except Exception as err:  # noqa: BLE001 - surface any openpyxl failure
            fail(f"cannot open {output_path} for --append: {err}")

    if workbook is None:
        workbook = Workbook()
        workbook.remove(workbook.active)
        for sheet in sheets:
            create_sheet(workbook, sheet)
    else:
        for sheet in sheets:
            name = sheet["name"]
            if name in workbook.sheetnames:
                if sheet.get("once"):
                    # Static content (e.g. the judge legend): validate only.
                    check_sheet_header(workbook[name], sheet)
                else:
                    append_to_sheet(workbook[name], sheet)
            else:
                create_sheet(workbook, sheet)

    written: dict[str, tuple[list[dict[str, Any]], int]] = {}
    for sheet in sheets:
        ws = workbook[sheet["name"]]
        finalize_sheet(ws, sheet["columns"])
        written[sheet["name"]] = (sheet["columns"], last_data_row(ws, sheet["columns"]))

    if not existing:
        workbook.properties.title = "Score Assessment"
        workbook.properties.creator = "k-line-analyze score-assess"
        workbook.properties.description = "Score assessment results"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(output_path)
    verify(output_path, written)


if __name__ == "__main__":
    main()
