/**
 * Merge an MDMS master's options with a popup field's saved `enums` (the per-campaign selection).
 *
 * - Master order is kept; an existing enums entry keeps its label code and show/hide state.
 * - No saved selection yet (enums null/empty, or none of its codes are in the master): nothing has
 *   been hidden, so every option is listed ON.
 * - A selection exists: master options missing from it (added to the master later) are listed OFF,
 *   so what the app shows stays unchanged until the user turns them on.
 *
 * @param {Array<{code: string, name: string}>} mdmsOptions - active master options
 * @param {Array|null|undefined} enums - the field's saved enums
 * @returns {Array<{code: string, name: string, isActive: boolean}>|null}
 */
export const mergeMdmsOptions = (mdmsOptions, enums) => {
  if (!Array.isArray(mdmsOptions) || mdmsOptions.length === 0) return null;
  const saved = Array.isArray(enums) ? enums : [];
  const hasSelection = saved.some((e) => mdmsOptions.some((opt) => opt.code === e?.code));
  return mdmsOptions.map((opt) => {
    const existing = saved.find((e) => e?.code === opt.code);
    return existing
      ? { code: opt.code, name: existing.name || opt.name, isActive: existing.isActive !== false }
      : { code: opt.code, name: opt.name, isActive: !hasSelection };
  });
};
