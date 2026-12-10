// Run: node --test utils/mergeMdmsOptions.test.mjs  (from campaign-manager/src)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeMdmsOptions } from "./mergeMdmsOptions.js";

// siteType popup field of the Transit Post "Filter" (TransformedFormConfig
// transitSessionsList, OUTSIDEHOUSEHOLD flow on qa) — the input of issue #4789.
const siteTypeField = {
  fieldName: "siteType",
  format: "dropdownTemplate",
  isMdms: true,
  schemaCode: "HCM.GroupVaccinationLocations",
  enums: null,
};
// Options listed in the issue's screenshot
const master = ["WATERING_POINT", "OTHER", "FERRY_TERMINAL", "CHECKPOINT", "BORDER_CROSSING"].map((code) => ({
  code,
  name: `HCM_GROUPVACCINATIONLOCATIONS_${code}`,
}));

test("no saved selection (enums null): every option is ON (#4789)", () => {
  const merged = mergeMdmsOptions(master, siteTypeField.enums);
  assert.equal(merged.length, 5);
  assert.ok(merged.every((o) => o.isActive === true));
  assert.deepEqual(merged.map((o) => o.code), master.map((o) => o.code));
});

test("empty enums: every option is ON", () => {
  assert.ok(mergeMdmsOptions(master, []).every((o) => o.isActive === true));
});

test("enums with no code from the master (stale list): every option is ON", () => {
  assert.ok(mergeMdmsOptions(master, [{ code: "REMOVED", name: "X" }]).every((o) => o.isActive === true));
});

test("saved selection: kept as saved, master options added later are OFF", () => {
  const enums = [
    { code: "OTHER", name: "CUSTOM_OTHER", isActive: true },
    { code: "CHECKPOINT", name: "CUSTOM_CHECKPOINT", isActive: false },
  ];
  const byCode = Object.fromEntries(mergeMdmsOptions(master, enums).map((o) => [o.code, o]));
  assert.equal(byCode.OTHER.isActive, true);
  assert.equal(byCode.OTHER.name, "CUSTOM_OTHER");
  assert.equal(byCode.CHECKPOINT.isActive, false);
  assert.equal(byCode.WATERING_POINT.isActive, false);
  assert.equal(byCode.WATERING_POINT.name, "HCM_GROUPVACCINATIONLOCATIONS_WATERING_POINT");
});

test("saved entry without isActive counts as ON", () => {
  const merged = mergeMdmsOptions(master, [{ code: "OTHER" }]);
  assert.equal(merged.find((o) => o.code === "OTHER").isActive, true);
});

test("no master options: null", () => {
  assert.equal(mergeMdmsOptions([], null), null);
  assert.equal(mergeMdmsOptions(undefined, null), null);
});
