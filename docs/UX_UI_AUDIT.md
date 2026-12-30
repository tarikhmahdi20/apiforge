# UX and UI audit

Audit date: 31 December 2026. All 19 pages were opened in Edge in dark and light themes at 1440 px, and in light at 390 px. An automated check looked for horizontal overflow and text contrast below 3.5:1.

## Fixed

| Finding | Change |
|---|---|
| Hundreds of fixed dark colours made the light theme hard to read | Colours now come from theme variables |
| Seven pages were wider than a phone screen in some state | Layouts stack, and long names are shortened |
| The phone header overlapped itself | Compact header |
| Request, response and options competed in one long page | Request and response panes, each with tabs |
| Response was one block of text | Pretty, Raw, Preview, Headers, Cookies, Tests, Console, Timeline, Compare, Code and AI |
| Large responses slowed the page | Only visible lines are drawn |
| Load failures looked like "no data" | An error message says what failed |
| The database status was a fixed label | It shows the real state |
| Production warnings could be skipped | A confirmation names the environment |
| Import dropped unsupported parts silently | The import window lists them |

## Accessibility

- Tabs work with the arrow keys and announce their state.
- Icon buttons in the new screens have names.
- Keyboard focus is visible, and reduced-motion settings are respected.
- Chart colours were checked for colour-blind separation. Each load test also has a data table.
- `Ctrl+K` opens search, `Ctrl+Enter` sends, `Ctrl+S` saves.

This was not a full WCAG audit, and no screen reader was used.

## Open

| Finding | Priority |
|---|---|
| Older pages use small text (10 to 11 px) and labels in capitals | Medium |
| Older pages have icon buttons with only a tooltip, and dialogs that do not trap focus | Medium |
| Two styles of heading and wording are in use, old and new | Low |
| Reports shows a sample report when there is no data. It is labelled as a sample, but an empty state would be clearer | Low |
| Collections and Environments still put many actions on one screen | Medium |
