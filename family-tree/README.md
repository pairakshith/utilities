# Family Tree App

The app is launched from [`../family_tree.html`](../family_tree.html). Keep that
entry-page path stable so existing bookmarks and browser-stored family trees
continue to work.

## Files

- `styles.css` contains the app theme, layout, and responsive styles.
- `app.js` contains data handling, rendering, storage, and UI interactions.

The tree is arranged top-down by generation. Spouses stay together in framed
family sections, with descendant-aware spacing between family groups and
right-angle relationship lines. Cards are not manually dragged, so saved
offsets cannot tangle the layout. **Auto Fix** clears older saved card offsets
without changing family members or relationships. `app.js` remains a plain
browser script, so the app opens without a build step.

The main navigation points in `app.js` are:

- Data cleanup and persistence: `normalizeRecord`, `sanitizeGraph`, `load`,
  `saveData`
- Family pages: `initializeBoards`, `renderBoardTabs`, `switchBoard`
- Tree display and connectors: `card`, `build`, `drawLines`
- Member editing and relationships: `openPerson`, `analyzeKinship`

The app is dependency-free and can be opened directly or served as a static
site. Family pages and preferences are stored locally in the browser.
