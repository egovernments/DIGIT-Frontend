# Preview states — conditional display in App Configuration (LLD)

**Feature**: Showing a screen in one of the situations the app can be in
**Module**: campaign-manager → `pages/employee/NewAppConfiguration`
**Ticket**: HCMPRE-4746
**Version**: 1.0
**Date**: 30 November 2026

---

## 1. The problem

A screen in the app rarely shows everything it contains. A search either lists beneficiaries
or says it found none. A member is waiting to be visited, or vaccinated, or not eligible — never
all three. The app knows which, because it has the beneficiary's data.

The console does not. It renders the config, so without help it draws **every** branch at once:
five status tags stacked on one member card, both search outcomes on one screen. The author sees
a screen the app will never produce, and cannot tell which parts belong together.

Two things were needed:

1. A way for the author to say *"show me this screen as it looks for a vaccinated member"*.
2. A way for the properties panel to stop listing five mutually exclusive tags as five
   independent rows, each with its own toggle, as if they could be switched on separately.

---

## 2. The contract: two config keys

Both are **opt-in and additive**. A screen that declares neither behaves exactly as it did before.

| Key | Lives on | Meaning |
|---|---|---|
| `stateGroups[]` | a screen (flow) | the groups this screen has, and the states in each |
| `previewStates[]` | a field | the states this field belongs to |

```jsonc
// on the screen
"stateGroups": [
  {
    "name": "deliveryStatus",                                  // key used in redux
    "label": "APPCONFIG_STATEGROUP_DELIVERY_STATUS",           // the panel row
    "title": "APPCONFIG_STATEGROUP_DELIVERY_STATUS_TITLE",     // heading of the states box
    "description": "APPCONFIG_STATEGROUP_DELIVERY_STATUS_DESC",// info line under it
    "typeLabel": "APPCONFIG_FIELDTYPE_TEMPLATE_TAG",           // the type chip on the row
    "states": [
      { "name": "NOT_VISITED",   "label": "APPCONFIG_STATE_NOT_VISITED" },
      { "name": "ADMINISTERED_SUCCESSFULLY", "label": "APPCONFIG_STATE_ADMINISTERED_SUCCESSFULLY" }
    ],
    "placeholder": { "style": { "width": "fit-content", "height": "2rem", "padding": "0 0.75rem" } }
  }
]

// on a field, anywhere in the tree
{ "fieldName": "notVisited", "format": "tag", "previewStates": ["NOT_VISITED"] }
```

`placeholder.style` sizes the stand-in drawn while no state is picked. A tag group wants a small
chip; a card group wants the default block.

### The three rules

From the header of `helpers/previewStateHelpers.js`:

1. **A field naming no state is always shown.** This is what makes the feature additive — a config
   declaring no groups renders exactly as before.
2. **A field's states cover everything nested inside it.** Name only the outermost field of a
   state, never each child. `actionButton` carries `["NOT_VISITED"]`; the three buttons inside its
   popup carry nothing.
3. **Groups are independent.** Choosing a delivery status never hides a search-result field.
   Implemented in `matchesSelectedStates`, which runs `.every()` over the groups and ignores any
   group the field does not take part in.

A fourth, defensive rule: a field whose states match **no declared group** is shown rather than
hidden. Missing config should not make parts of a screen disappear.

---

## 3. Where the state lives

Both keys are **view-only**. Neither is ever written back to the config.

`redux/remoteConfigSlice.js`:

```js
// Which state of each declared group the preview is showing, as { groupName: stateName }.
selectedPreviewStates: {},
// The state group the author has clicked in the preview, so the panel can show which
// element the placeholder belongs to.
selectedStateGroup: null,
```

| Reducer | Does |
|---|---|
| `setPreviewState({ groupName, stateName })` | sets one group's state; `stateName: null` returns it to neutral. Other groups untouched. |
| `setSelectedStateGroup(name)` | points the panel at a whole group; clears `selectedField` |
| `selectField(...)` | selects a field **and** resolves the group it belongs to (see §6) |

A screen opens with `{}` — every group neutral. Picking a state for the author would invent a
screen the author never asked for.

---

## 4. The preview side

`NewLayoutRenderer.js:71-79`:

```js
const stateGroups = getStateGroups(data);
const bodyFields = filterFieldsByState(
  withStatePlaceholders(data?.body?.[0]?.fields, selectedPreviewStates, stateGroups),
  selectedPreviewStates,
  stateGroups
);
const footerFields = filterFieldsByState(data?.footer, selectedPreviewStates, stateGroups);
```

**The nesting order matters.** `withStatePlaceholders` runs *first*, while the neutral group's
fields are still in the tree to mark the spot. `filterFieldsByState` then thins out the groups
that do have a state picked. Reverse them and the placeholder has nothing to anchor to.

The footer is filtered but gets no placeholder — a stand-in button at the bottom of the screen
would read as a real action.

### The helpers

All in `helpers/previewStateHelpers.js`, all pure, none of them able to mutate the config:

| Export | Line | Does |
|---|---|---|
| `getStateGroups(page)` | 26 | the groups a page declares, or `[]` |
| `isGroupNeutral(group, sel)` | 32 | true while no state is chosen |
| `getDefaultSelectedStates()` | 124 | `{}` |
| `filterFieldsByState(fields, sel, groups)` | 130 | drops fields not in the chosen states, at every depth |
| `withStatePlaceholders(fields, sel, groups)` | 143 | one stand-in per neutral group, where its first field sat |
| `buildFieldStateIndex(fields, index)` | 169 | `fieldName → states`, inheriting down the tree |

`rebuildFields` underpins the first two. It returns **the very same arrays and objects** where
nothing changed, so a page with no states costs nothing and re-renders identically.

### The placeholder

`components/StatePlaceholder.js`. Every group draws the same box, so it reads as "something goes
here" rather than as one of the states. Clicking it dispatches `setSelectedStateGroup`, which
points the panel at the group — with no state picked, opening one state's properties would be a
guess. It reads the store directly rather than taking props, because `renderTemplateComponent`
has a fixed signature and is called from every container.

---

## 5. The panel side

`NewAppFieldScreenWrapper.js:448-477`. The panel lists fields **flat**, so a row nested inside a
container can no longer tell which state it inherited. The index is therefore built from the
config tree, where that is still visible:

```js
const stateGroups = getStateGroups(currentCard);
const fieldStateIndex = new Map();
if (stateGroups.length > 0) {
  buildFieldStateIndex(section?.fields, fieldStateIndex);
  buildFieldStateIndex(currentCard?.footer, fieldStateIndex);
}
```

| Helper | Line | Does |
|---|---|---|
| `statesOfRow(f)` | 455 | the states a flat row inherited |
| `groupOfRow(f)` | 458 | the group that row belongs to |
| `firstRowOfGroup` | 468 | where the group card is drawn — the place its first row held |
| `fieldIndexForState(name)` | 463 | which field a state is made of |
| `isRowVisibleForStates(f)` | 477 | whether a button belonging to a state is showing |

### Rows become one card

```js
const group = groupOfRow(fieldEntry);
if (group) return firstRowOfGroup.get(group.name) === i ? renderStateGroup(group) : null;
return renderFieldRow(fieldEntry, i, c);
```

The five delivery tags stop being five rows with five toggles and become **one element row** —
name, type chip, and the states nested inside it — drawn in the place the first of them held. That
is the correct mental model: the card is one element of the screen whose content varies, not five
independent elements.

Each state row has an eye. Clicking the row sets the preview state *and* opens the properties of
the field it is made of; clicking just the eye only changes the preview, and clicking the state
already showing returns the group to its placeholder. `fieldIndexForState` returning `-1` is
handled — a state with no field behind it still gets a working eye.

### Buttons are the exception

Buttons and popups keep their own rows in the Buttons section at the bottom rather than moving
under a state. One that belongs to a state is **hidden there** when its state is not showing
(`isRowVisibleForStates`). This matters for the scroll behaviour below.

---

## 6. Selection and scrolling

Clicking anything in the preview selects it, through one path — `handleFieldClick` in
`AppConfiguration.js:31-36` dispatches `selectField`, used by both the preview and the panel.

`selectField` resolves the owning group rather than always clearing it:

```js
const groups = Array.isArray(state.currentData?.stateGroups) ? state.currentData.stateGroups : [];
let fieldStates = [];
if (groups.length > 0) {
  const fieldStateIndex = new Map();
  (state.currentData?.body || []).forEach((section) => buildFieldStateIndex(section?.fields, fieldStateIndex));
  buildFieldStateIndex(state.currentData?.footer, fieldStateIndex);
  fieldStates = fieldStateIndex.get(actualField?.fieldName) || [];
}
state.selectedStateGroup = groups.find((g) => (g?.states || []).some((s) => fieldStates.includes(s?.name)))?.name || null;
```

So clicking a status tag in the preview lights up its "Types of …" card, which previously only a
placeholder click could do.

The states come from `buildFieldStateIndex`, not from the field's own `previewStates`, so a field
that only **inherits** a state (a table inside a state-tagged card) still resolves to its group —
the same answer the panel gives.

The panel then scrolls to whatever was selected (`NewAppFieldScreenWrapper.js:151`):

```js
const row =
  (selectedFieldName && document.querySelector(`[data-field-name="${selectedFieldName}"]`)) ||
  (selectedStateGroup && document.querySelector(`[data-state-group="${selectedStateGroup}"]`));
row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
```

Three details that are not arbitrary:

- **Row first, card second.** A state-owned *button* keeps its own row in the Buttons section, so
  it should scroll there. A *tag* has no row and falls through to its group's card.
- **`block: "nearest"`** leaves a row already on screen alone, so clicking a row in the panel
  itself never makes the list jump.
- **Keyed on `selectedField?.fieldName`, not the field object.** Immer hands back a new reference
  on every edit, so keying on the object would scroll the panel on every keystroke in the drawer.

Targets are two `data-` attributes: `data-field-name` on the row (`PanelFieldDisplay.js`) and
`data-state-group` on the group card (`NewAppFieldScreenWrapper.js:549`).

---

## 7. What the app receives: nothing

`transformers/mdmsToAppConfig.js` strips both keys at every depth, in the one place where the
config the app reads is built:

```js
delete node.stateGroups;
delete node.previewStates;
```

The app works the situation out from its own data, so neither key means anything to it. **No
preview-state work can change app behaviour** — this is what makes the feature safe to add to
shipped campaign configs.

---

## 8. What is configured today

| Config | Screen | Group | States |
|---|---|---|---|
| POLIO, Immunisation | searchBeneficiary | `searchResults` | 2 |
| | householdOverview | `memberType` | 2 |
| | householdOverview | `deliveryStatus` | 5 |
| | beneficiaryDetails | `vaccinationHistory` | 2 |
| Bednet | searchBeneficiary | `searchResults` | 2 |
| | householdOverview | `deliveryStatus` | 2 |
| CO-DELIVERY, MR-DN, Oncho | searchBeneficiary | `searchResults` | 2 |
| | householdOverview | `deliveryStatus` | 5 |
| | beneficiaryDetails | `deliveryHistory` | 2 |

Bednet has two delivery states rather than five because a bednet is delivered to the **household**
— its tags bind to `task.last.status`, not `item.task.last.status` — so the status sits beside the
household details rather than inside each member card.

---

## 9. Adding a group to a screen

1. **Add `stateGroups` to the flow**, after `initActions` by convention.
2. **Add `previewStates` to the outermost field of each state.** Never to its children.
3. **Upsert five localisation codes** per campaign module:
   `APPCONFIG_STATEGROUP_<NAME>`, `_TITLE`, `_DESC`, and one `APPCONFIG_STATE_<NAME>` per state.
   Plus `APPCONFIG_FIELDTYPE_TEMPLATE_TAG` / `_CARD` for the type chip, which are shared.
4. **Check the states are mutually exclusive in the app.** If two can be true at once they are not
   states of one group; they are two groups, or not states at all.

A state with no field behind it is legal — selecting it shows the screen with nothing from that
group, which is how you preview "an ordinary member with no tag". The panel handles it.

Verify by running the real helpers against the edited config and printing state → visible-fields,
rather than by eye. That is how every group in §8 was checked.

---

## 10. Files

| File | Role |
|---|---|
| `helpers/previewStateHelpers.js` | the whole rule set; pure, no React, no store |
| `NewLayoutRenderer.js` | preview: placeholders, then filter |
| `components/StatePlaceholder.js` | the stand-in box |
| `NewAppFieldScreenWrapper.js` | panel: group card, state rows, eyes, scroll |
| `PanelFieldDisplay.js` | ordinary row; carries `data-field-name` |
| `redux/remoteConfigSlice.js` | `selectedPreviewStates`, `selectedStateGroup`, `selectField` |
| `transformers/mdmsToAppConfig.js` | strips both keys before the app sees them |

---

## 11. Edge cases

| Case | Behaviour |
|---|---|
| Screen declares no groups | identical to before; same array references returned |
| Field names a state no group declares | shown, not hidden |
| All of a group's children hidden | `updateParentVisibility` hides the wrapping card, in console and in the saved config alike |
| State with no field | eye works, properties do not open (`at < 0` guard) |
| Two groups on one screen | independent; one can be neutral while the other shows a state |
| Combination the app cannot produce | possible — e.g. `HEAD_OF_HOUSEHOLD` + `ADMINISTERED_SUCCESSFULLY`, where the app never gives the head a status. Groups are deliberately independent; cross-group exclusions are not modelled. |

---

## 12. Open questions

- Cross-group exclusions (last row above) — worth modelling only if authors hit it in practice.
- `VALIDATION_DROPDOWN_OPTION_LABEL_EMPTY` reads `dropDownOptions` only, so an MDMS-sourced field
  with no messages saves without warning. Unrelated to states, but in the same panel.
