const blank = "-";

const pad = (n) => String(n).padStart(2, "0");

/** 1 or 01 as text. The app stores both forms. */
const plain = (n) => (n === undefined || n === null || n === "" ? "?" : String(n).replace(/^0+(?=.)/, ""));

export const showDay = (epoch) => {
  if (!epoch) return blank;
  const d = new Date(epoch);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/** "2024-02-01" to "01/02/2024", without a time zone. */
export const showBirthDate = (iso) => (iso ? iso.split("-").reverse().join("/") : blank);

/** The rows of the comparison: label code, both values, and whether they differ. */
export const rows = (keep, duplicate, text) => {
  const gender = (c) => (c?.gender ? text(`DEDUPE_GENDER_${c.gender}`) : blank);
  const row = (code, a, b, compare = true) => ({
    code,
    keep: a,
    duplicate: b,
    differs: compare && a.toLowerCase() !== b.toLowerCase(),
  });
  return [
    row("DEDUPE_NAME", keep?.name || blank, duplicate?.name || blank),
    row("DEDUPE_BIRTH_DATE", showBirthDate(keep?.birthDate), showBirthDate(duplicate?.birthDate)),
    row("DEDUPE_GENDER", gender(keep), gender(duplicate)),
    row("DEDUPE_VILLAGE", text(keep?.locality || blank), text(duplicate?.locality || blank)),
    row("DEDUPE_REGISTERED", showDay(keep?.registeredAt), showDay(duplicate?.registeredAt), false),
  ];
};

/** One line for each dose. Null if HCM did not answer. */
export const doseLines = (child, text) => {
  if (!child?.doses) return null;
  return [...child.doses]
    .sort((a, b) => a.givenAt - b.givenAt)
    .map((d) => {
      const code = `DEDUPE_TASK_${d.status}`;
      const status = text(code) === code ? (d.status || "").toLowerCase().replaceAll("_", " ") : text(code);
      return `${text("DEDUPE_DOSE", { cycle: plain(d.cycle), dose: plain(d.dose) })}: ${status}, ${showDay(d.givenAt)}`;
    });
};

/** True if both records have a given dose with the same cycle and number. After a merge, that is a double dose. */
export const haveSameDose = (keep, duplicate) => {
  const given = (child) =>
    (child?.doses || [])
      .filter((d) => d.status === "ADMINISTRATION_SUCCESS" && d.cycle && d.dose)
      .map((d) => `${plain(d.cycle)}/${plain(d.dose)}`);
  const first = new Set(given(keep));
  return given(duplicate).some((dose) => first.has(dose));
};
