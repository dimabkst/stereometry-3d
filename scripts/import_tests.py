"""Додає результати тестувань із CSV Google Forms до таблиці Excel.

Встановлення: py -m pip install openpyxl
Запуск: py import_tests.py "Дані.xlsx" "Тест №1 - 11-А.csv" "Тест №2 - 11-А.csv"
Книгу Excel потрібно закрити перед запуском.
"""

import argparse
import csv
import os
import re
import sys
from pathlib import Path
from shutil import copymode
from zipfile import BadZipFile

try:
    from openpyxl import load_workbook
    from openpyxl.utils.cell import get_column_letter, range_boundaries
    from openpyxl.utils.exceptions import IllegalCharacterError, InvalidFileException
except ModuleNotFoundError as error:
    if error.name != "openpyxl":
        raise
    sys.exit("Встановіть openpyxl командою: py -m pip install openpyxl")

SCHOOL_IDS = {"перша школа": "S2", "": "S1"}
CLASS_IDS = {
    "S1": {"11-А": "E1", "11-Б": "E2", "11-В": "E3"},
    "S2": {"11-А": "K1", "11-Б": "K2", "11-В": "K3"},
}
WAVES = {"1": "pre", "2": "post"}
NAME_HEADER = "Прізвище Ім'я"
TOTAL_HEADER = "Усього балів"
QUESTION_COUNT = 30
QUESTION_HEADERS = {
    f"q{number:02}": f"Завдання {number} [Бали]"
    for number in range(1, QUESTION_COUNT + 1)
}
# Стовпець student_name необов’язковий: якщо його прибрали, імена з CSV не записуються.
TEST_HEADERS = {
    "record_id", "student_id", "class_id",
    "wave", "forms_score", *QUESTION_HEADERS,
}


def parse_filename(path):
    name = " ".join(path.stem.split())
    school_marker = "перша школа" if "перша школа" in name.casefold() else ""
    school_id = SCHOOL_IDS[school_marker]

    class_letters = re.findall(
        r"(?<!\w)11\s*[-‐‑–—−]\s*([А-ЯІЇЄҐ])(?!\w)", name.upper()
    )
    if len(class_letters) != 1:
        raise ValueError(f"У назві «{path.name}» має бути один клас: 11-А, 11-Б або 11-В.")
    class_label = f"11-{class_letters[0]}"
    class_id = CLASS_IDS[school_id].get(class_label)
    if class_id is None:
        raise ValueError(f"У назві «{path.name}» невідомий клас {class_label} для {school_id}.")

    wave_numbers = re.findall(r"№\s*([0-9]+)(?!\w)", name)
    if len(wave_numbers) != 1 or wave_numbers[0] not in WAVES:
        raise ValueError(f"У назві «{path.name}» має бути один номер тесту: №1 або №2.")
    return school_id, class_id, WAVES[wave_numbers[0]]


def parse_score(value, maximum, header, location):
    # Google Forms подає бали в текстовому форматі «23.00 / 30».
    match = re.fullmatch(r"\s*([0-9]+)(?:[.,]0+)?\s*/\s*([0-9]+)\s*", value)
    if match is None or int(match[2]) != maximum or int(match[1]) > maximum:
        raise ValueError(f"{location}: у «{header}» очікується цілий бал від 0 до {maximum}.")
    return int(match[1])


def read_csv(path, class_id, wave):
    if path.suffix.lower() != ".csv":
        raise ValueError(f"Очікується файл CSV: {path.name}.")

    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        try:
            headers = [header.strip() for header in next(reader, [])]
            required = [NAME_HEADER, TOTAL_HEADER, *QUESTION_HEADERS.values()]
            for header in required:
                if headers.count(header) != 1:
                    raise ValueError(f"«{path.name}»: має бути один стовпець «{header}».")
            columns = {header: headers.index(header) for header in required}
            records = []
            for values in reader:
                if not values:
                    continue
                location = f"«{path.name}», рядок {reader.line_num}"
                if len(values) != len(headers):
                    raise ValueError(f"{location}: кількість полів відрізняється від заголовка.")
                name = values[columns[NAME_HEADER]]
                if not name.strip() or len(name) > 32767:
                    raise ValueError(f"{location}: порожнє або задовге ім’я учня.")
                total = parse_score(values[columns[TOTAL_HEADER]], QUESTION_COUNT, TOTAL_HEADER, location)
                scores = {
                    question: parse_score(values[columns[header]], 1, header, location)
                    for question, header in QUESTION_HEADERS.items()
                }
                if sum(scores.values()) != total:
                    raise ValueError(f"{location}: сумарний бал відрізняється від суми балів за завдання.")
                records.append({
                    "student_name": name, "class_id": class_id,
                    "wave": wave, "forms_score": total, **scores,
                })
        except (csv.Error, UnicodeError) as error:
            raise ValueError(f"«{path.name}»: не вдалося прочитати CSV у кодуванні UTF-8.") from error
    if not records:
        raise ValueError(f"«{path.name}»: немає рядків із результатами.")
    return records


def read_class_pairs(sheet):
    headers = {cell.value: cell.column for cell in sheet[1]}
    if not {"class_id", "school_id"} <= headers.keys():
        raise ValueError("На аркуші classes потрібні стовпці class_id та school_id.")
    return {
        (row[headers["school_id"] - 1], row[headers["class_id"] - 1])
        for row in sheet.iter_rows(min_row=2, values_only=True)
    }


def extend_validations(sheet, template_row, first_row, last_row, columns):
    # Чинні правила зберігаються. Пропуски заповнюємо правилами першого рядка даних.
    ranges = [
        (validation, cell_range)
        for validation in sheet.data_validations.dataValidation
        for cell_range in validation.sqref.ranges
    ]
    for column in columns:
        column_ranges = [
            (validation, cell_range) for validation, cell_range in ranges
            if cell_range.min_col <= column <= cell_range.max_col
        ]
        template_rule = next((
            validation for validation, cell_range in column_ranges
            if cell_range.min_row <= template_row <= cell_range.max_row
        ), None)
        if template_rule is None:
            continue

        start = first_row
        letter = get_column_letter(column)
        covered = sorted(
            (max(first_row, cell_range.min_row), min(last_row, cell_range.max_row))
            for _, cell_range in column_ranges
            if cell_range.max_row >= first_row and cell_range.min_row <= last_row
        )
        for covered_start, covered_end in [*covered, (last_row + 1, last_row)]:
            if start < covered_start:
                template_rule.add(f"{letter}{start}:{letter}{covered_start - 1}")
            start = max(start, covered_end + 1)


def append_records(sheet, records):
    tables = [
        table for table in sheet.tables.values()
        if "record_id" in table.column_names
    ]
    if len(tables) != 1:
        raise ValueError("На аркуші tests має бути одна таблиця Excel зі стовпцем record_id.")
    table = tables[0]
    if table.headerRowCount != 1 or table.totalsRowCount or table.totalsRowShown:
        raise ValueError("Таблиця tests має містити один рядок заголовків і рядки даних.")
    left, header_row, right, table_end = range_boundaries(table.ref)
    columns = {
        sheet.cell(header_row, column).value: column for column in range(left, right + 1)
    }
    missing = sorted(TEST_HEADERS - columns.keys())
    if missing:
        raise ValueError(f"У таблиці tests бракує стовпців: {', '.join(missing)}.")

    template_row = header_row + 1
    id_column = columns["record_id"] - left
    seen_ids = set()
    last_row = header_row
    last_id = 0
    for row_number in range(template_row, table_end + 1):
        values = [
            sheet.cell(row_number, column).value for column in range(left, right + 1)
        ]
        if all(value in (None, "") for value in values):
            continue
        record_id = values[id_column]
        match = re.fullmatch(r"R([1-9][0-9]*)", str(record_id))
        if match is None or record_id in seen_ids:
            raise ValueError(f"tests, рядок {row_number}: record_id відсутній, некоректний або повторюється.")
        seen_ids.add(record_id)
        last_row = row_number
        last_id = int(match[1])

    first_row = last_row + 1
    final_row = last_row + len(records)
    if final_row > 1_048_576:
        raise ValueError("Усі записи не вміщуються в аркуш Excel.")
    for row in sheet.iter_rows(min_row=first_row, max_row=final_row, min_col=left, max_col=right):
        if any(cell.value not in (None, "") for cell in row):
            raise ValueError(f"tests, рядок {row[0].row}: місце для імпорту вже зайняте.")

    for offset, record in enumerate(records, start=1):
        record_id = f"R{last_id + offset}"
        if record_id in seen_ids:
            raise ValueError(f"Новий ідентифікатор {record_id} уже існує в таблиці tests.")
        row_number = last_row + offset
        for column in columns.values():
            target = sheet.cell(row_number, column)
            if not target.has_style:
                target._style = sheet.cell(template_row, column)._style
        sheet.cell(row_number, columns["record_id"], record_id)
        for header, value in record.items():
            if header not in columns:
                continue
            cell = sheet.cell(row_number, columns[header])
            try:
                cell.value = value
            except IllegalCharacterError:
                raise ValueError(f"tests, рядок {row_number}: ім’я містить недопустимий для Excel символ.") from None
            if header == "student_name":
                cell.data_type = "s"

    end_row = max(table_end, final_row)
    table.ref = f"{get_column_letter(left)}{header_row}:{get_column_letter(right)}{end_row}"
    if table.autoFilter is not None:
        table.autoFilter.ref = table.ref
    extend_validations(sheet, template_row, first_row, final_row, columns.values())


def import_results(workbook_path, csv_paths):
    workbook_path = workbook_path.resolve(strict=True)
    if workbook_path.suffix.lower() != ".xlsx":
        raise ValueError("Очікується книга Excel із розширенням .xlsx.")

    # Тимчасовий файл поруч із книгою також блокує одночасний запуск імпорту.
    temporary_path = workbook_path.with_name(f".{workbook_path.name}.importing")
    try:
        destination = open(
            temporary_path, "xb", opener=lambda path, flags: os.open(path, flags, 0o600)
        )
    except FileExistsError:
        raise ValueError(
            f"Вже виконується імпорт або залишився тимчасовий файл «{temporary_path.name}»."
        ) from None

    try:
        with destination:
            before = workbook_path.stat()
            workbook = load_workbook(workbook_path)
            try:
                if not {"classes", "tests"} <= set(workbook.sheetnames):
                    raise ValueError("У книзі має бути два аркуші: classes і tests.")
                class_pairs = read_class_pairs(workbook["classes"])
                school_ids = {school_id for school_id, _ in class_pairs}
                records = []
                for path in csv_paths:
                    school_id, class_id, wave = parse_filename(path)
                    if school_id not in school_ids:
                        raise ValueError(f"«{path.name}»: школи {school_id} немає на аркуші classes.")
                    if (school_id, class_id) not in class_pairs:
                        raise ValueError(f"«{path.name}»: класу {class_id} школи {school_id} немає на аркуші classes.")
                    records.extend(read_csv(path, class_id, wave))
                append_records(workbook["tests"], records)
                workbook.save(destination)
            finally:
                workbook.close()
        after = workbook_path.stat()
        if (before.st_size, before.st_mtime_ns, before.st_ino) != (
            after.st_size, after.st_mtime_ns, after.st_ino
        ):
            raise ValueError("Книгу змінено під час імпорту. Запустіть скрипт ще раз.")
        copymode(workbook_path, temporary_path)
        temporary_path.replace(workbook_path)
    except BaseException:
        temporary_path.unlink(missing_ok=True)
        raise
    return len(records)


def main():
    parser = argparse.ArgumentParser(description="Додає результати CSV до таблиці Excel на аркуші tests.")
    parser.add_argument("xlsx", type=Path, help="шлях до наявної книги Excel")
    parser.add_argument("csv", nargs="+", type=Path, help="шляхи до CSV у бажаному порядку")
    args = parser.parse_args()
    try:
        count = import_results(args.xlsx, args.csv)
    except PermissionError as error:
        parser.exit(1, f"Помилка доступу. Закрийте книгу Excel і перевірте дозволи. {error}\n")
    except (ValueError, OSError, BadZipFile, InvalidFileException) as error:
        parser.exit(1, f"Помилка: {error}\n")
    print(f"Додано рядків: {count}. Книга: {args.xlsx}")


if __name__ == "__main__":
    main()
