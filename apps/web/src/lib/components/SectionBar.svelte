<script lang="ts">
import BackLink from './BackLink.svelte';
import Button from './Button.svelte';

type Action = { readonly label: string; readonly run: () => void };

let {
  main,
  remove,
  back,
}: {
  /** The on-model picking's switch: «Обирати на моделі» or «Готово». */
  main: Action;
  /** The section's removal, set apart from the main action. */
  remove: Action | undefined;
  /** Back to the figure's own parameters, the section kept as it is. */
  back: () => void;
} = $props();
</script>

<!-- The section's own actions, at the top of the sidebar and outside its scrolling, the same in its overview and in an
     auxiliary construction's editor. Two rows whatever the labels, so that switching the picking never moves what is below. -->
<div class="section-bar" role="group" aria-label="Переріз">
  <span class="back"><BackLink label="Параметри фігури" onclick={back} /></span>
  {#if remove !== undefined}
    <span class="remove"><Button variant="secondary" onclick={remove.run}>{remove.label}</Button></span>
  {/if}
  <span class="main"><Button onclick={main.run}>{main.label}</Button></span>
</div>

<style>
  /* The way back and the removal on the first row, apart from the main action, which takes the whole row below them. */
  .section-bar {
    display: grid;
    grid-template-areas:
      "back remove"
      "main main";
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--space-2) var(--space-3);
    padding: 0 var(--panel-gutter) var(--space-3);
    background: var(--color-surface);
    border-bottom: 1px solid var(--color-border);
  }

  .back {
    grid-area: back;
    min-width: 0;
  }

  .remove {
    grid-area: remove;
  }

  .main {
    display: grid;
    grid-area: main;
  }
</style>
