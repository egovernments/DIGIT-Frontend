# Field app analytics: configuring what is tracked from the console

How the console lets a campaign creator choose what the field app (APK) records for analytics,
at module level and button level, and how those choices reach the config the app downloads.

---

## 1. Background

The field app sends analytics events (screen views, navigation, taps) and decides **what** to
send from the module's flow config in MDMS, with no app release. The APK team owns the event
side; their config guide is **"App Analytics – Config Guide"** (shared artifact).

The config has three switches:

| Level | Where | Key | Set by |
|---|---|---|---|
| Tenant | MDMS `HCM-FIELD-APP-CONFIG.FIREBASE_CONFIG` | `enableAnalytics: true` | Config team (not the console) |
| Module | The module's FormConfig → `data.analytics` | `enabled`, `track`, `screenContext` | Base config; **`track` edited in the console** |
| Button | A template element, a popup button, a form page or a form field | `analytics: { track: true \| false }` | Base config; **`track` edited in the console for template screens** |

The base config decides **which** modules and buttons can be tracked, by having the block at
all. The console only turns tracking on or off where a block already exists. It never adds a
block of its own.

Example from `HOUSEHOLDSTRATEGY.POLIO.json`:

```json
"data": {
  "name": "HOUSEHOLDSTRATEGY",
  "flows": [ ... ],
  "analytics": {
    "enabled": true,
    "track": ["SCREENS", "NAVIGATION", "BACK_NAVIGATION", "TIME_ON_SCREEN"],
    "screenContext": ["purpose"]
  }
}
```

```json
{
  "format": "button",
  "fieldName": "recordCycle",
  "analytics": { "track": true },
  ...
}
```

---

## 2. Where the config lives and how it moves

```
Base config (MDMS, e.g. HOUSEHOLDSTRATEGY.POLIO)
        │  copied once, when the campaign is created
        ▼
HCM-ADMIN-CONSOLE.FormConfig        (project = campaignNumber, name = module)   ← the app downloads this
        │  transformMdmsToAppConfig  (NewCampaignCreate/transformMdmsConfig.js)
        │  run once, the first time the module is opened
        ▼
HCM-ADMIN-CONSOLE.TransformedFormConfig   (one record per screen)               ← the console edits this
        │  "Save Configuration": transformMdmsToAppConfig (NewAppConfiguration/transformers/mdmsToAppConfig.js)
        ▼
FormConfig.data = { ...existing data, flows: <rebuilt>, version: +1 }
```

What this means for analytics:

- **Module block (`data.analytics`).** It sits beside `flows` and the save spreads the existing
  `data`, so it survives every save. The modules page writes it **directly** to FormConfig.
- **Button blocks.** They sit inside `flows`, which the save **rebuilds** from
  TransformedFormConfig. A block survives only if both transforms carry it through.
- **Campaigns created before the base config had `analytics`** have no blocks in their
  FormConfig. The console shows nothing for them (see 7.1).

---

## 3. Approach decisions

| # | Decision | Why | Rejected alternative |
|---|---|---|---|
| D1 | The console **turns tracking on or off**. It does not decide what *can* be tracked | Tracked names are permanent in reports and need product agreement. The base config is where that is agreed | Let the user add tracking to any button: creates unagreed event names and new report series |
| D2 | A switch is shown **only where the element already has an `analytics` block** | Same as D1. Also keeps the panel clean: buttons that can't be tracked show nothing | Show the switch on every button with type-based visibility: would let users add blocks the app team never planned for |
| D3 | Module choice is asked in a **popup when the module is opened**, not inside the editor | It is a module-wide setting, and the modules page is where a module is chosen. Matches the product mock | A section inside the editor: the editor is per screen, and module data is not loaded there |
| D4 | The popup edits **only** the four codes it shows and keeps every other `track` entry in place | The app may add codes (e.g. `ACTIONS`); the popup must never remove what it does not offer | Overwrite `track` with the four switches: would silently drop other codes |
| D5 | The popup does **not** change `enabled`, `screenContext` or `version` | `version > 1` is what marks a module as configured on the modules page; the popup must not tick it. `enabled` and `screenContext` are the app team's | Bump the version on save: wrongly shows the module as configured |
| D6 | Button switches reuse the **existing properties-panel toggle** (a `bindTo` path) | The panel already writes nested paths such as `analytics.track` and the save already keeps unknown keys on elements. No new save logic needed | A custom component per button type |
| D7 | The panel switches are defined **in the MDMS master `FieldPropertiesPanelConfig`** (primary), with the same three entries kept in the console's **supplemental list** as a fallback | Every other panel property lives in that master, so this one is configured, scoped and hidden the same way, per environment, without a release (section 5.6). The fallback is used only for an entry whose `id` the master lacks, so an environment that has not had the MDMS update yet still works, and once the master has the entries the fallback does nothing | Code only: can't be scoped or hidden per environment. MDMS only: the feature breaks in any environment where the MDMS update was missed |
| D8 | Form-page blocks are **preserved, not edited** | The request covered template-screen buttons. Form pages had a data-loss bug (5.4) that had to be fixed either way | Add page-level switches now: unasked scope; can be added later the same way |
| D9 | Nothing is written when the popup's switches match what is saved | Avoids needless MDMS updates and audit entries | Always write on Save |

---

## 4. User flow

### 4.1 Module level: "Enable Analytics" popup

1. The user clicks **Configure** or **Edit** on a module card (Mobile app modules page).
2. If the module's FormConfig has a `data.analytics` object and the page is not in view mode, a
   popup opens. Otherwise the module opens directly, as before.
3. The popup lists four switches. Each is on if its code is in `analytics.track`. If the block has
   no `track` list, all four start on.

   | Switch | `track` code |
   |---|---|
   | Screens | `SCREENS` |
   | Navigation | `NAVIGATION` |
   | Back navigation | `BACK_NAVIGATION` |
   | Time on screen | `TIME_ON_SCREEN` |

4. **Back** closes the popup. Nothing is saved; the user stays on the modules page.
5. **Save** updates `analytics.track` in FormConfig (only if it changed), then opens the module.
   If the update fails, an error toast is shown and the popup stays open.

Example: Navigation switched off.

```
before  "track": ["SCREENS", "NAVIGATION", "BACK_NAVIGATION", "TIME_ON_SCREEN"]
after   "track": ["SCREENS", "BACK_NAVIGATION", "TIME_ON_SCREEN"]
```

With an extra code the popup does not offer:

```
before  "track": ["SCREENS", "NAVIGATION", "BACK_NAVIGATION", "TIME_ON_SCREEN", "ACTIONS"]
after   "track": ["SCREENS", "ACTIONS"]            (only Screens left on)
```

Only the popup's first step is built. The second step in the product mock is out of scope.

### 4.2 Button level: template screens

In the module editor, selecting an element shows a **Track taps** switch in the properties
panel when that element has an analytics block:

| Element | Switch | Writes |
|---|---|---|
| Button, action popup, QR scanner, or any element with `analytics` | Track taps | `analytics.track` |
| Panel card, primary button | Track taps on primary button | `primaryAction.analytics.track` |
| Panel card, secondary button | Track taps on secondary button | `secondaryAction.analytics.track` |
| Button inside a popup (`popupConfig.body[i]` or `popupConfig.footerActions[i]`) | Track taps, under that button's label in "Popup properties" | `properties.popupConfig.<body\|footerActions>.<i>.analytics.track` |

- The switch shows the current value: `true` is on, `false` or missing is off.
- Turning it off saves `"track": false`; turning it on saves `"track": true`. Other keys in the
  block (`id`, `properties`, `buttons`) are kept.
- An element nobody touches keeps the base config's value.
- In view mode the switches are disabled.

### 4.3 Button level: form screens

Form screens work differently from template screens. A template screen's buttons are elements
in its body, header or footer, so each has its own `analytics` block. A form page's buttons
(Next, Submit, Secondary, alert popup buttons) are **drawn by the app from the page's
`actionLabel` / `secondaryActionLabel`**; they are not elements. Their block therefore sits on the
**page**, and one block covers all of that page's buttons. The APK guide's optional `buttons`
list narrows which ones are sent.

```json
{
  "page": "beneficiaryLocation",
  "actionLabel": "APPONE_REGISTRATION_BENEFICIARY_LOCATION_ACTION_LABEL",
  "analytics": { "track": true },
  "properties": [ ... ]
}
```

| Block | Covers | Example | Console behaviour in this release |
|---|---|---|---|
| Form **page** (`pages[i].analytics`) | Next / Submit (also the summary's Submit, which uses the last page's block), Secondary, `showAlertPopUp` and `showSecondaryAlertPopUp` buttons | `HOUSEHOLD` (3 pages), `DELIVERY`, `ADD_MEMBER`, `UNABLETODELIVER` | **Preserved on save. No switch.** |
| Form **field** (`properties[i].analytics`) | The field's own buttons: GPS capture/save, scan/rescan/edit codes, multi-entity tabs | `HOUSEHOLD` → `latLng` | **Preserved on save. "Track taps" switch shown** when the field is selected, the same switch as 4.2 |

Form fields get the switch because the field properties panel is shared by template elements and
form fields, and the switch is scoped by **whether the block exists** (`visibleWhenPathExists`),
not by element type. A form field with an `analytics` block shows it; one without does not.

Why form **pages** have no switch yet (D8):

- In the editor, a form page's footer buttons are generated from `actionLabel` into a `footer`
  array and turned back into `actionLabel` on save (`transformActionLabelToFooter` /
  `transformFormPage`). The buttons are not separate elements with their own config, so the
  element switch from 4.2 has nothing to bind to.
- The natural place is **page properties** ("Track taps on this page's buttons", bound to the
  page's `analytics.track`). That is a different panel from the field properties panel, so it is
  a separate change.

Before this release the console **deleted** page-level blocks on every save (5.4). Preserving them
is the part that had to be fixed now, so that what the base config sets actually reaches the app.

---

## 5. Implementation

All paths are under `packages/modules/campaign-manager/src/`.

### 5.1 Module popup: `pages/employee/NewCampaignCreate/NewAppModule.js`

- `ANALYTICS_TRACK_OPTIONS`: the four codes with their label and description keys, in display order.
- `buildTrackList(currentTrack, selectedCodes)`: keeps every entry not offered by the popup in its
  place, removes offered entries that were switched off, and appends offered entries switched on
  that were missing.
- `handleModuleOpen(record)`: replaces the direct `handleCardClick` call on the card button.
  Opens the popup when `record.data.analytics` is an object and not in view mode; otherwise
  navigates as before.
- `handleAnalyticsSave()`: calls
  `POST /<MDMS_V2_CONTEXT_PATH>/v2/_update/HCM-ADMIN-CONSOLE.FormConfig` with the full record
  (as returned by the page's search) and
  `data: { ...record.data, analytics: { ...analytics, track: nextTrack } }`. It skips the call
  when nothing changed, then navigates with the same URL as `handleCardClick`.
- UI: `PopUp`, with `Switch` per option and Back / Save `Button`s from
  `@egovernments/digit-ui-components`. Each switch's accessible name is the option title shown beside it.

### 5.2 Template element switch: properties panel

| File | Change |
|---|---|
| MDMS `HCM-ADMIN-CONSOLE.FieldPropertiesPanelConfig` | **Primary definition** of the three switches (section 5.6) |
| `pages/employee/NewAppConfiguration/redux/fieldPanelPropertiesSlice.js` | **Fallback**: the same three entries in `supplementalContentProperties` (`analyticsTrack`, `primaryActionAnalyticsTrack`, `secondaryActionAnalyticsTrack`), used only when the master has no entry with that `id`. Each is `fieldType: "toggle"` with `bindTo` set to the path in 4.2 and the new key `visibleWhenPathExists` |
| `pages/employee/NewAppConfiguration/helpers/panelItemVisibility.js` | New `isPanelItemEnabledForFieldData(panelItem, field)`. Returns `false` only when `visibleWhenPathExists` names a dot path that is missing (`null`/`undefined`) on the field. A property without the key is unaffected |
| `pages/employee/NewAppConfiguration/helpers/index.js` | Exports the new helper |
| `pages/employee/NewAppConfiguration/NewDrawerFieldComposer.js` | `visibleTabProperties` also filters with `isPanelItemEnabledForFieldData`, so the switch is hidden on elements without the block. The memo now depends on `selectedField` |

The existing `toggle` case in `RenderField` does the write: it `structuredClone`s the field and
sets only the last key of the `bindTo` path, so siblings in `analytics` are kept.

### 5.3 Popup button switch: `pages/employee/NewAppConfiguration/PopUpConfigEditor.js`

- New `PopupTrackTapsToggle({ item, path, selectedField, viewMode })`. It renders nothing unless
  `item.analytics` is an object.
- Rendered under each popup body item's label and each footer action's label.
- On toggle, it clones `selectedField.properties`, walks to `popupConfig.<path>`, sets
  `analytics.track`, and dispatches `updateSelectedField({ properties })`, the same way the popup
  label fields write.
- Accessible name: `"<Track taps>: <button label>"`, because one popup can have several of these
  switches and the visible "Track taps" alone would not tell them apart.

### 5.4 Fix: form pages lost their analytics block on save

**Bug:** the editor builds each form page key by key in `transformMdmsToAppConfig`
(`NewCampaignCreate/transformMdmsConfig.js`), and `analytics` was not one of the keys. The save
rebuilds pages from that copy, so a page's `analytics` was deleted from FormConfig on the first
**Save Configuration**.

| File | Change |
|---|---|
| `pages/employee/NewCampaignCreate/transformMdmsConfig.js` | The form page copy now includes `analytics: page.analytics` |
| `pages/employee/NewAppConfiguration/transformers/mdmsToAppConfig.js` | When a rebuilt page has no `analytics`, it is taken from the same page (matched by flow name and page name) in the previously saved FormConfig (`existingFlows`). Covers modules opened before this fix, whose TransformedFormConfig has no block |

### 5.5 What already worked (no change)

| Block | Why it survives |
|---|---|
| Module `data.analytics` | Save does `{ ...existingConfig, flows, version }` |
| Template elements, including nested children, header, footer, popups, panel-card actions | Both transforms spread the element (`...field`) |
| Form fields | Both transforms spread the property (`...prop` / `...restField`) |
| `purpose` in navigation actions | `onAction` is passed through; only `condition.expression` is rewritten |

### 5.6 MDMS: `HCM-ADMIN-CONSOLE.FieldPropertiesPanelConfig`

The field properties panel is built from this master (`data.content` for the Elements tab,
`data.validation` for the Logic tab). The three switches are added to `data.content`. The repo copy
is at `health/configs/MDMS Data/HCM-ADMIN-CONSOLE.FieldPropertiesPanelConfig.json`; the same three
entries must be added to the master in each environment's MDMS.

```json
{
  "id": "analyticsTrack",
  "label": "TRACK_TAPS",
  "order": 35,
  "bindTo": "analytics.track",
  "fieldType": "toggle",
  "defaultValue": false,
  "conditionalField": [],
  "showFieldOnToggle": false,
  "visibilityEnabledFor": [],
  "visibleWhenPathExists": "analytics"
},
{
  "id": "primaryActionAnalyticsTrack",
  "label": "PRIMARY_ACTION_TRACK_TAPS",
  "order": 36,
  "bindTo": "primaryAction.analytics.track",
  "fieldType": "toggle",
  "defaultValue": false,
  "conditionalField": [],
  "showFieldOnToggle": false,
  "visibilityEnabledFor": [],
  "visibleWhenPathExists": "primaryAction.analytics"
},
{
  "id": "secondaryActionAnalyticsTrack",
  "label": "SECONDARY_ACTION_TRACK_TAPS",
  "order": 37,
  "bindTo": "secondaryAction.analytics.track",
  "fieldType": "toggle",
  "defaultValue": false,
  "conditionalField": [],
  "showFieldOnToggle": false,
  "visibilityEnabledFor": [],
  "visibleWhenPathExists": "secondaryAction.analytics"
}
```

| Key | Meaning |
|---|---|
| `id` | Must match exactly. The console's fallback copy is skipped for any `id` the master has |
| `label` | Panel label, shown as `FIELD_DRAWER_LABEL_<label>` (e.g. `FIELD_DRAWER_LABEL_TRACK_TAPS`) |
| `bindTo` | Where the switch writes, inside the selected element |
| `fieldType: "toggle"` | Rendered by the panel's existing toggle |
| `visibilityEnabledFor: []` | No restriction by element type |
| `visibleWhenPathExists` | **New key.** Shown only when this path exists on the element. Without it the switch would appear on every element |

The schema (`MDMS Schemas/HCM-ADMIN-CONSOLE.FieldPropertiesPanelConfig.json`) does not restrict
extra keys on content items (the data already uses `visibilityEnabledForFields`, which the schema
does not list), so `visibleWhenPathExists` needs no schema change.

**Controlling the switch per environment (MDMS only, no release):**

| Goal | Change on the entry |
|---|---|
| Show on every element that has the block | As above (default) |
| Show for some buttons only | Add `"visibilityEnabledForFields": ["registerBeneficiary", "recordCycle"]` |
| Hide for some buttons | Add `"visibilityDisabledForFields": ["saveFilter", "goBack"]` |
| Hide everywhere | Set `"visibilityEnabledFor": ["none"]` (a type no element has) |

Hiding the switch does not change tracking. The element keeps the base config's `track` value.

**Not covered by this master:** the popup-button switches (5.3) and the module popup (5.1). They
show whenever the `analytics` block exists, and can only be hidden by removing the block (which
also stops tracking) or by a code change.

### 5.7 Translation keys: `utils/i18nKeyConstants.js`

Added under `CAMPAIGN_CREATE`: `APP_ANALYTICS_*` (13 keys). Added under `APP_CONFIGURATION`:
`APPCONFIG_TRACK_TAPS`. The panel switches use `FIELD_DRAWER_LABEL_<label>`, built by the
existing toggle renderer. Messages are listed in section 8.

---

## 6. Edge cases

| Case | Behaviour |
|---|---|
| Module has no `data.analytics` | No popup; the module opens as before |
| `analytics` exists, `track` missing | Popup shows all on; Save writes all four |
| All four switched off | `track` saved as `[]` (plus any codes the popup does not offer). `enabled` stays as it was |
| `track` has codes the popup does not offer (e.g. `ACTIONS`) | Kept, in their position |
| View mode (ongoing campaign) | No popup; panel switches disabled |
| Popup save fails | Error toast; popup stays open; no navigation |
| Back / close / overlay click while saving | Ignored until the save finishes |
| Element without an `analytics` block | No switch |
| Element with `analytics` but no `track` key | Switch shows off; turning it on writes `track: true` |
| Element deleted and re-added in the editor | The re-added element has no block, so no switch and no tracking. Expected under D1 |
| Module opened before this release | Page blocks restored from the saved FormConfig on the next save (5.4) |
| Concurrent edit of the same FormConfig in two tabs | The later `_update` wins (existing behaviour for all FormConfig saves) |

---

## 7. Known limitations and open questions

### 7.1 Why the popup may not open

The popup needs `data.analytics` in **that campaign's** FormConfig. FormConfig is copied from the
base config in MDMS **when the campaign is created**. So:

- Editing `health/configs/.../HOUSEHOLDSTRATEGY.POLIO.json` in the repo does nothing until the
  base config is updated in MDMS for that environment.
- Campaigns created before the MDMS base config had `analytics` will never show the popup or the
  switches, unless their FormConfig is updated.

To check a campaign, search `HCM-ADMIN-CONSOLE.FormConfig` with
`{ project: <campaignNumber>, name: <module> }` and look for `data.analytics`.

### 7.2 Open questions for the APK team

1. **`ACTIONS` is not in the Polio `track` list.** Their guide says it is the master switch for
   button taps. Without it, the button switches have no effect in the app. Should it be added to
   the base config, and should the popup offer it?
2. Should switching all four off also set `enabled: false`?
3. Should form pages and form fields get switches too (D8)?
4. Codes are written in upper case (`SCREENS`) in the base config but lower case (`screens`) in
   their guide. Which does the app read?

### 7.3 Other limitations

- Buttons nested inside cards get a switch only if the editor lets the user select them.
- The FormConfig and TransformedFormConfig MDMS schemas are not in this repo. If either rejects
  unknown keys, saving `analytics` would fail. Elements already carry extra keys
  (`stateGroups`, `previewStates`), so this is not expected.
- The tenant switch (`FIREBASE_CONFIG.enableAnalytics`) is not in the console.

---

## 8. Localization

Popup on the modules page, module `hcm-campaignmanager`:

| Code | Message |
|---|---|
| `APP_ANALYTICS_HEADING` | Enable Analytics |
| `APP_ANALYTICS_DESCRIPTION` | These are tracked by default in “{{module}}”. Deselect anything you don’t want to track. |
| `APP_ANALYTICS_SAVE` | Save |
| `APP_ANALYTICS_SAVE_FAILED` | Could not save the analytics settings. Please try again. |
| `APP_ANALYTICS_TRACK_SCREENS` | Screens |
| `APP_ANALYTICS_TRACK_SCREENS_DESCRIPTION` | Records which screens field workers open. |
| `APP_ANALYTICS_TRACK_NAVIGATION` | Navigation |
| `APP_ANALYTICS_TRACK_NAVIGATION_DESCRIPTION` | Records how field workers move from one screen to the next. |
| `APP_ANALYTICS_TRACK_BACK_NAVIGATION` | Back navigation |
| `APP_ANALYTICS_TRACK_BACK_NAVIGATION_DESCRIPTION` | Records when field workers go back to an earlier screen. |
| `APP_ANALYTICS_TRACK_TIME_ON_SCREEN` | Time on screen |
| `APP_ANALYTICS_TRACK_TIME_ON_SCREEN_DESCRIPTION` | Records how long field workers spend on each screen. |

The Back button uses the existing `BACK` key.

Module editor, module `hcm-appconfiguration`:

| Code | Message |
|---|---|
| `FIELD_DRAWER_LABEL_TRACK_TAPS` | Track taps |
| `FIELD_DRAWER_LABEL_PRIMARY_ACTION_TRACK_TAPS` | Track taps on primary button |
| `FIELD_DRAWER_LABEL_SECONDARY_ACTION_TRACK_TAPS` | Track taps on secondary button |
| `APPCONFIG_TRACK_TAPS` | Track taps |

---

## 9. Testing

1. Make sure the MDMS base config for the module (e.g. `HOUSEHOLDSTRATEGY.POLIO`) has the
   `analytics` blocks, then create a new campaign of that type.
2. **Popup:** on Mobile app modules, click **Configure** on House to House. The popup shows four
   switches, all on. Click **Back** and confirm nothing changed in FormConfig.
3. Open it again, switch off Navigation, click **Save**. The module opens. FormConfig
   `data.analytics.track` is `["SCREENS", "BACK_NAVIGATION", "TIME_ON_SCREEN"]` and `version` is unchanged.
4. Go back and open the module again. The popup shows Navigation off.
5. **Template switch:** in Search Beneficiary, select the Register button; **Track taps** shows on.
   Switch it off. Select a button without a block; no switch is shown.
6. **Popup switch:** in Household Overview, select the action popup; under Popup properties,
   switch off Track taps for Redose.
7. **Form field:** in Household Registration, select the location (`latLng`) field. **Track taps**
   shows on. Other fields on the page show no switch.
8. **Panel card:** in deliverySuccess, the two "on primary/secondary button" switches show off.
9. Click **Save Configuration**. In FormConfig, check that:
   - the edited buttons have `"track": false`
   - untouched buttons keep their base value
   - every form page (`HOUSEHOLD`, `DELIVERY`, `ADD_MEMBER`, `UNABLETODELIVER`) still has its `analytics` block
   - `data.analytics` still holds the popup's choice
10. Open a campaign in view mode. No popup appears and the switches are disabled.
11. Open a module whose config has no `analytics` block. No popup appears and no switches are shown.
