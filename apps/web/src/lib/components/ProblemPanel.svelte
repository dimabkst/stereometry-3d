<script lang="ts" module>
/** A problem of the current parameters, said once, with the way to the controls that correct it. */
export type Problem = {
  readonly key: string;
  readonly title: string;
  readonly text: string;
  readonly action?: { readonly label: string; readonly run: () => void } | undefined;
};
</script>

<script lang="ts">
import Button from './Button.svelte';

let {
  problems,
  consequence,
}: {
  problems: readonly Problem[];
  /** What the problems mean for the preview and the export, said once for all of them. */
  consequence: string | undefined;
} = $props();
</script>

<!-- In the preview's corner, outside the scrolling sidebar and away from the model's middle: every current problem, while it
     lasts. Only the panel itself takes the pointer; the camera and the editing go on around it. -->
{#if problems.length > 0}
  <section class="problems" role="status" aria-live="polite" aria-label="Проблеми моделі" data-problems={problems.length}>
    {#if consequence !== undefined}<p class="consequence">{consequence}</p>{/if}
    <ul>
      {#each problems as problem (problem.key)}
        <li data-problem={problem.key}>
          <strong>{problem.title}</strong>
          <span>{problem.text}</span>
          {#if problem.action !== undefined}
            <Button variant="secondary" onclick={problem.action.run}>{problem.action.label}</Button>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .problems {
    position: absolute;
    z-index: 2;
    bottom: var(--space-3);
    left: var(--space-3);
    display: grid;
    gap: var(--space-2);
    width: min(24rem, calc(100% - 2 * var(--space-3)));
    max-height: min(45%, 18rem);
    overflow-y: auto;
    padding: var(--space-3);
    color: var(--color-text);
    background: var(--color-surface-raised);
    border: 1px solid var(--color-error);
    border-radius: var(--radius-button);
    font-size: var(--text-small);
    pointer-events: auto;
  }

  .consequence {
    margin: 0;
    color: var(--color-text-muted);
  }

  ul {
    display: grid;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    justify-items: start;
    gap: var(--space-1);
  }

  strong {
    color: var(--color-error);
    font-family: var(--font-heading);
    font-variant-ligatures: none;
    font-weight: 400;
  }

  span {
    color: var(--color-text);
  }
</style>
