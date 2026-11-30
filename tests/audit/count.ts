/**
 * Totals of an audit assessment against the fixed register, and a comparison of two assessments.
 *
 *   node tests/audit/count.ts tests/audit/baseline-a80b200.json
 *   node tests/audit/count.ts tests/audit/baseline-a80b200.json tests/audit/<later>.json
 *
 * The register's totals are checked first: 375 descriptions, 358 tasks in nine textbooks, the family counts and 29 historically
 * deferred descriptions; an assessment must give every description exactly one status. A later assessment marks each description
 * that becomes full with `change: "enabled"` (a construction that did not exist), `change: "verified"` (it existed, now shown) or
 * `change: "reclassified"` (the same application, assessed under revised assumptions or rules). A description that was full and
 * is not any more because its earlier evidence did not hold, the application unchanged, carries `change: "evidence-corrected"`
 * and a `reason`: it is listed apart, as a correction of the assessment, not a loss of a construction. Likewise a capability
 * the user approved removing carries `status: "removed-by-approval"` and a `note` saying so; it is listed apart, not as one that
 * stopped working, and it may cost no description its status.
 * The comparison lists every description that was full and is not any more, and every capability that stopped working, before
 * any total, so that a higher percentage never hides a regression. Exits with 1 on a broken register or on any regression.
 */
import { readFileSync } from 'node:fs';

type Status = 'full' | 'partial' | 'unsupported' | 'unverified';
const STATUSES: readonly Status[] = ['full', 'partial', 'unsupported', 'unverified'];

type CorpusRecord = { id: string; taskId: string; book: string; family: string; historicalStatus: string };
type Assessed = {
  id: string;
  status: Status;
  change?: 'enabled' | 'verified' | 'reclassified' | 'evidence-corrected';
  reason?: string;
};
type Assessment = { baseline?: { id: string }; records: Assessed[] };
type Capability = { id: string; status: string; note?: string };

const POLYHEDRA = ['Призма', 'Паралелепіпед', 'Піраміда'];
const EXPECTED = {
  descriptions: 375,
  tasks: 358,
  books: 9,
  families: { Призма: 55, Паралелепіпед: 64, Піраміда: 50, Циліндр: 87, Конус: 69, Куля: 50 } as Record<string, number>,
  deferred: 29,
};

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const corpus = read<{ records: CorpusRecord[] }>(new URL('./corpus.json', import.meta.url).pathname).records;

function checkRegister(): void {
  const problems: string[] = [];
  const count = (predicate: (record: CorpusRecord) => boolean) => corpus.filter(predicate).length;
  if (corpus.length !== EXPECTED.descriptions) problems.push(`${corpus.length} descriptions, not ${EXPECTED.descriptions}`);
  const tasks = new Set(corpus.map((record) => record.taskId)).size;
  if (tasks !== EXPECTED.tasks) problems.push(`${tasks} tasks, not ${EXPECTED.tasks}`);
  const books = new Set(corpus.map((record) => record.book)).size;
  if (books !== EXPECTED.books) problems.push(`${books} textbooks, not ${EXPECTED.books}`);
  for (const [family, expected] of Object.entries(EXPECTED.families)) {
    const actual = count((record) => record.family === family);
    if (actual !== expected) problems.push(`${family}: ${actual}, not ${expected}`);
  }
  const deferred = count((record) => record.historicalStatus.startsWith('Відкладені'));
  if (deferred !== EXPECTED.deferred) problems.push(`${deferred} deferred, not ${EXPECTED.deferred}`);
  if (new Set(corpus.map((record) => record.id)).size !== corpus.length) problems.push('duplicate description IDs');
  if (problems.length > 0) {
    console.error(`The register is not the fixed one: ${problems.join('; ')}`);
    process.exit(1);
  }
}

/** Every description's status by ID; the assessment must cover exactly the register. */
function statusesOf(assessment: Assessment): Map<string, Assessed> {
  const byId = new Map(assessment.records.map((record) => [record.id, record]));
  const missing = corpus.filter((record) => !byId.has(record.id)).map((record) => record.id);
  const extra = assessment.records.filter((record) => !corpus.some((entry) => entry.id === record.id)).map((record) => record.id);
  const invalid = assessment.records.filter((record) => !STATUSES.includes(record.status)).map((record) => record.id);
  if (missing.length + extra.length + invalid.length > 0 || byId.size !== assessment.records.length) {
    console.error(
      `The assessment does not match the register: missing ${missing.length}, extra ${extra.length}, invalid ${invalid.length}.`,
    );
    process.exit(1);
  }
  return byId;
}

/** A task's status: full only if all its descriptions are; else unsupported, unverified, partial in that order. */
function taskStatus(statuses: readonly Status[]): Status {
  if (statuses.every((status) => status === 'full')) return 'full';
  for (const status of ['unsupported', 'unverified', 'partial'] as const) if (statuses.includes(status)) return status;
  return 'partial';
}

const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(1).replace('.', ',')} %`;

function totals(byId: Map<string, Assessed>) {
  const statusOf = (record: CorpusRecord) => (byId.get(record.id) as Assessed).status;
  const tally = (records: readonly CorpusRecord[]) =>
    Object.fromEntries(
      STATUSES.map((status) => [status, records.filter((record) => statusOf(record) === status).length]),
    ) as Record<Status, number>;
  const tasks = new Map<string, Status[]>();
  for (const record of corpus) tasks.set(record.taskId, [...(tasks.get(record.taskId) ?? []), statusOf(record)]);
  const taskTally = Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<Status, number>;
  for (const statuses of tasks.values()) taskTally[taskStatus(statuses)] += 1;
  const polyhedra = corpus.filter((record) => POLYHEDRA.includes(record.family));
  const revolution = corpus.filter((record) => !POLYHEDRA.includes(record.family));
  const families = Object.fromEntries(
    Object.keys(EXPECTED.families).map((family) => [family, tally(corpus.filter((record) => record.family === family))]),
  );
  const deferred = tally(corpus.filter((record) => record.historicalStatus.startsWith('Відкладені')));
  return {
    descriptions: tally(corpus),
    tasks: taskTally,
    polyhedra: tally(polyhedra),
    revolution: tally(revolution),
    families,
    deferred,
  };
}

function report(name: string, byId: Map<string, Assessed>): ReturnType<typeof totals> {
  const result = totals(byId);
  const line = (label: string, tally: Record<Status, number>, whole: number) =>
    console.log(
      `  ${label}: full ${tally.full}/${whole} (${percent(tally.full, whole)}); partial ${tally.partial}, unsupported ${tally.unsupported}, unverified ${tally.unverified}`,
    );
  console.log(name);
  line('tasks', result.tasks, EXPECTED.tasks);
  line('descriptions', result.descriptions, EXPECTED.descriptions);
  line('polyhedra', result.polyhedra, 169);
  line('bodies of revolution', result.revolution, 206);
  for (const [family, tally] of Object.entries(result.families)) line(`  ${family}`, tally, EXPECTED.families[family] as number);
  line('historically deferred', result.deferred, EXPECTED.deferred);
  return result;
}

checkRegister();
const [beforePath, afterPath] = process.argv.slice(2);
if (beforePath === undefined) {
  console.error('Usage: node tests/audit/count.ts <assessment.json> [<later assessment.json>]');
  process.exit(2);
}
const before = read<Assessment & { capabilities?: Capability[] }>(beforePath);
const beforeById = statusesOf(before);
report(`${beforePath}`, beforeById);

if (afterPath !== undefined) {
  const after = read<Assessment & { capabilities?: Capability[] }>(afterPath);
  const afterById = statusesOf(after);
  // Regressions first, whatever the totals do.
  const notFull = corpus.filter(
    (record) => beforeById.get(record.id)?.status === 'full' && afterById.get(record.id)?.status !== 'full',
  );
  const corrected = notFull.filter((record) => {
    const entry = afterById.get(record.id);
    return entry?.change === 'evidence-corrected' && (entry.reason ?? '').trim() !== '';
  });
  const lost = notFull.filter((record) => !corrected.includes(record));
  console.log(`\nDescriptions full before and not now: ${lost.length}`);
  for (const record of lost) console.log(`  ${record.id}: full → ${afterById.get(record.id)?.status}`);
  console.log(`Evidence corrections (full before on evidence that did not hold; the application unchanged): ${corrected.length}`);
  for (const record of corrected) console.log(`  ${record.id}: full → ${afterById.get(record.id)?.status}`);
  const capabilityPath = (path: string) => path.replace(/baseline-|assessment-/, 'capabilities-');
  let lostCapabilities: string[] = [];
  let approvedRemovals: string[] = [];
  try {
    const was = read<{ capabilities: Capability[] }>(capabilityPath(beforePath)).capabilities;
    const now = new Map(
      read<{ capabilities: Capability[] }>(capabilityPath(afterPath)).capabilities.map((entry) => [entry.id, entry]),
    );
    const stopped = was.filter((entry) => entry.status === 'working' && now.get(entry.id)?.status !== 'working');
    const approved = (entry: Capability) => {
      const after = now.get(entry.id);
      return after?.status === 'removed-by-approval' && (after.note ?? '').trim() !== '';
    };
    lostCapabilities = stopped
      .filter((entry) => !approved(entry))
      .map((entry) => `${entry.id}: working → ${now.get(entry.id)?.status ?? 'absent'}`);
    approvedRemovals = stopped.filter(approved).map((entry) => `${entry.id}: ${now.get(entry.id)?.note}`);
  } catch {
    console.log('  (no capability inventories to compare beside the assessments)');
  }
  console.log(`Capabilities working before and not now: ${lostCapabilities.length}`);
  for (const entry of lostCapabilities) console.log(`  ${entry}`);
  console.log(`Capabilities removed with the user's approval: ${approvedRemovals.length}`);
  for (const entry of approvedRemovals) console.log(`  ${entry}`);
  const gained = corpus.filter(
    (record) => beforeById.get(record.id)?.status !== 'full' && afterById.get(record.id)?.status === 'full',
  );
  const byChange = (change: string | undefined) => gained.filter((record) => afterById.get(record.id)?.change === change).length;
  console.log(
    `\nNewly full: ${gained.length} (newly enabled ${byChange('enabled')}, newly verified ${byChange('verified')}, reclassified ${byChange('reclassified')}, unclassified ${byChange(undefined)})`,
  );
  report(`\n${afterPath}`, afterById);
  if (lost.length > 0 || lostCapabilities.length > 0) process.exit(1);
}
