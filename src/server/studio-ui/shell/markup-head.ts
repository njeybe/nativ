import { sidebarCss } from '../styles/sidebar.js';
import { markSvg, wordmarkSvg } from './brand.js';

// Document head close, then the three panels: sidebar, main (left open) and the right panel below.
// The sidebar styles load last so they win over the older shell rules.
export function markupHead(version: string, projectName: string, _projectHidden: string): string {
  const title = [projectName, 'v' + version].filter(Boolean).join(' · ');
  return String.raw`<style>${sidebarCss}</style>
</head>
<body>
<div class="toast-host" id="toasts" role="status" aria-live="polite"></div>
<p class="sr-only" id="live-status" role="status" aria-live="polite"></p>

<div class="app-root">
<div class="bento-app">
<aside class="side bento-side" aria-label="Studio navigation">
  <button type="button" class="brand" id="brand" data-palette="open" title="${title}"
    aria-label="nativ studio, open the command palette" data-project="${projectName}" data-version="${version}">
    <span class="brand-mark" aria-hidden="true">${markSvg}</span>${wordmarkSvg}
    <span class="nav-text brand-name">studio</span>
  </button>
  <div id="side-nav"></div>
</aside>

<main class="page bento-main" id="main" tabindex="-1">
<p class="banner" id="banner" role="alert" hidden>Studio lost contact with nativ. Retrying. <button class="btn small" id="banner-retry" type="button">Retry</button></p>
<p class="banner" id="queue-banner" role="status" hidden><span id="queue-banner-text"></span></p>
<p class="muted" id="legacy-note">This is the previous Studio. It still works and will be removed in a later release. Run nativ studio for the new one.</p>
`;
}

// The right panel, placed after the closing main tag. Its cards arrive with their own screens.
export const markupRight = String.raw`<aside id="bento-right-panel" aria-label="Decisions and messages"></aside>
`;
