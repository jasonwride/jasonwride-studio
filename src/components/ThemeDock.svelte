<script>
  import { onMount } from 'svelte';

  // Token values live in global.css under [data-theme]; these are just for the picker UI.
  // Keep ids in sync with the boot script in Base.astro.
  const THEMES = [
    { id: 'cookie', name: 'Silver print', bg: '#F2EEE5', text: '#171513', accent: '#C23A17' },
    { id: 'lab', name: 'Darkroom', bg: '#141211', text: '#EDE6D9', accent: '#FF5B3A' },
    { id: 'editorial', name: 'Newsprint', bg: '#E6E3DC', text: '#121212', accent: '#2249C9' },
    { id: 'forest', name: 'Cyanotype', bg: '#173A5E', text: '#EEF2F4', accent: '#F4C64E' },
    { id: 'glass', name: 'Liquid glass', bg: 'linear-gradient(135deg, #0c2131, #3d6a86 55%, #e8eef2)', text: '#F7F9FB', accent: '#FFC95C' }
  ];

  let currentThemeId = $state('cookie');
  let customAccent = $state(null);
  let isOpen = $state(false);
  let dock;

  const currentTheme = $derived(THEMES.find((t) => t.id === currentThemeId) ?? THEMES[0]);
  const accent = $derived(customAccent ?? currentTheme.accent);

  // Pick dark or light text for buttons sitting on the accent colour
  function onAccentFor(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1C1C1A' : '#FFFFFF';
  }

  function save() {
    try {
      localStorage.setItem('jw-palette', JSON.stringify({ id: currentThemeId, customAccent }));
    } catch {}
  }

  function applyTheme(id) {
    currentThemeId = id;
    customAccent = null;
    const root = document.documentElement;
    root.dataset.theme = id;
    root.style.removeProperty('--accent-color');
    root.style.removeProperty('--on-accent');
    save();
  }

  function handleAccentChange(e) {
    customAccent = e.currentTarget.value;
    const root = document.documentElement;
    root.style.setProperty('--accent-color', customAccent);
    root.style.setProperty('--on-accent', onAccentFor(customAccent));
    save();
  }

  function handleKeydown(e) {
    if (e.key === 'Escape' && isOpen) isOpen = false;
  }

  function handlePointerDown(e) {
    if (isOpen && dock && !dock.contains(e.target)) isOpen = false;
  }

  onMount(() => {
    // The boot script in Base.astro has already applied the saved palette; just mirror it.
    const root = document.documentElement;
    currentThemeId = root.dataset.theme || 'cookie';
    try {
      const saved = JSON.parse(localStorage.getItem('jw-palette') || 'null');
      if (saved?.customAccent) customAccent = saved.customAccent;
    } catch {}
  });
</script>

<svelte:window onkeydown={handleKeydown} onpointerdown={handlePointerDown} />

<div class="liquid-dock" bind:this={dock}>
  {#if isOpen}
    <div class="liquid-drawer" id="theme-drawer" role="dialog" aria-label="Palette settings">
      <div class="drawer-header">
        <span class="drawer-title">Print process</span>
        <label class="custom-color-field" title="Pick precise accent hex">
          <input type="color" value={accent} oninput={handleAccentChange} aria-label="Custom accent colour" />
          <span class="hex-readout">{accent.toUpperCase()}</span>
        </label>
      </div>

      <div class="theme-grid">
        {#each THEMES as t (t.id)}
          <button
            class="preset-card"
            class:active={currentThemeId === t.id}
            aria-pressed={currentThemeId === t.id}
            onclick={() => applyTheme(t.id)}
          >
            <span class="preset-preview" style:background={t.bg}>
              <span class="dot-accent" style:background={t.accent}></span>
              <span class="dot-text" style:background={t.text}></span>
            </span>
            <span class="preset-name">{t.name}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <button
    class="liquid-pill toggle-trigger"
    onclick={() => (isOpen = !isOpen)}
    aria-expanded={isOpen}
    aria-controls="theme-drawer"
  >
    <span class="swatch-ring" style:border-color={accent}>
      <span class="swatch-fill" style:background={accent}></span>
    </span>
    <span class="pill-label">Colors</span>
  </button>
</div>

<style>
  .liquid-dock {
    position: fixed;
    bottom: 1.25rem;
    right: 1.25rem;
    z-index: 1000;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-family: var(--font-mono, monospace);
  }

  /* Flat, printed: paper fill, ink border, a hard shadow when lifted */
  .liquid-pill,
  .liquid-drawer {
    background: var(--bg-base, #f2eee5);
    border: 1.5px solid var(--rule, #171513);
    color: var(--text-base, #171513);
  }

  .toggle-trigger {
    font: inherit;
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.45rem 0.8rem;
    cursor: pointer;
    transition: transform 0.15s ease, box-shadow 0.15s ease;
  }

  .toggle-trigger:hover,
  .toggle-trigger[aria-expanded='true'] {
    transform: translate(-2px, -2px);
    box-shadow: 2px 2px 0 var(--rule, #171513);
  }

  .swatch-ring {
    width: 12px;
    height: 12px;
    border: 1.5px solid;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .swatch-fill {
    width: 6px;
    height: 6px;
  }

  .pill-label {
    font-size: 0.74rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .liquid-drawer {
    margin-bottom: 0.6rem;
    padding: 0.9rem;
    width: 280px;
    box-shadow: 4px 4px 0 var(--rule, #171513);
    animation: drawerReveal 0.18s ease-out forwards;
  }

  @keyframes drawerReveal {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .drawer-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 0.8rem;
    padding-bottom: 0.5rem;
    border-bottom: 1px solid var(--rule-soft, rgba(0, 0, 0, 0.2));
  }

  .drawer-title {
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .custom-color-field {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    cursor: pointer;
    padding: 0.15rem 0.35rem;
    border: 1px solid var(--rule-soft, rgba(0, 0, 0, 0.2));
  }

  .custom-color-field input[type="color"] {
    appearance: none;
    -webkit-appearance: none;
    border: none;
    width: 16px;
    height: 16px;
    background: none;
    cursor: pointer;
  }

  .custom-color-field input[type="color"]::-webkit-color-swatch-wrapper {
    padding: 0;
  }

  .custom-color-field input[type="color"]::-webkit-color-swatch {
    border: 1px solid var(--rule, #171513);
  }

  .hex-readout {
    font-size: 0.72rem;
  }

  .theme-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.5rem;
  }

  .preset-card {
    font: inherit;
    color: inherit;
    background: none;
    border: 1px solid var(--rule-soft, rgba(0, 0, 0, 0.2));
    padding: 0.45rem;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.4rem;
    cursor: pointer;
  }

  .preset-card:hover {
    border-color: var(--rule, #171513);
  }

  .preset-card.active {
    border: 1.5px solid var(--accent-color);
  }

  .preset-preview {
    width: 100%;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    border: 1px solid rgba(0, 0, 0, 0.15);
  }

  .dot-accent, .dot-text {
    width: 9px;
    height: 9px;
  }

  /* Fifth option spans the row */
  .preset-card:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }

  .preset-name {
    font-size: 0.68rem;
    text-align: left;
  }
</style>
