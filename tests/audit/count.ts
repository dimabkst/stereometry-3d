/**
 * Totals of an audit assessment against the fixed register, and a comparison of two assessments.
 *
 *   node tests/audit/count.ts tests/audit/baseline-a80b200.json
 *   node tests/audit/count.ts tests/audit/baseline-a80b200.json tests/audit/<later>.json
 *
 * The register is the extracted one (corpus.json: 375 descriptions, 358 tasks in nine textbooks, the family counts and 29
 * historically deferred descriptions) and, after it, a supplement of descriptions first left out of the document's tables
 * (corpus-supplement.json: the starred tasks, 5 descriptions of 5 tasks); both totals are checked first. An assessment gives
 * every description exactly one status, of the extracted register alone, as every assessment made before the supplement does,
 * or of both; its totals are of the register it covers. A later assessment marks each description that becomes full with
 * `change: "enabled"` (a construction that did not exist), `change: "verified"` (it existed, now shown) or
 * `change: "reclassified"` (the same application, assessed under revised assumptions or rules). A description that was full and
 * is not any more because its earlier evidence did not hold, the application unchanged, carries `change: "evidence-corrected"`
 * and a `reason`: it is listed apart, as a correction of the assessment, not a loss of a construction. Likewise a capability
 * the user approved removing carries `status: "removed-by-approval"` and a `note` saying so; it is listed apart, not as one that
 * stopped working, and it may cost no description its status. Descriptions the later assessment covers and the earlier one did
 * not are listed as added to the register, never as newly full.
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
const FAMILIES = ['Призма', 'Паралелепіпед', 'Піраміда', 'Циліндр', 'Конус', 'Куля'];
const EXPECTED = {
  descriptions: 375,
  tasks: 358,
  books: 9,
  families: { Призма: 55, Паралелепіпед: 64, Піраміда: 50, Циліндр: 87, Конус: 69, Куля: 50 } as Record<string, number>,
  deferred: 29,
  supplement: { descriptions: 5, tasks: 5, families: { Призма: 5 } as Record<string, number> },
};

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const corpus = read<{ records: CorpusRecord[] }>(new URL('./corpus.json', import.meta.url).pathname).records;
const supplement = read<{ records: CorpusRecord[] }>(new URL('./corpus-supplement.json', import.meta.url).pathname).records;
const fullRegister = [...corpus, ...supplement];

function checkRegister(): void {
  const problems: string[] = [];
  const count = (records: readonly CorpusRecord[], predicate: (record: CorpusRecord) => boolean) =>
    records.filter(predicate).length;
  if (corpus.length !== EXPECTED.descriptions) problems.push(`${corpus.length} descriptions, not ${EXPECTED.descriptions}`);
  const tasks = new Set(corpus.map((record) => record.taskId)).size;
  if (tasks !== EXPECTED.tasks) problems.push(`${tasks} tasks, not ${EXPECTED.tasks}`);
  const books = new Set(corpus.map((record) => record.book));
  if (books.size !== EXPECTED.books) problems.push(`${books.size} textbooks, not ${EXPECTED.books}`);
  for (const [family, expected] of Object.entries(EXPECTED.families)) {
    const actual = count(corpus, (record) => record.family === family);
    if (actual !== expected) problems.push(`${family}: ${actual}, not ${expected}`);
  }
  const deferred = count(corpus, (record) => record.historicalStatus.startsWith('Відкладені'));
  if (deferred !== EXPECTED.deferred) problems.push(`${deferred} deferred, not ${EXPECTED.deferred}`);
  // The supplement: its own totals, the same textbooks, and no task or description the extracted register has already.
  if (supplement.length !== EXPECTED.supplement.descriptions) {
    problems.push(`supplement: ${supplement.length} descriptions, not ${EXPECTED.supplement.descriptions}`);
  }
  const supplementTasks = new Set(supplement.map((record) => record.taskId));
  if (supplementTasks.size !== EXPECTED.supplement.tasks) {
    problems.push(`supplement: ${supplementTasks.size} tasks, not ${EXPECTED.supplement.tasks}`);
  }
  for (const family of FAMILIES) {
    const actual = count(supplement, (record) => record.family === family);
    if (actual !== (EXPECTED.supplement.families[family] ?? 0)) problems.push(`supplement ${family}: ${actual}`);
  }
  if (supplement.some((record) => !books.has(record.book))) problems.push('supplement: a textbook outside the register');
  if (supplement.some((record) => corpus.some((entry) => entry.taskId === record.taskId))) {
    problems.push('supplement: a task the extracted register has');
  }
  if (supplement.some((record) => record.historicalStatus.startsWith('Відкладені'))) problems.push('supplement: a deferred one');
  if (new Set(fullRegister.map((record) => record.id)).size !== fullRegister.length) problems.push('duplicate description IDs');
  if (problems.length > 0) {
    console.error(`The register is not the fixed one: ${problems.join('; ')}`);
    process.exit(1);
  }
}

/** Every description's status by ID, and the register the assessment covers exactly: the extracted one, or with the supplement. */
function statusesOf(assessment: Assessment): { byId: Map<string, Assessed>; register: readonly CorpusRecord[] } {
  const byId = new Map(assessment.records.map((record) => [record.id, record]));
  const register = supplement.some((record) => byId.has(record.id)) ? fullRegister : corpus;
  const missing = register.filter((record) => !byId.has(record.id)).map((record) => record.id);
  const extra = assessment.records
    .filter((record) => !register.some((entry) => entry.id === record.id))
    .map((record) => record.id);
  const invalid = assessment.records.filter((record) => !STATUSES.includes(record.status)).map((record) => record.id);
  if (missing.length + extra.length + invalid.length > 0 || byId.size !== assessment.records.length) {
    console.error(
      `The assessment does not match the register: missing ${missing.length}, extra ${extra.length}, invalid ${invalid.length}.`,
    );
    process.exit(1);
  }
  return { byId, register };
}

/** A task's status: full only if all its descriptions are; else unsupported, unverified, partial in that order. */
function taskStatus(statuses: readonly Status[]): Status {
  if (statuses.every((status) => status === 'full')) return 'full';
  for (const status of ['unsupported', 'unverified', 'partial'] as const) if (statuses.includes(status)) return status;
  return 'partial';
}

const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(1).replace('.', ',')} %`;

function totals(byId: Map<string, Assessed>, register: readonly CorpusRecord[]) {
  const statusOf = (record: CorpusRecord) => (byId.get(record.id) as Assessed).status;
  const tally = (records: readonly CorpusRecord[]) => ({
    ...(Object.fromEntries(
      STATUSES.map((status) => [status, records.filter((record) => statusOf(record) === status).length]),
    ) as Record<Status, number>),
    whole: records.length,
  });
  const tasks = new Map<string, Status[]>();
  for (const record of register) tasks.set(record.taskId, [...(tasks.get(record.taskId) ?? []), statusOf(record)]);
  const taskTally = {
    ...(Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<Status, number>),
    whole: tasks.size,
  };
  for (const statuses of tasks.values()) taskTally[taskStatus(statuses)] += 1;
  const polyhedra = register.filter((record) => POLYHEDRA.includes(record.family));
  const revolution = register.filter((record) => !POLYHEDRA.includes(record.family));
  const families = Object.fromEntries(
    FAMILIES.map((family) => [family, tally(register.filter((record) => record.family === family))]),
  );
  const deferred = tally(register.filter((record) => record.historicalStatus.startsWith('Відкладені')));
  return {
    descriptions: tally(register),
    tasks: taskTally,
    polyhedra: tally(polyhedra),
    revolution: tally(revolution),
    families,
    deferred,
  };
}

function report(name: string, byId: Map<string, Assessed>, register: readonly CorpusRecord[]): ReturnType<typeof totals> {
  const result = totals(byId, register);
  const line = (label: string, tally: Record<Status, number> & { whole: number }) =>
    console.log(
      `  ${label}: full ${tally.full}/${tally.whole} (${percent(tally.full, tally.whole)}); partial ${tally.partial}, unsupported ${tally.unsupported}, unverified ${tally.unverified}`,
    );
  console.log(register === fullRegister ? `${name} (with the supplement of ${supplement.length})` : name);
  line('tasks', result.tasks);
  line('descriptions', result.descriptions);
  line('polyhedra', result.polyhedra);
  line('bodies of revolution', result.revolution);
  for (const [family, tally] of Object.entries(result.families)) line(`  ${family}`, tally);
  line('historically deferred', result.deferred);
  return result;
}

checkRegister();
const [beforePath, afterPath] = process.argv.slice(2);
if (beforePath === undefined) {
  console.error('Usage: node tests/audit/count.ts <assessment.json> [<later assessment.json>]');
  process.exit(2);
}
const before = read<Assessment & { capabilities?: Capability[] }>(beforePath);
const { byId: beforeById, register: beforeRegister } = statusesOf(before);
report(`${beforePath}`, beforeById, beforeRegister);

if (afterPath !== undefined) {
  const after = read<Assessment & { capabilities?: Capability[] }>(afterPath);
  const { byId: afterById, register: afterRegister } = statusesOf(after);
  const removed = beforeRegister.filter((record) => !afterRegister.includes(record));
  if (removed.length > 0) {
    console.error(`The later assessment leaves out ${removed.length} descriptions the earlier one covers.`);
    process.exit(1);
  }
  const added = afterRegister.filter((record) => !beforeRegister.includes(record));
  // Regressions first, whatever the totals do.
  const notFull = beforeRegister.filter(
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
  const gained = beforeRegister.filter(
    (record) => beforeById.get(record.id)?.status !== 'full' && afterById.get(record.id)?.status === 'full',
  );
  const byChange = (change: string | undefined) => gained.filter((record) => afterById.get(record.id)?.change === change).length;
  console.log(
    `\nNewly full: ${gained.length} (newly enabled ${byChange('enabled')}, newly verified ${byChange('verified')}, reclassified ${byChange('reclassified')}, unclassified ${byChange(undefined)})`,
  );
  console.log(`Added to the register: ${added.length}`);
  for (const record of added) console.log(`  ${record.id}: ${afterById.get(record.id)?.status}`);
  report(`\n${afterPath}`, afterById, afterRegister);
  if (lost.length > 0 || lostCapabilities.length > 0) process.exit(1);
}
