<script lang="ts">
import { parseDecimal } from '../decimal.ts';
import { vertexName } from '../model/box.ts';
import type { BuilderEvent, BuilderPanel } from '../model/planeBuilderView.ts';
import Button from './Button.svelte';
import Checkbox from './Checkbox.svelte';
import Field from './Field.svelte';
import LinkedBaseDiagram from './LinkedBaseDiagram.svelte';
import NumberField from './NumberField.svelte';
import SectionSwatch from './SectionSwatch.svelte';
import SegmentedControl from './SegmentedControl.svelte';
import Select from './Select.svelte';
import StepperInput from './StepperInput.svelte';

let {
  panel,
  onevent,
}: {
  panel: BuilderPanel;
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
// A ball's angle 1° up or down from the value as typed, within its range, as its buttons say.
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
const sections = [
  { value: '0', label: 'Перший' },
  { value: '1', label: 'Другий' },
];
const toolHints: Readonly<Record<string, string>> = {
  rim: 'Клацніть коло основи, щоб поставити на ньому точку, або задайте кут нижче.',
  generator: 'Клацніть точку кола нижньої основи або оберіть її нижче.',
  diameter: 'Клацніть точку кола основи або оберіть її нижче.',
};
const invalid = $derived(!panel.status.valid);
</script>

<div class="builder">
  {#if !panel.active}
    <p class="hint">
      Переріз задається умовами: через які точки проходить площина, які відрізки містить, до чого паралельна, перпендикулярна чи під
      яким кутом. Тип перерізу обирати не треба.
    </p>
    <div class="actions">
      <Button onclick={() => onevent({ kind: 'start' })}>Додати переріз</Button>
    </div>
  {:else}
    <p class={['status', invalid && 'alert']} id={`${ID}-status`} role={invalid ? 'alert' : 'status'}>
      <SectionSwatch tone={0} />
      <span>{panel.status.text}</span>
    </p>
    {#if panel.limit !== undefined}
      <p class="status alert" id={`${ID}-limit`} role="alert">Обмеження друку чи з’єднання: {panel.limit}</p>
    {/if}
    {#if panel.notice !== undefined}
      <p class="status" role="status">{panel.notice}</p>
    {/if}

    <section class="block" aria-labelledby={`${ID}-conditions`}>
      <h3 class="block-title" id={`${ID}-conditions`}>Умови</h3>
      {#if panel.conditions.length === 0}
        <p class="hint">Умов ще немає: площину можна вільно обертати й зсувати. Оберіть елемент нижче й додайте умову.</p>
      {:else}
        <ul class="conditions">
          {#each panel.conditions as condition (condition.id)}
            <li class={['condition', condition.conflicting && 'conflicting']} data-condition={condition.id}>
              <span class="condition-title">{condition.title}</span>
              <span class="condition-controls">
                {#if condition.edges !== undefined}
                  <span class="trace-edge">
                    <label class="ratio-part" for={`${ID}-edge-${condition.id}`}>до ребра</label>
                    <Select
                      id={`${ID}-edge-${condition.id}`}
                      bind:value={
                        () => condition.edge ?? '', (edge: string) => onevent({ kind: 'condition-edge', id: condition.id, edge })
                      }
                      options={condition.edges}
                    />
                  </span>
                {/if}
                {#if condition.angle !== undefined}
                  <StepperInput
                    id={`${ID}-angle-${condition.id}`}
                    label={condition.angleLabel}
                    bind:text={() => condition.angle ?? '', (text) => onevent({ kind: 'angle', id: condition.id, text })}
                    lower={step(condition.angle, -1)}
                    higher={(step(condition.angle, 1) ?? condition.angleMax + 1) <= condition.angleMax
                      ? step(condition.angle, 1)
                      : undefined}
                    invalid={condition.problem !== undefined}
                    describedBy={condition.problem === undefined ? undefined : `${ID}-problem-${condition.id}`}
                  />
                  <span aria-hidden="true">°</span>
                {/if}
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label={`Видалити умову «${condition.title}»`}
                  onclick={() => onevent({ kind: 'remove-condition', id: condition.id })}
                >
                  ×
                </Button>
              </span>
              {#if condition.problem !== undefined}
                <p class="error" id={`${ID}-problem-${condition.id}`}>{condition.problem}</p>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if panel.alternatives.length > 1 && panel.chosen !== undefined}
        <SegmentedControl
          legend="Положення площини"
          name={`${ID}-alternative`}
          value={panel.chosen}
          options={panel.alternatives}
          onchange={(value) => onevent({ kind: 'alternative', index: Number(value) })}
        />
      {/if}
    </section>

    <section class="block" aria-labelledby={`${ID}-element`}>
      <h3 class="block-title" id={`${ID}-element`}>Елемент</h3>
      <p class="hint">
        {#if panel.tools.tool === 'point'}
          {panel.pointHint}
        {:else if panel.sphereTool !== undefined}
          {toolHints[panel.sphereTool.kind]}
        {:else if panel.chordTool !== undefined}
          {panel.chordTool.hint}
        {:else if panel.tools.tool === 'diagonal'}
          Клацніть дві вершини, що не лежать на одному ребрі{#if panel.tools.diagonalFirst !== undefined}: перша —
            {vertexName(panel.tools.diagonalFirst)}{/if}.
        {:else if panel.triangleTool !== undefined}
          {panel.triangleTool.hint}
        {:else if panel.picking}
          {panel.pickHint}
        {:else}
          Оберіть зі списку або натисніть «Обирати на моделі».
        {/if}
      </p>
      <Field label="Зі списку" forId={`${ID}-element-list`}>
        <Select
          id={`${ID}-element-list`}
          bind:value={() => panel.selected?.key ?? '', (key: string) => onevent({ kind: 'select', key })}
          options={[{ value: '', label: 'Не вибрано', disabled: true }, ...panel.options]}
        />
      </Field>
      {#if panel.selected !== undefined}
        <div class="actions" role="group" aria-label={`Умова для: ${panel.selected.title}`}>
          {#each panel.selected.relations as { relation, label } (relation)}
            <Button variant="secondary" onclick={() => onevent({ kind: 'relation', relation })}>{label}</Button>
          {/each}
        </div>
      {/if}
    </section>

    <section class="block" aria-labelledby={`${ID}-helpers`}>
      <h3 class="block-title" id={`${ID}-helpers`}>Допоміжні побудови</h3>
      <div class="actions">
        {#each panel.catalog as entry (entry.tool)}
          {#if entry.tool === 'height'}
            <Button variant="secondary" onclick={() => onevent({ kind: 'height' })}>{entry.label}</Button>
          {:else}
            {@const tool = entry.tool}
            <Button
              variant="secondary"
              aria-pressed={panel.tools.tool === tool}
              onclick={() => onevent({ kind: 'tool', tool: panel.tools.tool === tool ? undefined : tool })}
            >
              {entry.label}
            </Button>
          {/if}
        {/each}
      </div>
      {#if panel.triangleTool !== undefined}
        {@const triangle = panel.triangleTool}
        <div class="tool" id={`${ID}-helper-tool`}>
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
          <div class="actions">
            <Button disabled={!triangle.ready} onclick={() => onevent({ kind: 'helper-build' })}>Побудувати</Button>
            <Button variant="secondary" onclick={() => onevent({ kind: 'tool', tool: undefined })}>Скасувати</Button>
          </div>
        </div>
      {/if}
      {#if panel.sphereTool !== undefined}
        {@const sphere = panel.sphereTool}
        <div class="tool" id={`${ID}-sphere-tool`}>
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
              label={sphere.kind === 'generator' && sphere.twoBases ? 'Точка кола нижньої основи' : 'Точка кола основи'}
              forId={`${ID}-diameter-through`}
            >
              <Select
                id={`${ID}-diameter-through`}
                bind:value={() => sphere.through, (through: string) => onevent({ kind: 'sphere-draft', draft: { through } })}
                options={[{ value: '', label: 'Не вибрано', disabled: true }, ...sphere.throughOptions]}
              />
            </Field>
          {/if}
          <p class="hint">{sphere.hint}</p>
          {#if sphere.error !== undefined}
            <p class="error" role="alert">{sphere.error}</p>
          {/if}
          <div class="actions">
            <Button disabled={!sphere.ready} onclick={() => onevent({ kind: 'sphere-build' })}>
              {sphere.editing
                ? 'Зберегти кут'
                : sphere.kind === 'rim'
                  ? 'Поставити точку'
                  : sphere.kind === 'generator'
                    ? 'Побудувати твірну'
                    : 'Побудувати діаметр'}
            </Button>
            <Button variant="secondary" onclick={() => onevent({ kind: 'tool', tool: undefined })}>Скасувати</Button>
          </div>
        </div>
      {/if}
      {#if panel.chordTool !== undefined}
        {@const chord = panel.chordTool}
        <div class="tool" id={`${ID}-chord-tool`}>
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
          <div class="actions">
            <Button disabled={!chord.ready} onclick={() => onevent({ kind: 'chord-build' })}>Побудувати відрізок</Button>
            <Button variant="secondary" onclick={() => onevent({ kind: 'tool', tool: undefined })}>Скасувати</Button>
          </div>
        </div>
      {/if}
      {#if panel.tools.tool === 'point'}
        <div class="tool" id={`${ID}-point-tool`}>
          <Field label={panel.pointField} forId={`${ID}-point-edge`}>
            <Select
              id={`${ID}-point-edge`}
              bind:value={
                () => panel.edgeKey,
                (key: string) =>
                  onevent({
                    kind: 'point-draft',
                    draft: panel.segmentPoints ? { segment: key, reversed: false } : { edge: key.split('-') as never },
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
                  draft: panel.segmentPoints ? { reversed: draft.reversed !== true } : { edge: [draft.edge[1], draft.edge[0]] },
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
          <div class="actions">
            <Button onclick={() => onevent({ kind: 'point-save' })}>
              {draft.editing === undefined ? 'Додати точку' : 'Зберегти точку'}
            </Button>
            <Button variant="secondary" onclick={() => onevent({ kind: 'tool', tool: undefined })}>Скасувати</Button>
          </div>
        </div>
      {/if}
      {#if panel.points.length > 0}
        <ul class="points">
          {#each panel.points as point (point.id)}
            <li class="point" data-point={point.id}>
              <span>{point.title}</span>
              <Button variant="secondary" onclick={() => onevent({ kind: 'point-edit', id: point.id })}>Змінити</Button>
              <Button
                variant="secondary"
                size="icon"
                aria-label={`Видалити точку ${point.title}`}
                onclick={() => onevent({ kind: 'point-remove', id: point.id })}
              >
                ×
              </Button>
            </li>
          {/each}
        </ul>
      {/if}
      {#if panel.helpers.length > 0}
        <ul class="points">
          {#each panel.helpers as helper (helper.id)}
            <li class="point" data-helper={helper.id}>
              <span>
                {helper.title}
                {#if helper.note !== undefined && helper.note !== ''}
                  <span class="note">{helper.note}</span>
                {/if}
              </span>
              {#if helper.editable}
                <Button variant="secondary" onclick={() => onevent({ kind: 'helper-edit', id: helper.id })}>Змінити</Button>
              {/if}
              <Button
                variant="secondary"
                size="icon"
                aria-label={`Видалити побудову «${helper.title}»`}
                onclick={() => onevent({ kind: 'helper-remove', id: helper.id })}
              >
                ×
              </Button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="block" aria-labelledby={`${ID}-numbers`}>
      <h3 class="block-title" id={`${ID}-numbers`}>Положення площини</h3>
      {#if panel.linked !== undefined && 'editing' in panel.linked}
        {@const linked = panel.linked}
        <div class="tool" id={`${ID}-linked`}>
          <SegmentedControl
            legend="Переріз, що редагується"
            name={`${ID}-linked-editing`}
            value={String(linked.editing)}
            options={sections}
            onchange={(value) => onevent({ kind: 'linked-edit', index: value === '1' ? 1 : 0 })}
          />
          <LinkedBaseDiagram diagram={linked.diagram} />
          {#if linked.readout !== undefined}
            <p class="hint" id={`${ID}-linked-readout`}>{linked.readout}</p>
          {/if}
          {#if linked.problem !== undefined}
            <p class="status alert" role="alert">{linked.problem}</p>
          {/if}
          <Checkbox
            id={`${ID}-linked-third`}
            label={linked.names[0] !== '' && linked.names[1] !== ''
              ? `Замикальний переріз через ${linked.names[0]}${linked.names[0]}₁ і ${linked.names[1]}${linked.names[1]}₁`
              : 'Замикальний переріз через дві інші твірні'}
            bind:checked={() => linked.third, (on: boolean) => onevent({ kind: 'linked-third', on })}
          />
          <div class="actions">
            <Button variant="secondary" onclick={() => onevent({ kind: 'linked-remove' })}>Прибрати другий переріз</Button>
          </div>
        </div>
      {:else if panel.linked !== undefined && 'canAdd' in panel.linked && panel.linked.canAdd}
        <div class="actions">
          <Button variant="secondary" onclick={() => onevent({ kind: 'linked-add' })}>Додати переріз через ту саму твірну</Button>
        </div>
      {/if}
      {#each panel.numbers as number (number.key)}
        {@const lockId = `${ID}-${number.key}-lock`}
        <NumberField
          id={`${ID}-${number.key}`}
          label={number.label}
          bind:text={() => number.text, (text) => onevent({ kind: 'number', key: number.key, text })}
          value={number.value}
          range={{ ...number.limits, increment: 5 }}
          suffix={number.suffix}
          error={number.error}
          disabled={number.lock !== undefined}
          describedBy={number.lock === undefined ? undefined : lockId}
          sectionTone={panel.second === undefined ? undefined : 0}
        />
        {#if number.lock !== undefined}
          <p class="hint" id={lockId}>{number.lock}</p>
        {/if}
      {/each}
      {#if panel.second !== undefined}
        <NumberField
          id={`${ID}-second`}
          label={panel.second.label}
          bind:text={() => panel.second?.text ?? '', (text) => onevent({ kind: 'number', key: 'second', text })}
          value={panel.second.value}
          range={{ ...panel.second.limits, increment: 5 }}
          suffix={panel.second.suffix}
          error={panel.second.error}
          sectionTone={1}
        />
        <p class="hint">Другий переріз паралельний першому й має власне положення; умови першого на нього не переносяться.</p>
        {#if panel.second.coincident !== undefined}
          <p class="status alert" role="alert">{panel.second.coincident}</p>
        {/if}
        <div class="actions">
          <Button variant="secondary" onclick={() => onevent({ kind: 'remove-second' })}>Прибрати другий переріз</Button>
        </div>
      {:else}
        <div class="actions">
          <Button variant="secondary" disabled={!panel.canAddSecond} onclick={() => onevent({ kind: 'add-second' })}>
            Додати паралельний переріз
          </Button>
        </div>
      {/if}
    </section>

    <div class="actions">
      {#if panel.picking}
        <Button variant="secondary" onclick={() => onevent({ kind: 'picking', on: false })}>Готово</Button>
      {:else}
        <Button variant="secondary" onclick={() => onevent({ kind: 'picking', on: true })}>Обирати на моделі</Button>
      {/if}
      <Button variant="secondary" onclick={() => onevent({ kind: 'remove-section' })}>Прибрати переріз</Button>
    </div>
  {/if}
</div>

<style>
  .builder {
    display: grid;
    gap: var(--space-3);
  }

  .block {
    display: grid;
    gap: var(--space-2);
    padding-top: var(--space-3);
    border-top: 1px solid var(--color-border);
  }

  .block-title {
    margin: 0;
    color: var(--color-text-dim);
    font-family: var(--font-heading);
    font-size: var(--text-small);
    font-weight: 400;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }

  .status {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-small);
  }

  .status.alert,
  .error {
    color: var(--color-error);
  }

  .error {
    flex-basis: 100%;
    margin: 0;
    font-size: var(--text-small);
  }

  .conditions,
  .points {
    display: grid;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .condition,
  .point {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    font-size: var(--text-small);
    background: var(--color-surface-raised);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-input);
  }

  .condition.conflicting {
    border-color: var(--color-error);
  }

  .condition-title,
  .point > span {
    flex: 1 1 10rem;
    min-width: 0;
  }

  .condition-controls,
  .orientation {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .condition-controls {
    margin-left: auto;
  }

  .trace-edge {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .trace-edge label {
    white-space: nowrap;
  }

  .note {
    display: block;
    color: var(--color-text-muted);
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

  .tool {
    display: grid;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-input);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
</style>
