<script lang="ts">
import { tick, untrack } from 'svelte';
import { parseDecimal } from '../decimal.ts';
import { vertexName } from '../model/box.ts';
import type { BuilderEvent, BuilderPanel, EditorTitle } from '../model/planeBuilderView.ts';
import BackLink from './BackLink.svelte';
import Button from './Button.svelte';
import Field from './Field.svelte';
import SegmentedControl from './SegmentedControl.svelte';
import Select from './Select.svelte';
import StepperInput from './StepperInput.svelte';

let {
  panel,
  editor,
  onevent,
}: {
  panel: BuilderPanel;
  editor: EditorTitle;
  onevent: (event: BuilderEvent) => void;
} = $props();

const ID = $derived(panel.id);
const draft = $derived(panel.tools.pointDraft);
const [from, to] = $derived(panel.pointEnds);
const step = (text: string, direction: 1 | -1) => {
  const value = parseDecimal(text);
  if (value === undefined) return undefined;
  // A whole 1 up or down from the value as typed, fractions kept, as the earlier ratio fields stepped; never below 0.
  const next = value + direction;
  return next < 0 ? undefined : next;
};
// A circle's angle 1° up or down from the value as typed, within its range, as its buttons say.
const angleStep = (text: string, direction: 1 | -1, max: number) => {
  const value = parseDecimal(text);
  if (value === undefined) return undefined;
  const next = value + direction;
  return next < 0 || next > max ? undefined : next;
};
const pointModes = [
  { value: 'midpoint' as const, label: 'Середина' },
  { value: 'ratio' as const, label: 'За відношенням' },
];
const bases = [
  { value: 'lower', label: 'Нижня основа (центр O)' },
  { value: 'upper', label: 'Верхня основа (центр O₁)' },
];
const toolHints: Readonly<Record<string, string>> = {
  rim: 'Клацніть коло основи, щоб поставити на ньому точку, або задайте кут нижче.',
  generator: 'Клацніть точку кола основи або оберіть її нижче.',
  diameter: 'Клацніть точку кола основи або оберіть її нижче.',
};

/** What completes the construction, by its kind; a diagonal is made by its second vertex on the model. */
const commit = $derived.by((): { label: string; ready: boolean; event: BuilderEvent } | undefined => {
  if (editor.tool === 'point')
    return {
      label: draft.editing === undefined ? 'Додати точку' : 'Зберегти точку',
      ready: true,
      event: { kind: 'point-save' },
    };
  if (panel.triangleTool !== undefined)
    return { label: 'Побудувати', ready: panel.triangleTool.ready, event: { kind: 'helper-build' } };
  if (panel.chordTool !== undefined)
    return {
      label: panel.chordTool.editing ? 'Зберегти відрізок' : 'Побудувати відрізок',
      ready: panel.chordTool.ready,
      event: { kind: 'chord-build' },
    };
  const sphere = panel.sphereTool;
  if (sphere !== undefined)
    return {
      label: sphere.editing
        ? 'Зберегти кут'
        : sphere.kind === 'rim'
          ? 'Поставити точку'
          : sphere.kind === 'generator'
            ? 'Побудувати твірну'
            : 'Побудувати діаметр',
      ready: sphere.ready,
      event: { kind: 'sphere-build' },
    };
  return undefined;
});

// The form's element id by its kind, as the panel named its forms before the editor took them.
const formKind = $derived(
  editor.tool === 'point'
    ? 'point'
    : editor.tool === 'chord'
      ? 'chord'
      : editor.tool === 'diagonal'
        ? 'diagonal'
        : panel.sphereTool !== undefined
          ? 'sphere'
          : 'helper',
);

let heading = $state<HTMLElement>();
let body = $state<HTMLElement>();
// Which editor this is; a derived value, so that the panel rebuilt with every keystroke does not count as another editor.
const shown = $derived(`${editor.tool}:${editor.returnTo ?? ''}`);
// Opened from the overview or from another editor, the editor starts at its top and takes the focus there, so that a keyboard
// or a screen reader follows it.
$effect(() => {
  void shown;
  untrack(() => {
    if (body !== undefined) body.scrollTop = 0;
    void tick().then(() => heading?.focus({ preventScroll: true }));
  });
});
</script>

<section class="editor" id={`${ID}-${formKind}-tool`} aria-labelledby={`${ID}-editor-title`} data-editor={editor.tool}>
  <header class="editor-header">
    <!-- Back where the editor was opened from: the section's overview, or the construction a point is being made for. -->
    <BackLink
      label={editor.returnTo === undefined ? 'До перерізу' : `До побудови «${editor.returnTo}»`}
      onclick={() => onevent({ kind: 'editor-back' })}
    />
    <h2 class="editor-title" id={`${ID}-editor-title`} tabindex="-1" bind:this={heading}>{editor.title}</h2>
    {#if editor.editing !== undefined}
      <p class="editing">Змінюється: {editor.editing}</p>
    {:else if editor.returnTo !== undefined}
      <p class="editing">Нова точка для побудови «{editor.returnTo}»</p>
    {/if}
  </header>

  <!-- The editor's one scrolling area: the toolbar above and the form's actions below stay in place. -->
  <div class="editor-body" bind:this={body}>
    <p class="hint">
      {#if editor.tool === 'point'}
        {panel.pointHint}
      {:else if panel.sphereTool !== undefined}
        {toolHints[panel.sphereTool.kind]}
      {:else if panel.chordTool !== undefined}
        {panel.chordTool.hint}
      {:else if editor.tool === 'diagonal'}
        Клацніть дві вершини, що не лежать на одному ребрі{#if panel.tools.diagonalFirst !== undefined}: перша —
          {vertexName(panel.tools.diagonalFirst)}{/if}.
      {:else if panel.triangleTool !== undefined}
        {panel.triangleTool.hint}
      {/if}
    </p>
    {#if !panel.picking}
      <p class="hint">Вибір на моделі вимкнено: натисніть «Обирати на моделі» або оберіть зі списків.</p>
    {/if}
    {#if panel.notice !== undefined}
      <p class="notice" role="status">{panel.notice}</p>
    {/if}

    {#if panel.triangleTool !== undefined}
      {@const triangle = panel.triangleTool}
      <Field label="Трикутна грань" forId={`${ID}-helper-face`}>
        <Select
          id={`${ID}-helper-face`}
          bind:value={() => triangle.face, (face: string) => onevent({ kind: 'helper-face', face })}
          options={[{ value: '', label: 'Не вибрано', disabled: true }, ...triangle.faces]}
        />
      </Field>
      {#if triangle.face !== ''}
        <Field label={triangle.endLabel} forId={`${ID}-helper-end`}>
          <Select
            id={`${ID}-helper-end`}
            bind:value={() => triangle.end, (end: string) => onevent({ kind: 'helper-end', end })}
            options={[{ value: '', label: 'Не вибрано', disabled: true }, ...triangle.ends]}
          />
        </Field>
      {/if}
    {/if}

    {#if panel.sphereTool !== undefined}
      {@const sphere = panel.sphereTool}
      {#if sphere.kind === 'rim' && sphere.twoBases}
        <Field label="Коло основи" forId={`${ID}-rim-base`}>
          <Select
            id={`${ID}-rim-base`}
            bind:value={() => sphere.base, (base: string) => onevent({ kind: 'sphere-draft', draft: { base: base as 'lower' | 'upper' } })}
            options={bases}
          />
        </Field>
      {/if}
      {#if sphere.kind === 'rim'}
        <div class="ratio" role="group" aria-label="Кут точки на колі">
          <label class="ratio-part" for={`${ID}-azimuth`}>φ, °</label>
          <StepperInput
            id={`${ID}-azimuth`}
            label="Кут φ від осі x до осі y"
            bind:text={() => sphere.azimuth, (text) => onevent({ kind: 'sphere-draft', draft: { azimuth: text } })}
            lower={angleStep(sphere.azimuth, -1, 360)}
            higher={angleStep(sphere.azimuth, 1, 360)}
            invalid={sphere.error !== undefined}
          />
        </div>
      {:else}
        <Field
          label="Точка кола основи"
          forId={`${ID}-diameter-through`}
        >
          <Select
            id={`${ID}-diameter-through`}
            bind:value={() => sphere.through, (through: string) => onevent({ kind: 'sphere-draft', draft: { through } })}
            options={[{ value: '', label: 'Не вибрано', disabled: true }, ...sphere.throughOptions]}
          />
        </Field>
        <!-- A point of a circle made here, in the circle point's own editor, and chosen above on the way back. -->
        <div class="orientation">
          <Button variant="secondary" onclick={() => onevent({ kind: 'add-circle-point' })}>Додати точку</Button>
          <span class="hint">на колі основи, якщо потрібної ще немає</span>
        </div>
      {/if}
      <p class="hint">{sphere.hint}</p>
      {#if sphere.error !== undefined}
        <p class="error" role="alert">{sphere.error}</p>
      {/if}
    {/if}

    {#if panel.chordTool !== undefined}
      {@const chord = panel.chordTool}
      <Field label="Перший кінець" forId={`${ID}-chord-from`}>
        <Select
          id={`${ID}-chord-from`}
          bind:value={() => chord.from, (value: string) => onevent({ kind: 'chord-draft', draft: { from: value } })}
          options={[{ value: '', label: 'Не вибрано', disabled: true }, ...chord.options]}
        />
      </Field>
      <Field label="Другий кінець" forId={`${ID}-chord-to`}>
        <Select
          id={`${ID}-chord-to`}
          bind:value={() => chord.to, (value: string) => onevent({ kind: 'chord-draft', draft: { to: value } })}
          options={[{ value: '', label: 'Не вибрано', disabled: true }, ...chord.options]}
        />
      </Field>
      <!-- A point made here, in the point's own editor, comes back as the end named beside the button; the other end stays. -->
      <div class="orientation">
        <Button variant="secondary" onclick={() => onevent({ kind: 'chord-add-point' })}>Нова точка</Button>
        <span class="hint">
          {chord.newPoint.label.toLowerCase()} — стане {chord.newPoint.end === 'from' ? 'першим' : 'другим'} кінцем
        </span>
      </div>
      {#if chord.error !== undefined}
        <p class="error" role="alert">{chord.error}</p>
      {/if}
    {/if}

    {#if editor.tool === 'point'}
      <Field label={panel.pointField} forId={`${ID}-point-edge`}>
        <Select
          id={`${ID}-point-edge`}
          bind:value={
            () => panel.edgeKey,
            (key: string) =>
              onevent({
                kind: 'point-draft',
                // A polyhedron's edge is `P-Q`; any other value is a segment's id, which carries points as an edge does.
                draft:
                  panel.segmentPoints || !key.includes('-')
                    ? { segment: key, reversed: false }
                    : { edge: key.split('-') as never, segment: undefined, reversed: undefined },
              })
          }
          options={panel.segmentPoints ? [{ value: '', label: 'Не вибрано', disabled: true }, ...panel.edges] : panel.edges}
        />
      </Field>
      <div class="orientation">
        <span class="hint">Відлік від {from} до {to}</span>
        <Button
          variant="secondary"
          onclick={() =>
            onevent({
              kind: 'point-draft',
              draft:
                panel.segmentPoints || draft.segment !== undefined
                  ? { reversed: draft.reversed !== true }
                  : { edge: [draft.edge[1], draft.edge[0]] },
            })}
        >
          Поміняти кінці
        </Button>
      </div>
      <SegmentedControl
        legend="Положення точки"
        name={`${ID}-point-mode`}
        value={draft.mode}
        options={pointModes}
        onchange={(mode) => onevent({ kind: 'point-draft', draft: { mode } })}
      />
      {#if draft.mode === 'ratio'}
        <div class="ratio" role="group" aria-label={`Відношення ${from}${panel.pointName} : ${panel.pointName}${to}`}>
          <label class="ratio-part" for={`${ID}-ratio-first`}>{from}{panel.pointName}</label>
          <StepperInput
            id={`${ID}-ratio-first`}
            label={`${from}${panel.pointName}`}
            bind:text={() => draft.first, (text) => onevent({ kind: 'point-draft', draft: { first: text } })}
            lower={step(draft.first, -1)}
            higher={step(draft.first, 1)}
          />
          <label class="ratio-part" for={`${ID}-ratio-second`}>{panel.pointName}{to}</label>
          <StepperInput
            id={`${ID}-ratio-second`}
            label={`${panel.pointName}${to}`}
            bind:text={() => draft.second, (text) => onevent({ kind: 'point-draft', draft: { second: text } })}
            lower={step(draft.second, -1)}
            higher={step(draft.second, 1)}
          />
        </div>
        <p class="hint">
          {from}{panel.pointName} : {panel.pointName}{to} — перше число від {from} до точки {panel.pointName}, друге від неї до {to}.
        </p>
      {/if}
    {/if}
  </div>

  <!-- The form's own actions, apart from the section's in the toolbar above: they build or drop only this construction. -->
  <footer class="editor-footer" role="group" aria-label={`Дії: ${editor.title}`}>
    {#if commit !== undefined}
      <Button disabled={!commit.ready} onclick={() => onevent(commit.event)}>{commit.label}</Button>
    {/if}
    <Button variant="secondary" onclick={() => onevent({ kind: 'editor-cancel' })}>Скасувати</Button>
  </footer>
</section>

<style>
  /* Fills the sidebar below its toolbar: a fixed header and footer around the one area that scrolls. */
  .editor {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .editor-header {
    display: grid;
    flex: none;
    justify-items: start;
    gap: var(--space-1);
    padding: var(--space-2) var(--panel-gutter) var(--space-3);
    border-bottom: 1px solid var(--color-border);
  }

  .editor-title {
    margin: 0;
    font-size: var(--text-h3);
  }

  .editing {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }

  /*
   * Scrolls only where the page asks for it with --controls-overflow-y, as the overview does; in one column the page scrolls. The
   * bottom padding keeps the last control's focus outline clear of the footer.
   */
  .editor-body {
    display: grid;
    flex: 0 1 auto;
    align-content: start;
    gap: var(--space-3);
    min-height: 0;
    padding: var(--space-4) var(--panel-gutter) var(--space-4);
    overflow-y: var(--controls-overflow-y, visible);
    scrollbar-gutter: stable;
  }

  /* In one column, where the page scrolls, the actions stay at the bottom of the screen while the form passes under them. */
  .editor-footer {
    position: sticky;
    bottom: 0;
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: var(--space-2);
    padding: var(--space-3) var(--panel-gutter) 0;
    background: var(--color-surface);
    border-top: 1px solid var(--color-border);
  }

  .hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }

  .notice {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-small);
  }

  .error {
    margin: 0;
    color: var(--color-error);
    font-size: var(--text-small);
  }

  .orientation {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  /* Each part of the ratio on its row, its name beside its entry. */
  .ratio {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: var(--space-2) var(--space-3);
  }

  .ratio-part {
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }
</style>
