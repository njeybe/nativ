// Sidebar: the canvas look (BentoSidebar). Loaded after the shell rules so it wins on equal weight.
export const sidebarCss = String.raw`.bento-side { gap: 4px; padding: 20px 12px; }
.bento-side .brand { display: flex; align-items: center; gap: 10px; padding: 4px 8px 20px; border: 0;
  background: none; color: var(--fg); font: inherit; text-align: left; cursor: pointer; width: 100%; }
.brand-mark { width: 28px; height: 28px; flex: 0 0 28px; border-radius: 8px; overflow: hidden; display: none; }
.brand-mark svg { display: block; width: 100%; height: 100%; }
.bento-side .brand .wordmark { height: 20px; color: #171417; }
:root[data-theme="dark"] .bento-side .brand .wordmark { color: #FFCE20; }
@media (prefers-color-scheme: dark) { :root:not([data-theme]) .bento-side .brand .wordmark { color: #FFCE20; } }
.brand-name { font-weight: 600; font-size: 16px; letter-spacing: -0.01em; white-space: nowrap; }
#side-nav { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.bento-side .nav { flex: 1; display: flex; flex-direction: column; gap: 4px; }
.bento-side .nav-item { display: flex; align-items: center; gap: 12px; min-height: 44px; box-sizing: border-box; padding: 10px 12px;
  border-radius: 10px; font-size: 14px; font-weight: 500; color: var(--fg-2); background: transparent; }
.bento-side .nav-item svg { width: 18px; height: 18px; flex: 0 0 18px; }
.bento-side .nav-item:hover { background: var(--surface-2); color: var(--fg); }
.bento-side .nav-item[aria-current="page"] { background: var(--surface-2); color: var(--fg); font-weight: 500; }
.nav-grow { flex: 1; min-width: 0; text-align: left; }
.nav-live { font-size: 12px; color: var(--run); }
.nav-pill { font-size: 12px; background: var(--warn-soft); color: var(--warn); padding: 2px 8px; border-radius: 99px; line-height: normal; }
.nav-foot { margin-top: auto; display: flex; flex-direction: column; gap: 8px; }
.bento-side .nav-hint { display: block; width: 100%; padding: 0 12px; border: 0; background: none;
  font: inherit; font-size: 12px; color: var(--fg-3); text-align: left; cursor: pointer; }
.bento-side .nav-item.nav-custom { gap: 10px; font-size: 13px; font-weight: 400; }
.bento-side .nav-item.nav-custom svg { width: 16px; height: 16px; flex: 0 0 16px; }
@media (max-width: 1399px) {
  .bento-side .nav-hint { display: none; }
  .bento-side .nav-item, .bento-side .brand { justify-content: center; }
  .bento-side .brand { padding-left: 0; padding-right: 0; }
  .bento-side .brand .nav-text { display: none; }
  .bento-side .brand-mark { display: block; }
}
@media (max-width: 720px) {
  .bento-side .nav-hint { display: block; }
  .bento-side .nav-item, .bento-side .brand { justify-content: flex-start; }
  .bento-side .brand { padding-left: 8px; }
  .bento-side .brand .nav-text { display: inline; }
  .bento-side .brand-mark { display: none; }
  .bento-side .nav-text { display: inline; }
}
`;
