# egovernments/digit-ui-module-health-dedupe

This module is the review screen for possible duplicate children. The `dedupe` service finds the pairs. A reviewer compares the two records and decides.

## What the reviewer can do

- See the links by status. One page shows 20 links.
- Compare the two records side by side. The screen marks each value that is different.
- Approve or reject one link, or all selected links on the page. A note is optional.
- See a warning before approval, if both records have the same dose.
- Undo a merge.

The service shows only the links in the area of the reviewer. The area comes from the project staff.

## Configuration

| Item | Value |
|---|---|
| Role | `DEDUPE_REVIEWER` |
| Module code | `Dedupe` |
| Path | `/<contextPath>/employee/dedupe` |
| Path of the service | `DEDUPE_CONTEXT_PATH` in the global configuration. The default is `dedupe`. |
| Texts | Localization module `hcm-dedupe`. If a code has no text, the screen shows the English text from `src/messages.js`. |

The module needs these records in HCM:

- The role, the actions, the role actions and the city module from `setup/access-control.json` of the `dedupe` service.
- The card texts from `setup/localization.json` of the `dedupe` service.

The console build already includes the module. The card shows on the home page only for a user with the role.

## Files

| File | Content |
|---|---|
| `src/ReviewPage.js` | Status tabs, selection, bulk decision, pages |
| `src/LinkCard.js` | The comparison of one pair |
| `src/values.js` | The rows of the comparison, without React |
| `src/api.js` | The two calls to the service |
