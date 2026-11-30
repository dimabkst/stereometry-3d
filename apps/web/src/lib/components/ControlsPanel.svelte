<script lang="ts">
import { tick, untrack } from 'svelte';
import { formatSteppedDecimal } from '../decimal.ts';
import { formatPhysical, shownText, storedText } from '../model/connectorScale.ts';
import {
  alignedTrapezoidShift,
  isScaledConnectorKey,
  type ParameterChoices,
  type ParameterErrors,
  type ParameterKey,
  type ParameterTexts,
  type ParameterValues,
  type TrapezoidAlignment,
} from '../model/parameters.ts';
import type { BuilderEvent, BuilderPanel } from '../model/planeBuilderView.ts';
import type { TiltMode, TiltSolid } from '../model/tilt.ts';
import {
  type ActionField,
  type NoteField,
  type NumericField,
  type PanelAction,
  type ParameterField,
  type ParameterSection as Section,
  type ShapePanel,
  sectionNumberFields,
  type TiltGroup,
  type TrapezoidGroup,
  trapezoidKindName,
} from '../shapes.ts';
import BuilderEditor from './BuilderEditor.svelte';
import Button from './Button.svelte';
import Checkbox from './Checkbox.svelte';
import Field from './Field.svelte';
import FieldDisclosure from './FieldDisclosure.svelte';
import HelpToggle from './HelpToggle.svelte';
import NumberField from './NumberField.svelte';
import ParameterSection from './ParameterSection.svelte';
import PlaneBuilder from './PlaneBuilder.svelte';
import SectionBar from './SectionBar.svelte';
import SegmentedControl from './SegmentedControl.svelte';
import Select from './Select.svelte';

let {
  panel,
  texts = $bindable(),
  choices = $bindable(),
  values,
  errors,
  canReset,
  onreset,
  ontiltmode,
  pinsReady,
  trialReady,
  onaction,
  onroundedit,
  onactivefield,
  oncancelpending,
  onbuilder,
}: {
  panel: ShapePanel;
  texts: ParameterTexts;
  choices: ParameterChoices;
  values: ParameterValues;
  errors: ParameterErrors;
  /** Whether "Скинути параметри фігури" would change anything, an invalid draft of the shape's fields included. */
  canReset: boolean;
  onreset: () => void;
  /** Asks to enter the solid's displacement in the given mode; the page converts the values without changing the solid. */
  ontiltmode: (solid: TiltSolid, mode: TiltMode) => void;
  /** Whether the current model's dowels can be downloaded now. */
  pinsReady: boolean;
  /** Whether the current model's trial joint can be downloaded now. */
  trialReady: boolean;
  onaction: (action: PanelAction) => void;
  /** Called before a round connector's field changes by hand, while its other values are still as shown. */
  onroundedit: () => void;
  /** The control being hovered, or else focused, by its field's key; undefined for none. */
  onactivefield?: ((key: string | undefined) => void) | undefined;
  oncancelpending?: (() => void) | undefined;
  /** The cube's section builder's requests. */
  onbuilder?: ((event: BuilderEvent) => void) | undefined;
} = $props();

// The control in use: hovered, or else focused. A diagram and the preview show what it changes.
let hoveredField = $state<string>();
let focusedField = $state<string>();
const activeField = $derived(hoveredField ?? focusedField);
$effect(() => {
  onactivefield?.(activeField);
});

// Followed on the panel as a whole, either screen: which control the pointer is over, and which has the focus, by its field's
// slot.
$effect(() => {
  const element = panelElement;
  if (element === undefined) return;
  // Removing a focused field while the panel updates fires its focusout within that update, where no state may change: every
  // change waits for the update to finish.
  const later = (change: () => void) => queueMicrotask(change);
  const listeners: [string, (event: Event) => void][] = [
    ['focusin', (event) => later(() => (focusedField = fieldKeyOf(event.target)))],
    [
      'focusout',
      (event) => {
        if (fieldKeyOf((event as FocusEvent).relatedTarget) === undefined) later(() => (focusedField = undefined));
      },
    ],
    ['pointerover', (event) => later(() => (hoveredField = fieldKeyOf(event.target)))],
    ['pointerleave', () => later(() => (hoveredField = undefined))],
  ];
  for (const [type, listener] of listeners) element.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of listeners) element.removeEventListener(type, listener);
  };
});

const fieldKeyOf = (target: EventTarget | null) =>
  target instanceof Element ? (target.closest('[data-field-key]') as HTMLElement | null)?.dataset.fieldKey : undefined;

// Per group: every group starts collapsed, and one opened stays open while its figure is edited and its model rebuilt. Its
// fields keep their values while collapsed.
let openSections = $state<Record<string, boolean>>({});

// The same for the collapsed further fields within a group.
let openDisclosures = $state<Record<string, boolean>>({});

/** A figure chosen, also one chosen before: its parameters' screen, all its groups collapsed, their values and choices kept. */
export function collapseGroups(): void {
  openSections = {};
  openDisclosures = {};
  screen = 'figure';
  leftFigure = 0;
}

/**
 * What is being typed into a field shown in millimetres, while it differs from how the stored value is shown, such as
 * "2,0" for 2 mm or a partial "2,". The stored text holds the converted value, so the model follows every keystroke;
 * the draft only keeps the entry as typed until it loses focus.
 */
let drafts = $state<Partial<Record<ParameterKey, string>>>({});

function enterMillimetres(field: NumericField, typed: string, unit: number) {
  const { key } = field;
  if (!isScaledConnectorKey(key)) return;
  if (field.editsRoundConnector) onroundedit();
  texts[key] = storedText(typed, unit);
  if (shownText(texts[key], unit) === typed) delete drafts[key];
  else drafts[key] = typed;
}

const hasError = (section: Section) =>
  sectionNumberFields(section).some((field) => errors[field.key] !== undefined) ||
  section.fields.some((field) => field.type === 'note' && field.tone === 'alert');

/**
 * Opens the screen and the group of the field, which may have been collapsed after the error appeared, and moves focus to it.
 */
export async function focusField(key: ParameterKey): Promise<void> {
  const sections = panel.type === 'parameters' ? panel.sections : [];
  const owner = sections.find((section) => sectionNumberFields(section).some((field) => field.key === key));
  if (owner?.ownScreen === true) await toSection();
  else await toFigure();
  if (owner !== undefined && owner.ownScreen !== true) openSections[owner.key] = true;
  const disclosure = owner?.fields.find(
    (field) => field.type === 'disclosure' && field.fields.some((inner) => inner.type === 'number' && inner.key === key),
  );
  if (disclosure !== undefined) openDisclosures[disclosure.key] = true;
  await tick();
  document.getElementById(key)?.focus();
}

/**
 * Opens a group and brings one of its fields into view with focus on its first control: the way from a problem said beside the
 * preview to the controls that correct it, on the user's request alone.
 */
export async function revealField(sectionKey: string, fieldKey: string): Promise<void> {
  if (sectionKey === sectionGroup?.key) await toSection();
  else {
    await toFigure();
    openSections[sectionKey] = true;
  }
  await tick();
  const slot = panelElement?.querySelector<HTMLElement>(`[data-field-key="${CSS.escape(fieldKey)}"]`);
  slot?.scrollIntoView({ block: 'center' });
  slot?.querySelector<HTMLElement>('select, input, button, textarea, [tabindex]')?.focus({ preventScroll: true });
}

/** The section builder's panel and its group, for solids that have one. */
const builderSlot = $derived.by((): { readonly sectionKey: string; readonly builder: BuilderPanel } | undefined => {
  if (panel.type !== 'parameters') return undefined;
  for (const section of panel.sections)
    for (const field of section.fields)
      if (field.type === 'plane-builder') return { sectionKey: section.key, builder: field.panel };
  return undefined;
});

/** The auxiliary construction's editor, in place of the overview while one is open. */
const editing = $derived.by(() => {
  const slot = builderSlot;
  if (slot === undefined || !slot.builder.active || slot.builder.editor === undefined) return undefined;
  return { builder: slot.builder, editor: slot.builder.editor };
});

type BarAction = { readonly label: string; readonly run: () => void };

/**
 * The section's own actions while its group is open or its construction's editor is: the picking's switch and the removal, kept
 * in the bar above the scrolling so that neither moves as the group grows.
 */
type SectionBarState = {
  readonly sectionKey: string;
  readonly main: BarAction;
  readonly remove: BarAction | undefined;
  /** «Готово» while the picking is on, which leaving for the figure's parameters does first. */
  readonly finish: (() => void) | undefined;
};

const sectionBar = $derived.by((): SectionBarState | undefined => {
  const section = sectionGroup;
  if (section === undefined) return undefined;
  {
    const builder = builderSlot?.sectionKey === section.key ? builderSlot.builder : undefined;
    if (builder?.active === true) {
      const on = !builder.picking;
      const run = () => onbuilder?.({ kind: 'picking', on });
      return {
        sectionKey: section.key,
        main: { label: on ? 'Обирати на моделі' : 'Готово', run },
        remove: { label: 'Прибрати переріз', run: () => onbuilder?.({ kind: 'remove-section' }) },
        finish: on ? undefined : run,
      };
    }
    const actions = section.fields.filter((field): field is ActionField => field.type === 'action');
    const main = actions.find((field) => field.sectionBar === 'main');
    const remove = actions.find((field) => field.sectionBar === 'remove');
    if (main !== undefined) {
      const run = () => onaction(main.action);
      return {
        sectionKey: section.key,
        main: { label: main.label, run },
        remove: remove === undefined ? undefined : { label: remove.label, run: () => onaction(remove.action) },
        finish: main.action === 'edit-done' ? run : undefined,
      };
    }
  }
  return undefined;
});

let panelElement = $state<HTMLElement>();
let figureElement = $state<HTMLElement>();
let scrollElement = $state<HTMLElement>();

/**
 * The sidebar's screen: the figure's parameters, or its section on a screen of its own. Navigation alone: entering the section's
 * screen changes no picking; leaving it ends the picking, as «Готово» does, so that no tap on the model edits a section unseen.
 */
let screen = $state<'figure' | 'section'>('figure');
/** The figure's screen's scroll as it was left, to come back to. */
let leftFigure = 0;

/** The section's group, shown on its own screen: the builder's, or the ball's. */
const sectionGroup = $derived(
  panel.type === 'parameters' ? panel.sections.find((section) => section.ownScreen === true) : undefined,
);

/** Whether the figure has a section now, and so the section's screen something to show. */
const sectionExists = $derived(
  sectionGroup !== undefined &&
    ((builderSlot?.sectionKey === sectionGroup.key && builderSlot.builder.active) ||
      sectionGroup.fields.some((field) => field.type === 'action' && field.sectionBar !== undefined)),
);

/** How a section is added where there is none: the builder's start, or the ball's own action. */
function addSection(): void {
  const group = sectionGroup;
  if (group === undefined) return;
  if (builderSlot?.sectionKey === group.key) onbuilder?.({ kind: 'start' });
  else {
    const add = group.fields.find((field): field is ActionField => field.type === 'action' && field.action === 'add-section');
    if (add !== undefined) onaction(add.action);
  }
  // The section, made, opens on its screen, in its picking on the model, which adding it starts.
  void toSection();
}

let sectionTitle = $state<HTMLElement>();

/** The section's screen, from the figure's: the figure's scroll kept for the way back; the picking left as it is. */
async function toSection(): Promise<void> {
  if (screen === 'section') {
    await toOverview();
    return;
  }
  leftFigure = figureElement?.scrollTop ?? 0;
  screen = 'section';
  await tick();
  if (panelElement !== undefined && panelElement.getBoundingClientRect().top < 0) panelElement.scrollIntoView({ block: 'start' });
  sectionTitle?.focus({ preventScroll: true });
}

// Its section removed, its screen goes; the figure's parameters come back.
let hadSection = untrack(() => sectionExists);
$effect.pre(() => {
  const now = sectionExists;
  untrack(() => {
    if (hadSection && !now && screen === 'section') void toFigure();
    hadSection = now;
  });
});

/** Where the overview was when an editor took its place: its scroll, the page's, and the control that opened the editor. */
let leftOverview: { readonly top: number; readonly page: number; readonly opener: HTMLElement | undefined } | undefined;

// Opening an editor remembers the overview; closing it brings the overview back as it was. The overview stays mounted, only
// hidden, so that its groups and fields keep their own state meanwhile.
$effect.pre(() => {
  const open = editing !== undefined;
  untrack(() => {
    if (open && leftOverview === undefined) {
      const active = document.activeElement;
      leftOverview = {
        top: scrollElement?.scrollTop ?? 0,
        page: window.scrollY,
        opener: active instanceof HTMLElement && scrollElement?.contains(active) ? active : undefined,
      };
      // In one column the page scrolls: the editor starts in view, below the section's bar.
      void tick().then(() => {
        if (panelElement !== undefined && panelElement.getBoundingClientRect().top < 0)
          panelElement.scrollIntoView({ block: 'start' });
      });
    } else if (!open && leftOverview !== undefined) {
      const left = leftOverview;
      leftOverview = undefined;
      void tick().then(() => {
        if (scrollElement !== undefined) scrollElement.scrollTop = left.top;
        window.scrollTo({ top: left.page });
        if (left.opener?.isConnected === true) left.opener.focus({ preventScroll: true });
      });
    }
  });
});

/**
 * Back to the overview from an editor, the construction's draft kept, before a field of the overview is shown: from a circle
 * point's editor first to the construction it was opened from, then from that.
 */
async function toOverview(): Promise<void> {
  for (let step = 0; step < 2 && editing !== undefined; step += 1) {
    onbuilder?.({ kind: 'editor-back' });
    await tick();
  }
}

let titleElement = $state<HTMLElement>();

/**
 * «← Параметри фігури»: the picking ended as «Готово» ends it, an editor's draft kept, and the figure's own parameters shown as
 * they were left. The section, its conditions, constructions and drafts stay; its entry reopens its screen on them.
 */
async function toFigure(): Promise<void> {
  if (screen === 'figure') return;
  // The section's overview is not coming back: an editor closed on the way leaves no scroll of it to restore.
  leftOverview = undefined;
  sectionBar?.finish?.();
  await tick();
  await toOverview();
  leftOverview = undefined;
  screen = 'figure';
  await tick();
  if (figureElement !== undefined) figureElement.scrollTop = leftFigure;
  if (panelElement !== undefined && panelElement.getBoundingClientRect().top < 0) panelElement.scrollIntoView({ block: 'start' });
  titleElement?.focus({ preventScroll: true });
}

/** Centred when every offset is zero, moved otherwise; undefined while any is not valid, in either input mode. */
function offsetState(group: TiltGroup): 'centred' | 'moved' | undefined {
  const positions = group.offsetKeys.map((key) => values[key]);
  if (positions.some((value) => value === undefined)) return undefined;
  return positions.every((value) => value === 0) ? 'centred' : 'moved';
}

const tiltOf = (section: Section) => section.fields.find((field): field is TiltGroup => field.type === 'tilt');

function removeTilt(group: TiltGroup) {
  for (const [key, text] of group.centredTexts) texts[key] = text;
}

const tiltModes = (group: TiltGroup) =>
  (['offset', 'angle'] as const).map((mode) => ({ value: mode, label: group.modeLabels[mode] }));

function alignSideB(group: TrapezoidGroup, alignment: TrapezoidAlignment) {
  const [side, , shift] = group.fields;
  const sideRatio = values[side.key];
  if (alignment === 'centre' || sideRatio !== undefined) {
    texts[shift.key] = formatSteppedDecimal(alignedTrapezoidShift(sideRatio ?? 1, alignment));
  }
}

const alignments: readonly { readonly alignment: TrapezoidAlignment; readonly label: string }[] = [
  { alignment: 'left', label: 'Вирівняти зліва' },
  { alignment: 'centre', label: 'По центру' },
  { alignment: 'right', label: 'Вирівняти справа' },
];
</script>

{#snippet numberField(field: NumericField)}
  {#if field.unit === undefined}
    <NumberField
      id={field.key}
      label={field.label}
      bind:text={
        () => texts[field.key],
        (typed) => {
          if (field.editsRoundConnector) onroundedit();
          texts[field.key] = typed;
        }
      }
      value={values[field.key]}
      range={field.range}
      suffix={field.suffix}
      error={errors[field.key]}
      disabled={field.disabled}
      describedBy={field.describedBy}
      sectionTone={field.sectionTone}
    />
  {:else}
    {@const unit = field.unit}
    {@const value = values[field.key]}
    <!-- The value generated, which may differ from the stored one when the model no longer leaves room for that. -->
    <NumberField
      id={field.key}
      label={field.label}
      bind:text={
        () => drafts[field.key] ?? (value === undefined ? shownText(texts[field.key], unit) : formatPhysical(value, unit)),
        (typed) => enterMillimetres(field, typed, unit)
      }
      value={value === undefined ? undefined : Number((value * unit).toFixed(9))}
      range={field.range}
      suffix={field.suffix}
      error={errors[field.key]}
      onentryblur={() => delete drafts[field.key]}
      sectionTone={field.sectionTone}
    />
  {/if}
{/snippet}

{#snippet noteView(field: NoteField)}
  <p
    class={['group-status', field.tone === 'alert' && 'alert']}
    id={field.key}
    role={field.tone === 'alert' ? 'alert' : field.tone === 'status' ? 'status' : undefined}
  >
    {field.text}
  </p>
{/snippet}

{#snippet actionView(field: ActionField)}
  <div class="group-actions">
    <Button
      variant="secondary"
      disabled={field.disabled === true ||
        (field.action === 'download-pins' && !pinsReady) ||
        (field.action === 'download-trial' && !trialReady)}
      onclick={() => onaction(field.action)}
    >
      {field.label}
    </Button>
  </div>
{/snippet}

{#snippet fieldView(field: ParameterField, state: 'centred' | 'moved' | undefined)}
  <div class="field-slot" data-field-key={field.key}>
  {#if field.type === 'plane-builder'}
    <PlaneBuilder panel={field.panel} onevent={(event) => onbuilder?.(event)} />
  {:else if field.type === 'choice'}
    <Field label={field.label} forId={field.key}>
      <Select id={field.key} bind:value={choices[field.key]} options={field.options} />
    </Field>
  {:else if field.type === 'note'}
    {@render noteView(field)}
  {:else if field.type === 'action'}
    {@render actionView(field)}
  {:else if field.type === 'disclosure'}
    {@const disclosureKey = field.key}
    <FieldDisclosure
      id={`${field.key}-fields`}
      label={field.label}
      bind:open={() => openDisclosures[disclosureKey] ?? false, (open) => (openDisclosures[disclosureKey] = open)}
    >
      {#each field.fields as inner (inner.key)}
        <div class="field-slot" data-field-key={inner.key}>
        {#if inner.type === 'choice'}
          <Field label={inner.label} forId={inner.key}>
            <Select id={inner.key} bind:value={choices[inner.key]} options={inner.options} />
          </Field>
        {:else if inner.type === 'note'}
          {@render noteView(inner)}
        {:else if inner.type === 'action'}
          {@render actionView(inner)}
        {:else}
          {@render numberField(inner)}
        {/if}
        </div>
      {/each}
    </FieldDisclosure>
  {:else if field.type === 'toggle'}
    <Checkbox
      id={field.key}
      label={field.label}
      bind:checked={choices[field.key]}
      disabled={field.disabled}
      describedBy={field.describedBy}
    />
  {:else if field.type === 'tilt'}
    <SegmentedControl
      legend="Спосіб задання"
      name={`${field.key}-mode`}
      value={field.mode}
      options={tiltModes(field)}
      disabled={!field.canSwitch}
      describedBy={field.canSwitch ? undefined : `${field.key}-mode-note`}
      onchange={(mode) => ontiltmode(field.solid, mode)}
    />
    {#if !field.canSwitch}
      <p class="group-status" id={`${field.key}-mode-note`}>
        Перемкнути спосіб можна, коли висоту й поля нижче задано правильно.
      </p>
    {/if}
    {#each field.fields as tiltField (tiltField.key)}
      {@render numberField(tiltField)}
    {/each}
    <div class="group-actions">
      <!-- Also enabled while a value is invalid: resetting is a way to correct it. -->
      <Button variant="secondary" disabled={state === 'centred'} onclick={() => removeTilt(field)}>
        {field.resetLabel}
      </Button>
    </div>
  {:else if field.type === 'trapezoid'}
    {@const sideRatio = values[field.fields[0].key]}
    {@const kindName = trapezoidKindName(sideRatio, values[field.fields[2].key])}
    {#each field.fields as trapezoidField (trapezoidField.key)}
      {@render numberField(trapezoidField)}
    {/each}
    <div class="group-actions" role="group" aria-label="Вирівнювання сторони CD">
      {#each alignments as { alignment, label } (alignment)}
        <Button
          variant="secondary"
          disabled={alignment !== 'centre' && sideRatio === undefined}
          onclick={() => alignSideB(field, alignment)}
        >
          {label}
        </Button>
      {/each}
    </div>
    <p class="group-status" aria-live="polite">{#if kindName !== undefined}Зараз: {kindName}{/if}</p>
  {:else}
    {@render numberField(field)}
  {/if}
  </div>
{/snippet}

{#snippet sectionEntry(section: Section)}
  <!-- The section on a screen of its own: here only its entry, or the way to add one. -->
  <div class="section-entry" data-field-key={section.key}>
    {#if sectionExists}
      <button type="button" class="entry-button" data-section-status onclick={() => toSection()}>
        <span class="entry-title">{section.title}</span>
        {#if hasError(section)}
          <span class="entry-flag error">помилка</span>
        {:else if section.status !== undefined}
          <span class={['entry-flag', section.status.highlighted && 'highlighted']}>{section.status.text}</span>
        {/if}
        <svg class="entry-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
      </button>
    {:else}
      <span class="entry-title" data-section-status>{section.title} <span class="entry-flag">немає</span></span>
      <Button variant="secondary" onclick={addSection}>Додати переріз</Button>
    {/if}
  </div>
{/snippet}

<aside class="controls-panel" aria-label="Налаштування моделі" bind:this={panelElement}>
  {#if screen === 'section' && sectionBar !== undefined}
    {@const bar = sectionBar}
    <div class="bar-slot"><SectionBar main={bar.main} remove={bar.remove} back={() => toFigure()} /></div>
  {/if}
  <!-- The figure's parameters: kept while the section's screen is shown, hidden, so that its groups and scroll stay as left. -->
  <div class="controls-scroll" data-screen="figure" hidden={screen !== 'figure'} bind:this={figureElement}>
  <!-- Stays in view while the form scrolls, so the reset is one click away at any field. -->
  <div class="panel-header">
    <h2 class="panel-title" tabindex="-1" bind:this={titleElement}>Параметри фігури</h2>
    <!-- Solids with fixed proportions have nothing of their own to reset; the shared print size is never reset. -->
    {#if panel.type === 'parameters'}
      <Button variant="secondary" disabled={!canReset} aria-label="Скинути параметри фігури" onclick={onreset}>
        Скинути
      </Button>
    {/if}
  </div>
  <div class="panel-body">
  {#if panel.type === 'fixed'}
    <p class="note">{panel.note}</p>
  {:else}
    {#if panel.note !== undefined}<p class="note">{panel.note}</p>{/if}
    {#if panel.help !== undefined}<HelpToggle id="reference-help" help={panel.help} />{/if}
    <div class="sections">
      {#each panel.sections as section (section.key)}
        {#if section.ownScreen === true}
          {@render sectionEntry(section)}
        {:else}
        {@const tilt = tiltOf(section)}
        {@const state = tilt === undefined ? undefined : offsetState(tilt)}
        <!-- The panel is rebuilt with every value, as the inclination's range follows the height. Reading only these
             unchanged primitives keeps the binding from re-applying a stale state before the element's toggle event
             has recorded a click on the summary. -->
        {@const sectionKey = section.key}
        <ParameterSection
          title={section.title}
          bind:open={() => openSections[sectionKey] ?? false, (open) => (openSections[sectionKey] = open)}
          status={section.status?.text ?? (tilt === undefined || state === undefined ? undefined : tilt.status[state])}
          highlighted={section.status?.highlighted ?? state === 'moved'}
          invalid={hasError(section)}
        >
          {#each section.fields as field (field.key)}
            {@render fieldView(field, state)}
          {/each}
          {#if section.help !== undefined}
            <HelpToggle id={`${section.key}-help`} help={section.help} />
          {/if}
        </ParameterSection>
        {/if}
      {/each}
    </div>
  {/if}
  </div>
  </div>
  <!-- The section's own screen: its settings alone, one scrolling area under the section's bar; an auxiliary construction's
       editor takes its place while one is open. -->
  {#if screen === 'section' && sectionGroup !== undefined}
    {@const group = sectionGroup}
    <div class="controls-scroll" data-screen="section" hidden={editing !== undefined} bind:this={scrollElement}>
      <div class="panel-header" data-section-status>
        <h2 class="panel-title" tabindex="-1" bind:this={sectionTitle}>{group.title}</h2>
        {#if hasError(group)}
          <span class="entry-flag error">помилка</span>
        {:else if group.status !== undefined}
          <span class={['entry-flag', group.status.highlighted && 'highlighted']}>{group.status.text}</span>
        {/if}
      </div>
      <div class="panel-body section-screen">
        {#each group.fields.filter((field) => field.type !== 'action' || field.sectionBar === undefined) as field (field.key)}
          {@render fieldView(field, undefined)}
        {/each}
        {#if group.help !== undefined}
          <HelpToggle id={`${group.key}-help`} help={group.help} />
        {/if}
      </div>
    </div>
    {#if editing !== undefined}
      <BuilderEditor panel={editing.builder} editor={editing.editor} onevent={(event) => onbuilder?.(event)} />
    {/if}
  {/if}
</aside>

<style>
  /*
   * The outline follows the content up to the height the page allows. The vertical padding equals the corner radius,
   * so a scrollbar of the inner element runs along the straight part of the border and its ends stay inside the
   * rounded outline. `clip`, unlike `hidden`, does not make the panel a scroll container.
   */
  .controls-panel {
    --panel-gutter: var(--space-6);
    display: flex;
    flex-direction: column;
    align-self: start;
    min-width: 0;
    min-height: 0;
    max-height: 100%;
    padding-block: var(--radius-card);
    overflow: clip;
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-card);
  }

  /*
   * Scrolls only where the page asks for it with --controls-overflow-y: auto, in the two-column layout. Elsewhere it
   * is no scroll container at all, so a touch gesture that starts on the controls scrolls the page. The small bottom
   * padding keeps the focus outline of the last control clear of the clipping edge; at the top, the header is first.
   */
  .controls-scroll {
    --panel-header-height: 3.75rem;
    min-height: 0;
    padding: 0 var(--panel-gutter) var(--space-1);
    overflow-y: var(--controls-overflow-y, visible);
    scrollbar-gutter: stable;
  }

  /*
   * Above the scrolling, so it stays in place in two columns; in one column, where the page scrolls, it sticks to the top of the
   * screen while the sidebar passes under it.
   */
  .bar-slot {
    position: sticky;
    z-index: 2;
    top: 0;
    flex: none;
    background: var(--color-surface);
  }

  .note {
    margin: 0;
    padding-block: var(--space-4) var(--space-2);
    border-top: 1px solid var(--color-border);
    color: var(--color-text-muted);
    font-size: var(--text-small);
    line-height: 1.5;
  }

  /*
   * Spans the side padding as well, and sticks at the very top edge, so that controls scrolled beneath it, focus outlines
   * included, are covered entirely, and a click there reaches the header rather than them. One row high, the title wrapping
   * rather than the button, so that its height is known below.
   */
  .panel-header {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    min-height: var(--panel-header-height);
    margin-inline: calc(-1 * var(--panel-gutter));
    padding: var(--space-2) var(--panel-gutter);
    background: var(--color-surface);
  }

  /*
   * A control reached by keyboard is scrolled into view below the header, its focus outline clear of it, whether the sidebar
   * scrolls or, in one column, the page.
   */
  .panel-body :global(*) {
    scroll-margin-top: calc(var(--panel-header-height) + var(--space-2));
  }

  .panel-title {
    min-width: 0;
    margin: 0;
    font-size: var(--text-small);
    color: var(--color-text-dim);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .sections {
    border-bottom: 1px solid var(--color-border);
  }

  /* The section's entry among the groups: a group's row, which opens a screen rather than unfolding. */
  .section-entry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-3);
    min-height: 48px;
    padding-block: var(--space-2);
    border-top: 1px solid var(--color-border);
    font-family: var(--font-heading);
    font-size: var(--text-small);
    font-variant-ligatures: none;
  }

  .entry-button {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-3);
    min-height: 44px;
    padding: 0;
    color: var(--color-text);
    background: none;
    border: 0;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .entry-title {
    flex: 1;
    min-width: 0;
  }

  .entry-flag {
    color: var(--color-text-dim);
    font-family: var(--font-heading);
    font-size: var(--text-tiny);
    font-variant-ligatures: none;
  }

  .entry-flag.highlighted {
    color: var(--color-accent);
  }

  .entry-flag.error {
    color: var(--color-error);
  }

  .entry-chevron {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: var(--color-text-dim);
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.75;
  }

  .entry-button:hover .entry-chevron {
    stroke: var(--color-text);
  }

  /* The section's settings as a group's body lays them out, on their own screen. */
  .section-screen {
    display: grid;
    gap: var(--space-4);
    padding-bottom: var(--space-6);
  }

  /* A field's own markup takes its place in the group's layout; the slot only names the field for hover and focus. */
  .field-slot {
    display: contents;
  }

  .group-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }


  .group-status {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }

  .group-status.alert {
    color: var(--color-error);
  }

  @media (max-width: 420px) {
    .controls-panel {
      --panel-gutter: var(--space-4);
    }
  }
</style>
