<script lang="ts">
import type { BoxLikeShape, GeneratedModel, VertexLabel } from '@stereometry-3d/engine';
import { vertexName } from '../model/box.ts';
import {
  type ConstructionDraft,
  type ConstructionPick,
  type ConstructionView,
  constructionGeometry,
} from '../model/constructionView.ts';
import { type ModelState, visibleArtifacts } from '../model/modelState.ts';
import type { Theme } from '../model/theme.ts';
import { formatSize } from '../shapes.ts';
import Button from './Button.svelte';
import ModelViewer from './ModelViewer.svelte';
import ProblemPanel, { type Problem } from './ProblemPanel.svelte';
import StatusBadge from './StatusBadge.svelte';

let {
  shapeName,
  model,
  separated,
  problems,
  consequence,
  construction,
  onconstructionpick,

  theme,
}: {
  shapeName: string;
  model: ModelState;
  /**
   * The switch that shows the parts of a section moved apart; the model and its print file stay the same. It selects
   * between the previews of the shown model only, which has none to select from without a section.
   */
  separated: boolean;
  /** The fields that keep the model from updating, in panel order. */
  /** Every current problem, in the panel over the preview's corner; see `ProblemPanel`. */
  problems: readonly Problem[];
  consequence: string | undefined;
  /**
   * The construction being edited, or one that gives no section: the assembled solid is shown for it, translucent, whatever the
   * separation switch says, which is kept for afterwards; see `ConstructionView`. Its geometry is drawn on the model on screen.
   */
  construction?: (Omit<ConstructionView, 'geometry'> & { readonly draft: ConstructionDraft }) | undefined;
  onconstructionpick?: ((pick: ConstructionPick) => void) | undefined;
  /** The page's theme, which the model's outlines follow; the model itself and its files stay the same. */
  theme: Theme;
} = $props();

let modelViewer = $state<ModelViewer>();

// Keyed by the GLB bytes so that events of a replaced preview cannot mark the current one as loaded or failed.
let loadedGlb = $state.raw<Uint8Array<ArrayBuffer>>();
let failedGlb = $state.raw<Uint8Array<ArrayBuffer>>();

const artifacts = $derived(visibleArtifacts(model));
// Picking works on the original assembled solid: while constructing, the parts come together, and go apart again afterwards.
const apart = $derived(separated && construction === undefined);
// Either preview of a section is ready with the model, so toggling the separation only swaps them.
const glb = $derived(apart ? (artifacts?.separatedPreviewGlb ?? artifacts?.previewGlb) : artifacts?.previewGlb);
// The vertices go with the preview shown, also with the parts apart; named as a textbook writes them, A₁ for A1.
const labels = $derived<readonly VertexLabel[]>(
  (
    (apart && artifacts?.separatedPreviewGlb !== undefined ? artifacts?.separatedVertexLabels : artifacts?.vertexLabels) ?? []
  ).map((label) => ({ ...label, name: vertexName(label.name as Parameters<typeof vertexName>[0]) })),
);
// The model whose preview is on screen. The construction is drawn on its own revision's solid and scale, every part of it
// together, whatever model is still being generated; only a draft without one is placed on the model shown.
let shownModel = $state.raw<GeneratedModel>();
const constructionView = $derived.by((): ConstructionView | undefined => {
  if (construction === undefined || shownModel === undefined) return undefined;
  const { draft, ...view } = construction;
  const { shape, scale } = draft.model ?? { shape: shownModel.spec.shape as BoxLikeShape, scale: shownModel.spec.scale };
  const geometry = constructionGeometry(shape, scale, draft);
  return geometry === undefined ? undefined : { ...view, geometry };
});
// The parts of the shown model: two of a single cut, three between two parallel planes.
const partCount = $derived(
  artifacts?.model.solids.filter((solid) => solid.part !== undefined && solid.part !== 'dowel' && solid.part !== 'plate')
    .length ?? 0,
);
const previewStatus = $derived(
  model.status !== 'ready' ? model.status : glb === failedGlb ? 'failed' : glb === loadedGlb ? 'loaded' : 'loading',
);
// Without a GLB the viewer is removed; the next one starts empty.
$effect.pre(() => {
  if (glb === undefined) {
    loadedGlb = undefined;
  }
});

// Each GLB with the model it shows, so that the model on screen is the one of the GLB just shown, not the latest one built.
const modelsByGlb = new WeakMap<Uint8Array, GeneratedModel>();
$effect.pre(() => {
  if (artifacts === undefined) return;
  for (const shown of [artifacts.previewGlb, artifacts.separatedPreviewGlb]) {
    if (shown !== undefined) modelsByGlb.set(shown, artifacts.model);
  }
});

/** Just before a GLB's first frame: what is drawn over it follows in the same frame. */
function showModel(shown: Uint8Array<ArrayBuffer>) {
  const next = modelsByGlb.get(shown);
  if (next === undefined || next === shownModel) return;
  shownModel = next;
}

function showLoaded(loaded: Uint8Array<ArrayBuffer>) {
  loadedGlb = loaded;
  showModel(loaded);
}

// Whether some earlier model is already on screen, so an update needs only a small indicator instead of an overlay.
const showsPreview = $derived(glb !== undefined && loadedGlb !== undefined && failedGlb !== glb);
// The exported width, depth and height: of the current model, or of the previous one, marked, while it is replaced. The
// mesh bounds do not depend on the camera.
const shownArtifacts = $derived(model.status === 'ready' || model.status === 'generating' ? visibleArtifacts(model) : undefined);
const size = $derived(shownArtifacts?.model.size);
// The parts of a section together are the whole solid, which the size describes.
const assembled = $derived(shownArtifacts?.model.section !== undefined);
</script>

<section class="preview-panel" aria-label="3D-перегляд">
  <div
    class="viewport"
    data-preview-status={previewStatus}
    aria-busy={previewStatus === 'loading' || previewStatus === 'generating'}
  >
    <div class="grid" aria-hidden="true"></div>
    {#if glb !== undefined}
      <div class={['viewer-layer', { outdated: model.status === 'invalid' }]}>
        <ModelViewer
          bind:this={modelViewer}
          {glb}
          viewKey={artifacts?.model.kind ?? ''}
          sameModel={artifacts !== undefined && artifacts.model === shownModel}
          alt={`Інтерактивна 3D-модель: ${shapeName.toLowerCase()}${artifacts?.model.section === undefined ? '' : partCount === 3 ? ', три частини перерізу' : ', дві частини перерізу'}`}
          {labels}
          construction={constructionView}
          onconstructionpick={(pick) => onconstructionpick?.(pick)}
          onshow={showModel}
          onload={showLoaded}
          onerror={(failed) => (failedGlb = failed)}
          {theme}
        />
      </div>
    {/if}

    {#if (model.status === 'invalid' || model.status === 'error') && showsPreview}
      <div class="viewport-badge" role="status"><StatusBadge label="Показано останню правильну модель" /></div>
    {:else if (previewStatus === 'generating' || previewStatus === 'loading') && showsPreview}
      <div class="viewport-badge" role="status"><StatusBadge label="Оновлення…" /></div>
    {:else if previewStatus === 'generating'}
      <div class="viewport-status" role="status">
        <strong>Створення моделі…</strong>
        <span>Обчислюємо геометрію та готуємо файли.</span>
      </div>
    {:else if previewStatus === 'loading'}
      <div class="viewport-status" role="status">
        <strong>Завантаження 3D-перегляду…</strong>
      </div>
    {:else if (model.status === 'invalid' || model.status === 'error') && glb === undefined}
      <div class="viewport-status" role="status">
        <strong>Моделі ще немає</strong>
        <span>Що завадило її створити, сказано в куті перегляду.</span>
      </div>
    {:else if previewStatus === 'failed'}
      <div class="viewport-status error" role="alert">
        <strong>Не вдалося показати 3D-перегляд</strong>
        <span>Модель створено, і файл 3MF можна завантажити. Перевірте, чи браузер підтримує WebGL.</span>
      </div>
    {/if}
    <ProblemPanel {problems} {consequence} />
  </div>
  <div class="preview-footer">
    <p class={['dimensions', { outdated: model.status !== 'ready' }]}>{assembled ? 'Габарити в зборі' : 'Габарити'}: {formatSize(size)}</p>
    <p class="viewer-tip">Перетягніть — обертання, колесо або два пальці — масштаб</p>
    <Button variant="secondary" disabled={previewStatus !== 'loaded'} onclick={() => modelViewer?.fit()}>
      Вписати модель
    </Button>
  </div>
</section>

<style>
  /* Fills the height the page gives it; without one, the viewport takes --preview-viewport-height. */
  .preview-panel {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    min-width: 0;
    min-height: 0;
    padding: var(--space-4);
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-card);
  }

  .viewport {
    position: relative;
    display: grid;
    height: var(--preview-viewport-height, auto);
    min-height: 0;
    place-items: center;
    overflow: hidden;
    background: var(--color-bg);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-input);
  }

  .grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(var(--color-grid) 1px, transparent 1px), linear-gradient(90deg, var(--color-grid) 1px, transparent 1px);
    background-size: 32px 32px;
    border-radius: inherit;
  }

  .grid::before,
  .grid::after {
    position: absolute;
    content: "";
    background: var(--color-border-strong);
  }

  .grid::before {
    top: 50%;
    right: 0;
    left: 0;
    height: 1px;
  }

  .grid::after {
    top: 0;
    bottom: 0;
    left: 50%;
    width: 1px;
  }

  .viewer-layer {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    transition: opacity 200ms ease;
  }

  .viewer-layer.outdated {
    opacity: 0.35;
  }

  .viewport-badge {
    position: absolute;
    z-index: 1;
    top: var(--space-3);
    left: var(--space-3);
  }

  .viewport-status {
    position: relative;
    z-index: 1;
    display: grid;
    justify-items: center;
    gap: var(--space-1);
    max-width: 440px;
    margin: 0 var(--space-4);
    padding: var(--space-4);
    text-align: center;
    background: var(--color-bg);
  }

  .viewport-status strong {
    font-family: var(--font-heading);
    font-size: var(--text-small);
    font-variant-ligatures: none;
    font-weight: 400;
  }


  .viewport-status span {
    color: var(--color-text-muted);
    font-size: var(--text-small);
  }


  .preview-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    padding-top: var(--space-3);
    container-type: inline-size;
  }

  .preview-footer p {
    margin: 0;
    white-space: nowrap;
  }

  .dimensions {
    color: var(--color-text);
    font-family: var(--font-heading);
    font-size: var(--text-small);
    font-variant-ligatures: none;
    font-variant-numeric: tabular-nums;
    transition: color 200ms ease;
  }

  .dimensions.outdated {
    color: var(--color-text-dim);
  }

  .viewer-tip {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-text-dim);
    font-size: var(--text-tiny);
    text-overflow: ellipsis;
  }

  /* The tip is optional; where it would not fit on the line it gives way to the dimensions and the action. */
  @container (max-width: 640px) {
    .viewer-tip {
      display: none;
    }

    .dimensions {
      flex: 1;
    }
  }
</style>
