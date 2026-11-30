/**
 * Extracts the fixed coverage register from sections 9–10 of docs/Агрегація_перерізів_за_підручниками.md into corpus.json: one
 * record per task listed in a grouped table row, in document order, with the row's wording and classification kept verbatim.
 * The document is not under version control, so corpus.json is the durable copy and records the document's SHA-256.
 *
 *   node tests/audit/extract-corpus.ts [path-to-document]
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const documentPath = process.argv[2] ?? 'docs/Агрегація_перерізів_за_підручниками.md';
const source = readFileSync(documentPath, 'utf8');

/** Short, stable keys of the nine textbooks, by the heading's author and year; the grade comes from the heading too. */
const BOOKS: readonly { readonly key: string; readonly match: RegExp }[] = [
  { key: 'ister-2019', match: /^Математика \(Істер О\. С\.\) 11 клас 2019$/ },
  { key: 'merzlyak-2019', match: /^Математика \(Мерзляк .*\) 11 клас 2019$/ },
  { key: 'nelin-dolgova-2019', match: /^Математика \(Нелін Є\., Долгова О\.\) 11 клас 2019$/ },
  { key: 'bevz-2019', match: /^Математика \(Бевз .*\) 11 клас 2019$/ },
  { key: 'ister-2018', match: /^Математика \(Істер\) 10 клас 2018$/ },
  { key: 'merzlyak-2018', match: /^Математика \(Мерзляк .*\) 10 клас 2018$/ },
  { key: 'burda-2018', match: /^Математика \(Бурда .*\) 10 клас 2018$/ },
  { key: 'nelin-2018', match: /^Математика \(Нелін Є\.П\.\) 10 клас 2018$/ },
  { key: 'bevz-2018', match: /^Математика \(Бевз .*\) 10 клас 2018$/ },
];

const FAMILIES = ['Призма', 'Паралелепіпед', 'Піраміда', 'Циліндр', 'Конус', 'Куля'] as const;

type Row = {
  readonly row: number;
  readonly book: string;
  readonly heading: string;
  readonly grade: number;
  readonly year: number;
  readonly figure: string;
  readonly family: (typeof FAMILIES)[number];
  readonly description: string;
  readonly tasks: string;
  readonly recommended: string;
  readonly historicalStatus: string;
};

const section10 = source.slice(source.indexOf('## 10.'));
const rows: Row[] = [];
let book: { key: string; heading: string; grade: number; year: number } | undefined;
for (const line of section10.split('\n')) {
  const heading = /^### (.+)$/.exec(line);
  if (heading !== null) {
    const text = (heading[1] as string).trim();
    const found = BOOKS.find(({ match }) => match.test(text));
    if (found === undefined) throw new Error(`Unknown textbook heading: ${text}`);
    const [, grade, year] = /(\d+) клас (\d{4})$/.exec(text) as RegExpExecArray;
    book = { key: found.key, heading: text, grade: Number(grade), year: Number(year) };
    continue;
  }
  if (!line.startsWith('| ') || line.startsWith('| Фігура') || line.startsWith('| ---')) continue;
  if (book === undefined) throw new Error(`A table row before any textbook: ${line}`);
  const cells = line
    .slice(2, -2)
    .split(' | ')
    .map((cell) => cell.trim());
  if (cells.length !== 5) throw new Error(`Expected five cells: ${line}`);
  const [figure, description, tasks, recommended, historicalStatus] = cells as [string, string, string, string, string];
  const family = FAMILIES.find((name) => figure.startsWith(name));
  if (family === undefined) throw new Error(`Unknown figure: ${figure}`);
  rows.push({
    row: rows.length + 1,
    book: book.key,
    heading: book.heading,
    grade: book.grade,
    year: book.year,
    figure,
    family,
    description,
    tasks,
    recommended,
    historicalStatus,
  });
}

/** "1.25 (с.181)", "4.34 (c. 266)", "815 (с.172) (середини ребер)": the number, its page and any note, as written. */
function tasksOf(cell: string): { number: string; page: string; note?: string; raw: string }[] {
  return cell.split(';').map((entry) => {
    const raw = entry.trim();
    const match = /^(\d+(?:\.\d+)?) \(([сc]\. ?\d+)\)(?: \((.+)\))?$/.exec(raw);
    if (match === null) throw new Error(`Unreadable task entry: ${raw}`);
    const [, number, page, note] = match;
    return { number: number as string, page: (page as string).replace(/^c/, 'с'), ...(note === undefined ? {} : { note }), raw };
  });
}

const ordinals = new Map<string, number>();
const records = rows.flatMap((row) =>
  tasksOf(row.tasks).map((task) => {
    const taskId = `${row.book}:${row.grade}:${task.number}`;
    const ordinal = (ordinals.get(taskId) ?? 0) + 1;
    ordinals.set(taskId, ordinal);
    return {
      id: `${taskId}#${ordinal}`,
      taskId,
      book: row.book,
      grade: row.grade,
      year: row.year,
      task: task.number,
      page: task.page,
      ...(task.note === undefined ? {} : { taskNote: task.note }),
      row: row.row,
      family: row.family,
      figure: row.figure,
      description: row.description,
      recommended: row.recommended,
      historicalStatus: row.historicalStatus,
    };
  }),
);

const sha256 = createHash('sha256').update(source).digest('hex');
const corpus = {
  source: { path: documentPath, sha256, sections: '9–10', rows: rows.length },
  books: [...new Map(rows.map((row) => [row.book, { key: row.book, heading: row.heading }])).values()],
  records,
};
writeFileSync(new URL('./corpus.json', import.meta.url), `${JSON.stringify(corpus, null, 2)}\n`);
console.log(`${rows.length} rows, ${records.length} records, ${ordinals.size} tasks; document ${sha256}`);
