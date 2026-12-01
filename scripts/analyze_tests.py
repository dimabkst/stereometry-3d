"""Обчислює показники підрозділу 3.4 за книгою Excel і записує їх на аркуш results.

Встановлення: py -m pip install openpyxl
Запуск: py analyze_tests.py "Дані_тестування.xlsx"
Книгу Excel потрібно закрити перед запуском. Аркуш results під час кожного запуску
створюється заново, тому власні зміни на ньому не зберігаються.

Придатним вважається запис tests зі student_id, який є на аркуші students і належить
до того самого класу. Записи без student_id не враховуються; повторний придатний запис
того самого учня в одному тестуванні зупиняє обчислення.
"""

import argparse
import math
import os
import re
import statistics
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from shutil import copymode
from zipfile import BadZipFile

try:
    from openpyxl import load_workbook
    from openpyxl.styles import Alignment, Font
    from openpyxl.utils.cell import get_column_letter
    from openpyxl.utils.exceptions import InvalidFileException
    from openpyxl.worksheet.table import Table, TableStyleInfo
except ModuleNotFoundError as error:
    if error.name != "openpyxl":
        raise
    sys.exit("Встановіть openpyxl командою: py -m pip install openpyxl")

RESULTS_SHEET = "results"
ITEMS = [f"q{number:02}" for number in range(1, 31)]
WAVES = ("pre", "post")
GROUPS = {"з моделями": "E", "без моделей": "K"}
ALPHA = 0.05

COUNT = "0"
SCORE = "0.00"
PRECISE = "0.000"
P_VALUE = "0.0000"


@dataclass(frozen=True)
class ClassInfo:
    class_id: str
    school_id: str
    teacher_id: str
    condition: str
    group: str
    roster_n: int


@dataclass(frozen=True)
class Record:
    record_id: str
    student_id: str | None
    class_id: str
    wave: str
    items: tuple


@dataclass(frozen=True)
class StudentResult:
    student_id: str
    class_id: str
    pre: Record | None
    post: Record | None

    @property
    def x(self):
        return None if self.pre is None else sum(self.pre.items)

    @property
    def y(self):
        return None if self.post is None else sum(self.post.items)

    @property
    def gain(self):
        return None if self.pre is None or self.post is None else self.y - self.x


@dataclass
class Block:
    title: str
    table_name: str
    headers: list
    formats: list
    rows: list
    note: str | None = None


# ---------- Розподіл Стьюдента без сторонніх бібліотек ----------

def _beta_fraction(a, b, x):
    # Неперервний дріб для неповної бета-функції (метод Ленца, Numerical Recipes, betacf).
    tiny = 1e-300
    c = 1.0
    d = 1.0 - (a + b) * x / (a + 1.0)
    d = 1.0 / (d if abs(d) > tiny else tiny)
    result = d
    for m in range(1, 10_000):
        for numerator in (
            m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)),
            -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1)),
        ):
            d = 1.0 + numerator * d
            d = 1.0 / (d if abs(d) > tiny else tiny)
            c = 1.0 + numerator / c
            c = c if abs(c) > tiny else tiny
            delta = c * d
            result *= delta
        if abs(delta - 1.0) < 1e-15:
            return result
    raise ArithmeticError("Неповна бета-функція: неперервний дріб не збігся.")


def regularized_beta(a, b, x, y):
    """Регуляризована неповна бета-функція I_x(a, b); y = 1 − x, обчислене без віднімання."""
    if x <= 0.0:
        return 0.0
    if y <= 0.0:
        return 1.0
    log_front = (
        math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log(y)
    )
    # Дріб швидко збігається лише при x < (a + 1) / (a + b + 2); інакше I_x(a, b) = 1 − I_{1−x}(b, a).
    if x < (a + 1.0) / (a + b + 2.0):
        return math.exp(log_front) * _beta_fraction(a, b, x) / a
    return 1.0 - math.exp(log_front) * _beta_fraction(b, a, y) / b


def t_two_sided_p(t, df):
    # 2[1 − F_ν(|t|)] = I_{ν/(ν+t²)}(ν/2, 1/2); так малі p не губляться через віднімання від 1.
    square = t * t
    return regularized_beta(df / 2.0, 0.5, df / (df + square), square / (df + square))


def t_critical(alpha, df):
    """Квантиль t_{1−α/2; ν}: бісекція, бо двобічне p монотонно спадає за |t|."""
    low, high = 0.0, 1.0
    while t_two_sided_p(high, df) > alpha:
        high *= 2.0
    for _ in range(200):
        middle = (low + high) / 2.0
        if middle in (low, high):
            break
        if t_two_sided_p(middle, df) > alpha:
            low = middle
        else:
            high = middle
    return (low + high) / 2.0


# ---------- Читання й перевірка книги ----------

def is_blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


def read_id(value, location, header, required=True):
    if is_blank(value):
        if required:
            raise ValueError(f"{location}: порожнє значення {header}.")
        return None
    if not isinstance(value, str):
        raise ValueError(f"{location}: {header} має бути текстом.")
    return value.strip()


def read_whole(value, location, header, maximum=None):
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or (isinstance(value, float) and not value.is_integer())
        or value < 0
        or (maximum is not None and value > maximum)
    ):
        limit = f" від 0 до {maximum}" if maximum is not None else " невід’ємне"
        raise ValueError(f"{location}: у {header} очікується ціле число{limit}.")
    return int(value)


def read_rows(workbook, sheet_name, headers):
    if sheet_name not in workbook.sheetnames:
        raise ValueError(f"У книзі немає аркуша {sheet_name}.")
    sheet = workbook[sheet_name]
    present = [cell.value for cell in sheet[1]]
    missing = [header for header in headers if present.count(header) != 1]
    if missing:
        raise ValueError(f"На аркуші {sheet_name} має бути по одному стовпцю: {', '.join(missing)}.")
    columns = {header: present.index(header) for header in headers}
    rows = []
    for row_number, values in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
        row = {header: values[index] for header, index in columns.items()}
        if not all(is_blank(value) for value in row.values()):
            rows.append((f"{sheet_name}, рядок {row_number}", row))
    return rows


def read_classes(workbook):
    classes = {}
    headers = ["class_id", "school_id", "teacher_id", "condition", "roster_n"]
    for location, row in read_rows(workbook, "classes", headers):
        class_id = read_id(row["class_id"], location, "class_id")
        condition = read_id(row["condition"], location, "condition")
        if condition not in GROUPS:
            expected = " або ".join(f"«{name}»" for name in GROUPS)
            raise ValueError(f"{location}: condition має бути {expected}.")
        if class_id in classes:
            raise ValueError(f"{location}: клас {class_id} повторюється.")
        classes[class_id] = ClassInfo(
            class_id=class_id,
            school_id=read_id(row["school_id"], location, "school_id"),
            teacher_id=read_id(row["teacher_id"], location, "teacher_id"),
            condition=condition,
            group=GROUPS[condition],
            roster_n=read_whole(row["roster_n"], location, "roster_n"),
        )
    if not classes:
        raise ValueError("Аркуш classes порожній.")

    school_groups = {}
    teacher_schools = {}
    for info in classes.values():
        if school_groups.setdefault(info.school_id, info.group) != info.group:
            raise ValueError(f"Школа {info.school_id} має класи з різними умовами навчання.")
        if teacher_schools.setdefault(info.teacher_id, info.school_id) != info.school_id:
            raise ValueError(f"Учитель {info.teacher_id} указаний у різних школах.")
    if sorted(school_groups.values()) != sorted(GROUPS.values()):
        raise ValueError("Потрібні дві школи: одна з умовою «з моделями», інша — «без моделей».")
    schools = {group: school for school, group in school_groups.items()}
    return classes, schools


def read_students(workbook, classes):
    students = {}
    for location, row in read_rows(workbook, "students", ["student_id", "class_id"]):
        student_id = read_id(row["student_id"], location, "student_id")
        class_id = read_id(row["class_id"], location, "class_id")
        if class_id not in classes:
            raise ValueError(f"{location}: класу {class_id} немає на аркуші classes.")
        if student_id in students:
            raise ValueError(f"{location}: student_id {student_id} повторюється.")
        students[student_id] = class_id
    return students


def read_records(workbook, classes, students):
    headers = ["record_id", "student_id", "class_id", "wave", "forms_score", *ITEMS]
    records = []
    seen = set()
    for location, row in read_rows(workbook, "tests", headers):
        record_id = read_id(row["record_id"], location, "record_id")
        if record_id in seen:
            raise ValueError(f"{location}: record_id {record_id} повторюється.")
        seen.add(record_id)
        class_id = read_id(row["class_id"], location, "class_id")
        if class_id not in classes:
            raise ValueError(f"{location}: класу {class_id} немає на аркуші classes.")
        wave = read_id(row["wave"], location, "wave")
        if wave not in WAVES:
            raise ValueError(f"{location}: wave має бути pre або post.")
        items = tuple(read_whole(row[item], location, item, maximum=1) for item in ITEMS)
        if read_whole(row["forms_score"], location, "forms_score", len(ITEMS)) != sum(items):
            raise ValueError(f"{location}: forms_score відрізняється від суми балів за завдання.")
        student_id = read_id(row["student_id"], location, "student_id", required=False)
        if student_id is not None:
            if student_id not in students:
                raise ValueError(f"{location}: учня {student_id} немає на аркуші students.")
            if students[student_id] != class_id:
                raise ValueError(
                    f"{location}: учень {student_id} за списком навчається в класі "
                    f"{students[student_id]}, а запис належить до класу {class_id}."
                )
        records.append(Record(record_id, student_id, class_id, wave, items))
    return records


def collect_students(records, students):
    usable = {}
    for record in records:
        if record.student_id is not None:
            usable.setdefault((record.student_id, record.wave), []).append(record)
    duplicates = [
        f"{student_id} ({wave}): {', '.join(record.record_id for record in found)}"
        for (student_id, wave), found in usable.items() if len(found) > 1
    ]
    if duplicates:
        raise ValueError(
            "Учень має кілька придатних записів одного тестування. Залиште student_id лише "
            "в одному з них: " + "; ".join(duplicates)
        )
    results = []
    for student_id in sorted({student_id for student_id, _ in usable}, key=natural_key):
        pre = usable.get((student_id, "pre"), [None])[0]
        post = usable.get((student_id, "post"), [None])[0]
        results.append(StudentResult(student_id, students[student_id], pre, post))
    return results


def natural_key(value):
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", value)]


# ---------- Обчислення ----------

def describe(values):
    values = list(values)
    mean = statistics.fmean(values) if values else None
    sd = statistics.stdev(values) if len(values) >= 2 else None
    return len(values), mean, sd


def subtract(left, right):
    return None if left is None or right is None else left - right


def analyze(classes, schools, students, records):
    results = collect_students(records, students)
    by_class = {class_id: [] for class_id in classes}
    for result in results:
        by_class[result.class_id].append(result)

    def pairs_of(class_ids):
        return [r for class_id in class_ids for r in by_class[class_id] if r.gain is not None]

    def pre_only_of(class_ids):
        return [
            r for class_id in class_ids for r in by_class[class_id]
            if r.pre is not None and r.post is None
        ]

    school_classes = {
        group: [c.class_id for c in classes.values() if c.school_id == school]
        for group, school in schools.items()
    }
    groups = sorted(schools)

    participation = []
    for info in classes.values():
        participation.append({"info": info, **count_participation(records, by_class, [info.class_id])})
    participation_totals = [
        (group, count_participation(records, by_class, school_classes[group])) for group in groups
    ]
    participation_all = count_participation(records, by_class, list(classes))

    pre_groups = [(info.class_id, [info.class_id]) for info in classes.values()]
    pre_groups += [(f"Разом {schools[g]} ({g})", school_classes[g]) for g in groups]
    pre_groups.append(("Усього", list(classes)))
    pre_scores = [
        (label, describe(r.x for r in pairs_of(ids)), describe(r.x for r in pre_only_of(ids)))
        for label, ids in pre_groups
    ]

    class_stats = []
    for info in classes.values():
        pairs = pairs_of([info.class_id])
        n, x_mean, x_sd = describe(r.x for r in pairs)
        _, y_mean, y_sd = describe(r.y for r in pairs)
        _, d_mean, d_sd = describe(r.gain for r in pairs)
        class_stats.append({
            "info": info, "n": n, "x_mean": x_mean, "x_sd": x_sd,
            "y_mean": y_mean, "y_sd": y_sd, "d_mean": d_mean, "d_sd": d_sd,
        })

    # Формула (3.4): середні класів зважуються фактичною кількістю повних пар.
    school_students = {}
    for group in groups:
        rows = [s for s in class_stats if s["info"].school_id == schools[group] and s["n"] > 0]
        total = sum(s["n"] for s in rows)
        mean = math.fsum(s["n"] * s["d_mean"] for s in rows) / total if total else None
        school_students[group] = {"classes": len(rows), "n": total, "d_mean": mean}
    delta_students = subtract(school_students["E"]["d_mean"], school_students["K"]["d_mean"])

    teachers = []
    for teacher_id in dict.fromkeys(info.teacher_id for info in classes.values()):
        teacher_classes = [info for info in classes.values() if info.teacher_id == teacher_id]
        gains = [r.gain for r in pairs_of([info.class_id for info in teacher_classes])]
        teachers.append({
            "teacher_id": teacher_id,
            "school_id": teacher_classes[0].school_id,
            "group": teacher_classes[0].group,
            "classes": [info.class_id for info in teacher_classes],
            "n": len(gains),
            "g": statistics.fmean(gains) if gains else None,
        })

    school_teachers = {}
    for group in groups:
        means = [t["g"] for t in teachers if t["group"] == group and t["n"] > 0]
        variance = statistics.variance(means) if len(means) >= 2 else None
        school_teachers[group] = {
            "m": len(means),
            "g_mean": statistics.fmean(means) if means else None,
            "variance": variance,
            "v": variance / len(means) if variance is not None else None,
        }
    delta_teachers = subtract(school_teachers["E"]["g_mean"], school_teachers["K"]["g_mean"])

    welch = {"delta": delta_teachers, "reason": None}
    few = [
        f"у школі {schools[g]} ({g}) учителів із повними парами {school_teachers[g]['m']}"
        for g in groups if school_teachers[g]["m"] < 2
    ]
    if few:
        welch["reason"] = (
            "Критерій не застосовано: потрібно щонайменше два вчителі з повними парами "
            f"в кожній школі, а {'; '.join(few)}."
        )
    else:
        v_e, v_k = school_teachers["E"]["v"], school_teachers["K"]["v"]
        m_e, m_k = school_teachers["E"]["m"], school_teachers["K"]["m"]
        se = math.sqrt(v_e + v_k)
        welch["se"] = se
        if se == 0:
            welch["reason"] = (
                "Критерій не застосовано: SE = 0, бо середні вчительських груп "
                "однакові в межах кожної школи."
            )
        else:
            df = (v_e + v_k) ** 2 / (v_e**2 / (m_e - 1) + v_k**2 / (m_k - 1))
            critical = t_critical(ALPHA, df)
            welch.update({
                "t": delta_teachers / se,
                "df": df,
                "p": t_two_sided_p(delta_teachers / se, df),
                "critical": critical,
                "low": delta_teachers - critical * se,
                "high": delta_teachers + critical * se,
            })

    reliability = {}
    item_shares = {}
    for group in groups:
        rows = [
            r.pre.items for r in results
            if r.pre is not None and r.class_id in school_classes[group]
        ]
        reliability[group], item_shares[group] = kr20(rows)

    return {
        "results": results, "participation": participation,
        "participation_totals": participation_totals, "participation_all": participation_all,
        "pre_scores": pre_scores, "class_stats": class_stats,
        "school_students": school_students, "delta_students": delta_students,
        "teachers": teachers, "school_teachers": school_teachers, "welch": welch,
        "reliability": reliability, "item_shares": item_shares,
    }


def count_participation(records, by_class, class_ids):
    selected = [r for r in records if r.class_id in class_ids]
    students = [r for class_id in class_ids for r in by_class[class_id]]
    return {
        "records": {wave: sum(r.wave == wave for r in selected) for wave in WAVES},
        "usable": {
            "pre": sum(r.pre is not None for r in students),
            "post": sum(r.post is not None for r in students),
        },
        "pairs": sum(r.gain is not None for r in students),
        "pre_only": sum(r.pre is not None and r.post is None for r in students),
        "post_only": sum(r.pre is None and r.post is not None for r in students),
    }


def kr20(item_rows):
    count, k = len(item_rows), len(ITEMS)
    if not count:
        return {"n": 0, "k": k, "sum_pq": None, "v_x": None, "value": None,
                "note": "Немає придатних початкових результатів."}, [None] * k
    shares = [statistics.fmean(column) for column in zip(*item_rows)]
    sum_pq = math.fsum(q * (1 - q) for q in shares)
    v_x = statistics.pvariance([sum(row) for row in item_rows])
    value = k / (k - 1) * (1 - sum_pq / v_x) if v_x > 0 else None
    note = None if v_x > 0 else "Коефіцієнт не визначений: дисперсія сумарного бала дорівнює нулю."
    return {"n": count, "k": k, "sum_pq": sum_pq, "v_x": v_x, "value": value, "note": note}, shares


# ---------- Таблиці для аркуша results ----------

def build_blocks(classes, schools, analysis, records):
    groups = sorted(schools)

    def school_label(group):
        return f"{schools[group]} ({group})"

    def participation_row(label, school, teacher, condition, roster, counts):
        return [
            label, school, teacher, condition, roster,
            counts["records"]["pre"], counts["records"]["post"],
            counts["usable"]["pre"], counts["usable"]["post"],
            counts["pairs"], counts["pre_only"], counts["post_only"],
        ]

    participation_rows = [
        participation_row(
            p["info"].class_id, p["info"].school_id, p["info"].teacher_id,
            p["info"].condition, p["info"].roster_n, p,
        )
        for p in analysis["participation"]
    ]
    for group, counts in analysis["participation_totals"]:
        roster = sum(c.roster_n for c in classes.values() if c.school_id == schools[group])
        condition = next(name for name, value in GROUPS.items() if value == group)
        participation_rows.append(participation_row(
            f"Разом {school_label(group)}", schools[group], None, condition, roster, counts,
        ))
    participation_rows.append(participation_row(
        "Усього", None, None, None, sum(c.roster_n for c in classes.values()),
        analysis["participation_all"],
    ))

    pre_rows = [
        [label, pairs[0], pairs[1], pairs[2], only[0], only[1], only[2], subtract(pairs[1], only[1])]
        for label, pairs, only in analysis["pre_scores"]
    ]

    class_rows = []
    for s in analysis["class_stats"]:
        info = s["info"]
        if s["n"] == 0:
            note = "Немає повних пар: показники не визначені."
        elif s["n"] == 1:
            note = "Одна повна пара: стандартні відхилення не визначені."
        else:
            note = None
        class_rows.append([
            info.class_id, info.school_id, info.teacher_id, s["n"], s["x_mean"], s["x_sd"],
            s["y_mean"], s["y_sd"], s["d_mean"], s["d_sd"], note,
        ])

    school_student_rows = [
        [group, schools[group], analysis["school_students"][group]["classes"],
         analysis["school_students"][group]["n"], analysis["school_students"][group]["d_mean"]]
        for group in groups
    ]

    teacher_rows = [
        [t["teacher_id"], t["school_id"], t["group"], ", ".join(t["classes"]), t["n"], t["g"],
         None if t["n"] else "Немає повних пар: учитель не враховується в m_S."]
        for t in analysis["teachers"]
    ]

    school_teacher_rows = []
    for group in groups:
        s = analysis["school_teachers"][group]
        note = None
        if s["m"] == 0:
            note = "Немає вчителів із повними парами."
        elif s["m"] == 1:
            note = "Один учитель із даними: дисперсія не визначена."
        school_teacher_rows.append([group, schools[group], s["m"], s["g_mean"], s["variance"], s["v"], note])

    welch = analysis["welch"]
    decision = None
    if "p" in welch:
        decision = "Відхиляємо H₀ (p < 0,05)" if welch["p"] < ALPHA else "Не відхиляємо H₀ (p ≥ 0,05)"
    delta_note = None
    if analysis["delta_students"] is None:
        delta_note = "Не визначено: в одній зі шкіл немає повних пар."
    comparison_rows = [
        ["Різниця середніх учнівських приростів", "Δ_учні = d̄_E − d̄_K",
         (analysis["delta_students"], SCORE), delta_note],
        ["Різниця середніх приростів учительських груп", "Δ_учителі = ḡ_E − ḡ_K",
         (welch["delta"], SCORE),
         None if welch["delta"] is not None else "Не визначено: в одній зі шкіл немає вчителів із повними парами."],
        ["Стандартна похибка різниці", "SE = √(v_E + v_K)", (welch.get("se"), PRECISE), None],
        ["Статистика критерію Велча", "t = Δ_учителі / SE", (welch.get("t"), PRECISE), None],
        ["Ступені вільності (Велч — Саттертвейт)", "ν", (welch.get("df"), PRECISE), None],
        ["Двобічне p-значення", "p = 2[1 − F_ν(|t|)]", (welch.get("p"), P_VALUE), None],
        ["Квантиль розподілу Стьюдента", "t_0,975;ν", (welch.get("critical"), PRECISE), None],
        ["Нижня межа 95 % довірчого інтервалу", "Δ_учителі − t_0,975;ν·SE", (welch.get("low"), SCORE), None],
        ["Верхня межа 95 % довірчого інтервалу", "Δ_учителі + t_0,975;ν·SE", (welch.get("high"), SCORE), None],
        ["Номінальний рівень значущості", "α", (ALPHA, SCORE), None],
        ["Рішення щодо H₀: μ_E − μ_K = 0", None, decision, welch["reason"]],
    ]

    reliability_rows = [
        [group, schools[group], r["n"], r["k"], r["sum_pq"], r["v_x"], r["value"], r["note"]]
        for group in groups
        for r in [analysis["reliability"][group]]
    ]

    item_rows = []
    for index, item in enumerate(ITEMS):
        row = [item]
        for group in groups:
            q = analysis["item_shares"][group][index]
            row += [q, None if q is None else q * (1 - q)]
        item_rows.append(row)
    item_headers = ["Завдання"]
    for group in groups:
        item_headers += [f"q_ℓ, {school_label(group)}", f"q_ℓ(1 − q_ℓ), {school_label(group)}"]

    class_order = {class_id: index for index, class_id in enumerate(classes)}
    statuses = {(True, True): "повна пара", (True, False): "лише pre", (False, True): "лише post"}
    ordered = sorted(
        analysis["results"], key=lambda r: (class_order[r.class_id], natural_key(r.student_id))
    )
    student_rows = [
        [r.student_id, r.class_id, classes[r.class_id].school_id, classes[r.class_id].teacher_id,
         statuses[(r.pre is not None, r.post is not None)], r.x, r.y, r.gain]
        for r in ordered
    ]

    unidentified_rows = [
        [r.record_id, r.class_id, r.wave] for r in records if r.student_id is None
    ]

    return [
        Block(
            "1. Участь у тестуваннях", "res_participation",
            ["Клас", "Школа", "Учитель", "Умова", "Учнів за списком", "Записів pre", "Записів post",
             "Придатних pre", "Придатних post", "Повних пар", "Лише pre", "Лише post"],
            [None, None, None, None, *[COUNT] * 8], participation_rows,
            "Записи — усі рядки tests класу; придатні — записи з student_id зі списку students.",
        ),
        Block(
            "2. Початкові бали учнів із повними парами та лише з початковим результатом",
            "res_pre_scores",
            ["Клас / школа", "n (повні пари)", "Середній X (повні пари)", "SD X (повні пари)",
             "n (лише pre)", "Середній X (лише pre)", "SD X (лише pre)",
             "Різниця середніх X (повні пари − лише pre)"],
            [None, COUNT, SCORE, SCORE, COUNT, SCORE, SCORE, SCORE], pre_rows,
            "SD — вибіркове стандартне відхилення (дільник n − 1), визначене для n ≥ 2.",
        ),
        Block(
            "3. Показники за класами (формули 3.1–3.3)", "res_classes",
            ["Клас", "Школа", "Учитель", "n_c (повні пари)", "Середній X̄_c", "SD X",
             "Середній Ȳ_c", "SD Y", "Середній приріст d̄_c", "SD приросту s_d,c", "Примітка"],
            [None, None, None, COUNT, SCORE, SCORE, SCORE, SCORE, SCORE, SCORE, None], class_rows,
        ),
        Block(
            "4. Учнівське порівняння шкіл (формула 3.4)", "res_schools_students",
            ["Група", "Школа", "Класів із повними парами", "N_S (повні пари)", "Середній приріст d̄_S"],
            [None, None, COUNT, COUNT, SCORE], school_student_rows,
            "d̄_S — середнє класів, зважене кількістю повних пар; Δ_учні наведено в блоці 7.",
        ),
        Block(
            "5. Учительські групи (формула 3.5)", "res_teachers",
            ["Учитель", "Школа", "Група", "Класи", "n_j (повні пари)", "Середній приріст g_j", "Примітка"],
            [None, None, None, None, COUNT, SCORE, None], teacher_rows,
        ),
        Block(
            "6. Середні вчительських груп за школами (формули 3.6, 3.8)", "res_schools_teachers",
            ["Група", "Школа", "m_S (учителів із даними)", "Середнє ḡ_S", "Дисперсія s²_S",
             "v_S = s²_S / m_S", "Примітка"],
            [None, None, COUNT, SCORE, PRECISE, PRECISE, None], school_teacher_rows,
        ),
        Block(
            "7. Різниця між школами та критерій Велча (формули 3.4, 3.6–3.10)", "res_comparison",
            ["Показник", "Позначення", "Значення", "Примітка"],
            [None, None, None, None], comparison_rows,
            "У клітинках збережено неокруглені значення; округлення — лише формат відображення.",
        ),
        Block(
            "8. Внутрішня узгодженість початкового тесту (формула 3.11)", "res_kr20",
            ["Група", "Школа", "N (придатні pre)", "k (завдань)", "Σ q_ℓ(1 − q_ℓ)",
             "v_X (дільник N)", "KR-20", "Примітка"],
            [None, None, COUNT, COUNT, PRECISE, PRECISE, PRECISE, None], reliability_rows,
        ),
        Block(
            "9. Частки правильних відповідей у початковому тесті (до формули 3.11)", "res_items",
            item_headers, [None, *[PRECISE] * (len(item_headers) - 1)], item_rows,
        ),
        Block(
            "10. Знеособлені результати учнів (формула 3.1)", "res_students",
            ["Учень", "Клас", "Школа", "Учитель", "Статус", "X (pre)", "Y (post)", "d = Y − X"],
            [None, None, None, None, None, COUNT, COUNT, COUNT], student_rows,
        ),
        Block(
            "11. Записи без student_id (не враховано)", "res_unidentified",
            ["Запис", "Клас", "Тестування"], [None, None, None], unidentified_rows,
        ),
    ]


def collect_warnings(classes, students, records):
    warnings = []
    listed = {}
    for class_id in students.values():
        listed[class_id] = listed.get(class_id, 0) + 1
    for info in classes.values():
        if listed.get(info.class_id, 0) != info.roster_n:
            warnings.append(
                f"Клас {info.class_id}: roster_n = {info.roster_n}, а на аркуші students "
                f"{listed.get(info.class_id, 0)} учнів."
            )
    unidentified = sum(r.student_id is None for r in records)
    if unidentified:
        warnings.append(f"Записів без student_id: {unidentified}; їх не враховано (блок 11).")
    return warnings


def write_results(workbook, blocks, warnings, source_name):
    reserved = {name.casefold() for name in workbook.defined_names}
    index = None
    if RESULTS_SHEET in workbook.sheetnames:
        index = workbook.sheetnames.index(RESULTS_SHEET)
        del workbook[RESULTS_SHEET]
    reserved |= {name.casefold() for sheet in workbook.worksheets for name in sheet.tables}
    clash = [block.table_name for block in blocks if block.table_name.casefold() in reserved]
    if clash:
        raise ValueError(f"У книзі вже є таблиці або імена: {', '.join(clash)}.")
    sheet = workbook.create_sheet(RESULTS_SHEET, index)

    widths = [34, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 40]
    for column, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(column)].width = width
    wrap = Alignment(wrap_text=True, vertical="top")

    title = "Статистичне опрацювання результатів тестування (підрозділ 3.4)"
    sheet.cell(1, 1, title).font = Font(bold=True, size=14)
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    origin = (
        f"Створено {stamp} скриптом analyze_tests.py з книги «{source_name}». "
        "Аркуш перезаписується під час кожного запуску."
    )
    sheet.cell(2, 1, origin).font = Font(italic=True)
    row = 3
    for warning in warnings:
        sheet.cell(row, 1, f"Увага: {warning}").font = Font(color="9C5700")
        row += 1
    row += 1

    for block in blocks:
        sheet.cell(row, 1, block.title).font = Font(bold=True, size=12)
        row += 1
        if block.note:
            sheet.cell(row, 1, block.note).font = Font(italic=True)
            row += 1
        if not block.rows:
            sheet.cell(row, 1, "Немає даних.").font = Font(italic=True)
            row += 2
            continue
        for column, header in enumerate(block.headers, start=1):
            sheet.cell(row, column, header).alignment = wrap
        lines = max(
            math.ceil(len(header) / max(widths[column] - 2, 1))
            for column, header in enumerate(block.headers)
        )
        sheet.row_dimensions[row].height = 15 * max(lines, 1) + 3
        first = row
        for values in block.rows:
            row += 1
            for column, value in enumerate(values, start=1):
                number_format = block.formats[column - 1]
                if isinstance(value, tuple):
                    value, number_format = value
                cell = sheet.cell(row, column, value)
                if number_format and isinstance(value, (int, float)):
                    cell.number_format = number_format
                if isinstance(value, str) and len(value) > widths[column - 1]:
                    cell.alignment = wrap
        table = Table(
            displayName=block.table_name,
            ref=f"A{first}:{get_column_letter(len(block.headers))}{row}",
        )
        table.tableStyleInfo = TableStyleInfo(name="TableStyleLight9", showRowStripes=True)
        sheet.add_table(table)
        row += 2


# ---------- Запуск ----------

def run(workbook_path):
    workbook_path = workbook_path.resolve(strict=True)
    if workbook_path.suffix.lower() != ".xlsx":
        raise ValueError("Очікується книга Excel із розширенням .xlsx.")

    # Тимчасовий файл поруч із книгою також блокує одночасний повторний запуск.
    temporary_path = workbook_path.with_name(f".{workbook_path.name}.analyzing")
    try:
        destination = open(
            temporary_path, "xb", opener=lambda path, flags: os.open(path, flags, 0o600)
        )
    except FileExistsError:
        raise ValueError(
            f"Вже виконується обчислення або залишився тимчасовий файл «{temporary_path.name}»."
        ) from None

    try:
        with destination:
            before = workbook_path.stat()
            workbook = load_workbook(workbook_path)
            try:
                classes, schools = read_classes(workbook)
                students = read_students(workbook, classes)
                records = read_records(workbook, classes, students)
                analysis = analyze(classes, schools, students, records)
                warnings = collect_warnings(classes, students, records)
                blocks = build_blocks(classes, schools, analysis, records)
                write_results(workbook, blocks, warnings, workbook_path.name)
                workbook.save(destination)
            finally:
                workbook.close()
        after = workbook_path.stat()
        if (before.st_size, before.st_mtime_ns, before.st_ino) != (
            after.st_size, after.st_mtime_ns, after.st_ino
        ):
            raise ValueError("Книгу змінено під час обчислення. Запустіть скрипт ще раз.")
        copymode(workbook_path, temporary_path)
        temporary_path.replace(workbook_path)
    except BaseException:
        temporary_path.unlink(missing_ok=True)
        raise
    return schools, analysis, warnings


def format_number(value, digits=2):
    return "—" if value is None else f"{value:.{digits}f}"


def print_summary(schools, analysis, warnings):
    pairs = {group: analysis["school_students"][group]["n"] for group in sorted(schools)}
    print("Повних пар: " + ", ".join(f"{schools[g]} ({g}) — {n}" for g, n in pairs.items()))
    welch = analysis["welch"]
    print(
        f"Δ_учні = {format_number(analysis['delta_students'])}; "
        f"Δ_учителі = {format_number(welch['delta'])}"
    )
    if "p" in welch:
        print(
            f"Критерій Велча: t = {welch['t']:.3f}, ν = {welch['df']:.3f}, p = {welch['p']:.4f}, "
            f"95 % ДІ [{welch['low']:.2f}; {welch['high']:.2f}]"
        )
    else:
        print(welch["reason"])
    print("KR-20: " + ", ".join(
        f"{schools[g]} ({g}) — {format_number(analysis['reliability'][g]['value'], 3)}"
        for g in sorted(schools)
    ))
    for warning in warnings:
        print(f"Увага: {warning}")


def main():
    parser = argparse.ArgumentParser(
        description="Обчислює показники підрозділу 3.4 і записує їх на аркуш results."
    )
    parser.add_argument(
        "xlsx", type=Path, help="шлях до книги Excel з аркушами classes, students і tests"
    )
    args = parser.parse_args()
    try:
        schools, analysis, warnings = run(args.xlsx)
    except PermissionError as error:
        parser.exit(1, f"Помилка доступу. Закрийте книгу Excel і перевірте дозволи. {error}\n")
    except (ValueError, ArithmeticError, OSError, BadZipFile, InvalidFileException) as error:
        parser.exit(1, f"Помилка: {error}\n")
    print_summary(schools, analysis, warnings)
    print(f"Результати записано на аркуш {RESULTS_SHEET}. Книга: {args.xlsx}")


if __name__ == "__main__":
    main()
