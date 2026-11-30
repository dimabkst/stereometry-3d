<script lang="ts">
import { parseDecimal } from '../decimal.ts';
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
const step = (text: string, direction: 1 | -1) => {
  const value = parseDecimal(text);
  if (value === undefined) return undefined;
  // A whole 1 up or down from the value as typed, fractions kept, as the earlier ratio fields stepped; never below 0.
  const next = value + direction;
  return next < 0 ? undefined : next;
};
const sections = [
  { value: '0', label: 'Перший' },
  { value: '1', label: 'Другий' },
];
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
    <!-- While a construction's editor is open, its notice is said there, beside the form it concerns. -->
    {#if panel.notice !== undefined && panel.editor === undefined}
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
        {panel.picking ? panel.pickHint : 'Оберіть зі списку або натисніть «Обирати на моделі».'}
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
            <Button variant="secondary" onclick={() => onevent({ kind: 'tool', tool })}>{entry.label}</Button>
          {/if}
        {/each}
      </div>
      {#if panel.draft !== undefined}
        {@const draft = panel.draft}
        <div class="row draft" data-draft={draft.tool}>
          <span class="row-text">
            Незавершено: {draft.title}{#if draft.editing !== undefined}, {draft.editing}{/if}
          </span>
          <span class="row-actions">
            <Button variant="secondary" onclick={() => onevent({ kind: 'draft-resume' })}>Продовжити</Button>
            <Button
              variant="secondary"
              size="icon"
              aria-label={`Відкинути незавершену побудову «${draft.title}»`}
              onclick={() => onevent({ kind: 'draft-discard' })}
            >
              ×
            </Button>
          </span>
        </div>
      {/if}
      {#if panel.points.length > 0 || panel.helpers.length > 0}
        <ul class="rows" aria-label="Побудовані елементи">
          {#each panel.points as point (point.id)}
            <li class="row" data-point={point.id}>
              <span class="row-text"><span class="row-name">{point.name}</span> {point.summary}</span>
              <span class="row-actions">
                <Button variant="secondary" onclick={() => onevent({ kind: 'point-edit', id: point.id })}>Змінити</Button>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label={`Видалити точку ${point.title}`}
                  onclick={() => onevent({ kind: 'point-remove', id: point.id })}
                >
                  ×
                </Button>
              </span>
            </li>
          {/each}
          {#each panel.helpers as helper (helper.id)}
            <li class="row" data-helper={helper.id}>
              <span class="row-text">
                {helper.title}
                {#if helper.note !== undefined && helper.note !== ''}
                  <span class="note">{helper.note}</span>
                {/if}
              </span>
              <span class="row-actions">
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
              </span>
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
  .rows {
    display: grid;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .condition,
  .row {
    padding: var(--space-2) var(--space-3);
    font-size: var(--text-small);
    background: var(--color-surface-raised);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-input);
  }

  .condition {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  /* One line per element where it fits: its text beside its two buttons, the text wrapping rather than the buttons. */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--space-2);
  }

  .condition.conflicting {
    border-color: var(--color-error);
  }

  .condition-title {
    flex: 1 1 10rem;
    min-width: 0;
  }

  .row-text {
    overflow-wrap: break-word;
  }

  .row-name {
    font-family: var(--font-heading);
    font-variant-ligatures: none;
  }

  /* A construction left unfinished: a dashed outline, as the plane drawn while it is not the section yet; its wider buttons
     below its text. */
  .row.draft {
    grid-template-columns: minmax(0, 1fr);
    border-style: dashed;
  }

  .row-actions {
    display: flex;
    gap: var(--space-2);
  }

  .condition-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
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
