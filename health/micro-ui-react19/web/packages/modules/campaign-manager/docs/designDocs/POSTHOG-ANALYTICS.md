# Tracking page views and clicks with PostHog

How the micro-ui (including campaign-manager) sends page views and button clicks to our
self-hosted PostHog instance: **https://posthog.unified-dev.digit.org** (`Default project`, id `1`).

---

## 1. What is PostHog?

PostHog is an open-source product analytics platform. A JavaScript library runs in the browser
and sends **events** (a page view, a click) to the PostHog server, where they become charts,
funnels, user paths and dashboards. Session replay, error tracking, feature flags and surveys
are also available. Our instance is self-hosted, so the data stays on our infrastructure.

---

## 2. How it is connected

The setup follows the existing Matomo integration (`micro-ui/web/public/index.html`):
a tracking script in the page `<head>` whose settings come from the environment's **global config**.

```
index.html <head>
  ├─ <script src=".../globalConfigsWorkbenchQA.js">   ← environment settings (S3)
  │        getConfig("POSTHOG_KEY"), getConfig("POSTHOG_HOST")
  └─ <script> PostHog loader </script>                ← reads those two keys,
           loads <POSTHOG_HOST>/static/array.js and starts tracking
```

- **No application code** and no npm package. The modules (campaign-manager and others) are not changed.
- **Per environment:** each environment's global config holds its own key, so QA, UAT and prod
  can use separate PostHog projects.
- **Off by default:** if an environment's global config has no `POSTHOG_KEY`, the loader does nothing.

What it captures:

| Event | Option |
|---|---|
| `$pageview`: every route change in the single-page app | `capture_pageview: "history_change"` |
| `$pageleave`: time on page | `capture_pageleave: true` |
| `$autocapture`: clicks on any element (buttons, links, inputs, dropdowns), form submits and input changes | `autocapture: true` |
| `$rageclick`: 3+ quick clicks on the same spot | on by default in posthog-js |
| `$web_vitals`: page performance (LCP, INP, CLS) | on by default, controlled from PostHog project settings |
| Session replay (only if enabled in PostHog), with typed values masked | `session_recording.maskAllInputs` |

For every click, autocapture stores the clicked element and its parents in `elements_chain`:
tag, `id`, classes, visible text and `href`. Typed input values are never captured.

---

## 3. Changes

### 3.1 Code (this repo): `index.html` of every build variant

The Docker build copies `builds/<BUILD_VARIANT>/public/*` over `web/public/`, so each variant's
own `index.html` is the one deployed. The loader is added directly after the global-config
`<script>` tag in:

- `builds/workbench-ui/public/index.html` (campaign-manager)
- `builds/console/public/index.html`
- `builds/core-ui/public/index.html`
- `builds/dashboard-ui/public/index.html`
- `builds/payments-ui/public/index.html`
- `public/index.html` (local development)

It must come **after** the global-config tag, because it reads `window.globalConfigs`.

### 3.2 Environment (S3): the global config file

Add two values to the environment's global config (for QA: `globalConfigsWorkbenchQA.js`),
next to the other `var`s and `getConfig` branches:

```js
  // PostHog analytics: read by the loader in index.html. Leave posthogKey empty to turn it off.
  var posthogKey = "phc_...";                                // this environment's project API key
  var posthogHost = "https://posthog.unified-dev.digit.org";

  // inside getConfig:
    } else if (key === "POSTHOG_KEY") {
      return posthogKey;
    } else if (key === "POSTHOG_HOST") {
      return posthogHost;
```

The `phc_` project API key is write-only (it can send events but not read data), so it is safe
in browser-side config. Never use a personal API key (`phx_...`) here.

#### Turning analytics on or off per environment

The loader stops before loading anything when either value is missing:

```js
if (!key || !host || window.posthog) return;
```

So the global config alone decides whether an environment is tracked. No rebuild or redeploy
is needed.

| To | Do this in that environment's global config |
|---|---|
| **Turn off** | Set `var posthogKey = "";`, or don't add the PostHog lines at all |
| **Turn on** | Add both values, using **that environment's own** project key |

- Environments whose global config has no PostHog lines are **off by default**. Currently only
  QA (`globalConfigsWorkbenchQA.js`) sends data.
- The change applies on the **next page load**. Open tabs keep sending events until reloaded.
- If S3 or a CDN caches the config file, the old value can be served for a while. Check its
  cache headers or invalidate the cache.

### 3.3 PostHog UI (one-time)

1. **Default project → Project settings**: copy the **Project API key**.
2. Turn on **Autocapture**.
3. Add the UI domains under **Authorized URLs** (needed for the toolbar and heatmaps).
4. Optional: turn on **Session replay** and set a sampling rate. The loader masks only typed
   input values (`maskAllInputs`); other text on the page is recorded as shown. Some screens
   show personal data as plain text (for example the user tooltip in commodity management shows
   name, mobile number and email). Before turning replay on, mask that text (for example with
   `maskTextSelector` in the loader's `session_recording` settings) and agree on it with the
   data owner.
5. Optional, for country reports: **Data pipelines → Transformations → GeoIP** must be active,
   and **Discard client IP data** must be off. This stores each visitor's country and city, so
   agree on it with the data owner first. See section 6 for a known issue.
6. Chart color themes (**Settings → Product analytics → Chart color themes**) need the
   project **admin** role. Members can still change colors per chart.

Recommended: one PostHog project per environment, so test traffic does not mix with real usage.

---

## 4. Verify

1. Upload the updated global config to S3, deploy the build, and hard-reload the UI.
2. DevTools → **Network**, filter `posthog`: `array.js` loads, then `POST` requests to `/e/`
   (or `/i/v0/e/`) return 200.
3. PostHog → **Activity**: `$pageview` on each navigation and `$autocapture` on clicks.
4. Console: `posthog.debug()` logs every event as it is sent.

If the network requests are missing, check that the environment's global config returns a value
for `POSTHOG_KEY`, and that an ad blocker is not blocking the PostHog host.

---

## 5. Reading the data in PostHog

All reports are built in the PostHog UI. None of them needs a code change.

### 5.1 Page names

Raw paths (`/workbench-ui/employee/campaign/view-details`) are given friendly names with
**Pageview actions** (Data management → Actions, one action per page, "URL contains ...").
A Trends insight on `Pageview` then uses a SQL-expression breakdown:

```sql
multiIf(
  matchesAction('Login'), 'Login',
  matchesAction('Campaign View Details'), 'Campaign View Details',
  -- one line per page action
  properties.$pathname
)
```

Pages without an action fall back to their path.

### 5.2 Button clicks by name

Series: **All events**, filter **Event type** equals `click`. Break down by the clicked
element's `id`:

```sql
extract(elements_chain, 'attr_{1,2}id="([^"]*)"') AS button_id
```

To show readable names, map ids to names in a second breakdown, using the same ids the
Google Tag Manager triggers used:

```sql
multiIf(
  extract(elements_chain, 'attr_{1,2}id="([^"]*)"') = 'campaign-details-page-final-save-campaign', 'Final Save Campaign',
  extract(elements_chain, 'attr_{1,2}id="([^"]*)"') LIKE 'setup-mobile-app-card-%', 'Module Selected',
  -- one line per button
  'No action'
) AS action_name
```

The full mapping lives in the saved insight **Button clicks**. When a new click action is
added, add the same line there and in **Rage Clicks by button**.

- **Do not use `matchesAction(...)` for click actions.** The Autocapture actions created with
  CSS selectors (`#id`, `[id^="..."]`) show **Not seen** and never matched the click events,
  so names are mapped from ids in the breakdown instead.
- `root` as the id means the click hit an element with no id of its own or on any parent
  (blank area, text).
- Only `<button>` / `<a>` clicks: add the series filter
  `match(elements_chain, '(^|;)(button|a)[.:]')`.
- Other columns: class `extract(elements_chain, 'attr__class="([^"]*)"')`, label
  `extract(elements_chain, 'text="([^"]*)"')` (translated per locale).

### 5.3 Breakdowns: use event properties, not person properties

Person profiles are created only for identified users (`person_profiles: "identified_only"`),
and nobody is identified yet. Person properties such as **Latest country code** are therefore
always empty. Always break down by **Event properties** (Browser, OS, Device type, Path name,
Country code).

### 5.4 Dashboard

The **Console Analytics** dashboard (Dashboards list) holds:

- unique users and sessions (last 7 days)
- daily active users
- page views by page name
- most popular page (by users)
- button clicks
- feature usage and adoption (unique users per action)
- screen resolution
- device type and browser
- rage clicks by button
- user paths

Each tile has a description.

- Set one date range for the whole dashboard (**Filter → Date range**), so tiles compare
  the same period.
- **Export**: insight **⋯ → Export** (CSV, Excel, PNG); dashboard **Subscribe** for scheduled emails.
- **Sharing**: a public share link works without login. Post it only in internal channels, and
  turn sharing off if it leaks.

---

## 6. Limits of this setup (possible later steps)

- Events use **anonymous browser IDs**: you see browsers and devices, not which user is
  browsing. "Users" means browsers, so one person on two devices counts twice. Linking events
  to users needs a `posthog.identify(uuid)` call after login.
- The event data itself is **not** anonymous. Page views record the full page URL, and many
  URLs carry identifiers: console URLs carry `tenantId`, `campaignNumber` and `campaignName`,
  and the HRMS details page (`/employee/hrms/details/<code>`) carries the viewed employee's
  code. So the tenant, the campaign and the employee being viewed can be visible in
  page-view events.
- **Countries show as None** although the GeoIP transformation is active. The likely cause is
  that the ingress in front of PostHog passes its own internal IP instead of the visitor's
  (`X-Forwarded-For`). Check `$ip` on a recent event; the PostHog server admin has to fix this.
- Some element ids are generated at runtime and change between renders
  (`digit-dropdown-option-:r6:-0`, `campaign-update-campaign-standalone-btn-118`). They split
  one button into many rows. Giving important buttons a fixed `id` in code fixes this.
- Button labels are translated, so the same button has a different label per locale. Use the
  id, not the label, to identify a button.
- Business outcomes ("campaign created successfully") are not visible from clicks alone. They
  need an explicit `posthog.capture(...)` where the API call succeeds.
