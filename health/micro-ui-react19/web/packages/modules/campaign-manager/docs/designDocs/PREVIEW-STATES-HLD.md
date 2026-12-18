# Preview states — conditional display in App Configuration (HLD)

**Feature**: Previewing an app screen in one of the situations the app can be in
**Module**: campaign-manager → `pages/employee/NewAppConfiguration`
**Ticket**: HCMPRE-4746
**Author**: Swathi
**Version**: 1.0
**Date**: 10 December 2026
**Detailed design**: [PREVIEW-STATES-LLD.md](./PREVIEW-STATES-LLD.md)

---

## 1. Problem

Many app screens change with the data the app has. A search either lists beneficiaries or says it
found none. A household member is the head or a guest, and is not visited, vaccinated, or not
eligible. The app shows only the parts that apply.

The console has no such data, so it drew **every** variant at once: five status tags on one member
card, both search outcomes on one screen. The author saw a screen the app can never produce, and
the properties panel listed mutually exclusive elements as independent rows, each with its own
toggle.

## 2. Goals

- The author can pick a situation (a **state**) and see the screen exactly as the app shows it then.
- Before a state is picked, the preview shows one neutral placeholder where the varying part sits.
- The properties panel shows a varying element as **one element with several states**, not as
  several unrelated rows.
- Clicking in the preview and clicking in the panel lead to the same element.
- Zero effect on the app: the config the app receives is unchanged.

## 3. Not in scope

- Any change to app (APK) behaviour or to the app config schema it reads.
- Letting authors create or edit states in the console. States are declared in the base configs.
- State filtering in the **form** preview. Only template screens declare states today.
- Rules between groups (for example "the head of household never has a delivery status").
  Groups are independent.

## 4. Existing flow

Open a campaign's Mobile App Setup → pick a screen → the preview draws every field in the config →
the panel lists every field as a row → save builds the app config.

## 5. Proposed flow

Open a screen → each varying part shows as a **placeholder**, and the panel shows one **group card**
per varying part with its states listed → the author picks a state (eye button, or the state row)
→ the preview shows only that state's fields, and the state row opens that field's properties →
save builds the app config with the preview information removed.

## 6. Approach

The base config describes the variants; the console only uses that description for display.

| Piece | What it is |
|---|---|
| `stateGroups` on a screen | the groups of situations the screen has, and the states in each |
| `previewStates` on a field | the states the field belongs to; its children inherit them |
| Selected states | which state of each group the author is previewing; held in Redux, never saved |
| Preview filter | draws placeholders for groups with no state picked, hides fields outside the picked states |
| Panel group card | replaces a group's rows with one card listing its states |
| Save | removes both keys, so the app config is identical to before |

Three rules decide what is shown:

1. A field with no states is always shown.
2. A field's states cover everything inside it.
3. Groups do not affect each other.

## 7. Components

| Component | What it does | Status |
|---|---|---|
| previewStateHelpers | The rules: filtering, placeholders, the field-to-state index. Pure functions | New |
| StatePlaceholder | The stand-in box drawn while a group has no state picked | New |
| NewLayoutRenderer | Template preview; now applies placeholders, then the filter | Changes needed |
| NewAppFieldScreenWrapper | Properties panel; group cards, state rows, eye buttons, scroll to selection | Changes needed |
| remoteConfigSlice | Holds the selected states and the selected group; resolves a clicked field's group | Changes needed |
| transformMdmsConfig | Carries `stateGroups` from MDMS into the editor | Changes needed |
| mdmsToAppConfig | Removes `stateGroups` and `previewStates` before the app config is built | Changes needed |

## 8. Where data and state live

| Data | Where |
|---|---|
| Groups and states of a screen | Base config in MDMS (`HCM-ADMIN-CONSOLE.FormConfigTemplate`) |
| Which fields belong to which state | Same base config, on each field |
| State being previewed per group | Redux, `selectedPreviewStates`; reset to none when a screen opens |
| Group highlighted in the panel | Redux, `selectedStateGroup` |
| Labels and descriptions | Localisation (`APPCONFIG_STATEGROUP_*`, `APPCONFIG_STATE_*`) |

## 9. Data

No new API and no MDMS schema change for the app. Two optional keys are added to the base config,
and both are removed on save. A screen that declares neither behaves exactly as before.

## 10. When the feature is active

Only on screens whose base config declares `stateGroups`. Today these are searchBeneficiary,
householdOverview and beneficiaryDetails, in the campaign types listed in LLD §8. Adding it to
another screen is a config change only (LLD §9).

## 11. Error handling

| Case | Behaviour |
|---|---|
| Screen declares no groups | Renders exactly as before |
| Field names a state no group declares | Shown, not hidden — missing config must not hide parts of a screen |
| State with no field behind it | Can be previewed; there are no properties to open |
| Localisation missing | The code is shown, as everywhere else in the console |

## 12. Accessibility

- State rows in the panel are focusable buttons; Enter or Space opens the state.
- The eye button is a real button, named by its tooltip (preview this state / stop previewing), reports
  whether it is on (`aria-pressed`), and works from the keyboard without opening the row.
- Each group's states are wrapped in a labelled group, so a screen reader announces the group name.
- The panel is the keyboard path. The preview is a visual mirror and is pointer-only, as it was
  before this feature.

## 13. Decisions

- **Opens with no state picked.** Picking one for the author would show a situation they did not
  ask for. A placeholder makes it clear that something varies there.
- **Keys removed on save.** The app works the situation out from its own data; sending preview
  information to it would add a contract the app does not need.
- **States declared in base config, not editable in the console.** They describe app behaviour,
  which the author cannot change from the console.
- **Inheritance through the tree.** Tag only the outermost element of a state, so a card's
  children never need their own tags and cannot drift out of step.
- **Buttons stay in the Buttons section.** They are hidden there unless their state is shown,
  rather than moved under the group card, so the panel's sections keep their meaning.

## 14. Risks

- **Combinations the app cannot produce.** Groups are independent, so the author can preview, for
  example, a head of household with a delivery status. Accepted; revisit if authors are confused.
- **Config drift.** If the app adds a new situation and the base config is not updated, the console
  previews it wrongly. States are maintained alongside the screen configs to reduce this.

## 15. Testing strategy

- Run the helpers against each edited base config and check the visible fields for every state.
- Manual pass per configured screen: placeholder on open, each state from the eye and from the row,
  preview click selects the right group card, save output contains neither key.
- Regression: a screen with no groups renders and saves exactly as before.

## 16. Open questions

1. Should cross-group exclusions be modelled? Only if authors hit it in practice.
2. Should the form preview also support states? Only once a form page needs them.
