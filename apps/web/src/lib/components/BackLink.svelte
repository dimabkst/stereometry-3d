<script lang="ts">
let { label, onclick }: { label: string; onclick: () => void } = $props();
</script>

<!-- A way back within the sidebar: a link's colour and an arrow, not a button's frame, so that it is not taken for an action. -->
<button type="button" class="back" {onclick}><span aria-hidden="true">←</span> {label}</button>

<style>
  .back {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 44px;
    padding: 0;
    color: var(--color-link);
    background: none;
    border: 0;
    font-family: var(--font-heading);
    font-size: var(--text-small);
    font-variant-ligatures: none;
    text-align: start;
    cursor: pointer;
    transition: color 200ms ease;
  }

  .back:hover {
    color: var(--color-link-hover);
    text-decoration: underline;
  }
</style>
