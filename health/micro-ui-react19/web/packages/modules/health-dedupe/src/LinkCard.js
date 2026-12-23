import React from "react";
import { Button } from "@egovernments/digit-ui-components";
import { doseLines, haveSameDose, rows } from "./values";
import { css } from "./styles";

const Doses = ({ child, text }) => {
  const lines = doseLines(child, text);
  if (lines === null) return <span style={css.warning}>{text("DEDUPE_DOSES_UNKNOWN")}</span>;
  if (lines.length === 0) return text("DEDUPE_NO_DOSES");
  return lines.map((line, i) => <div key={i}>{line}</div>);
};

/** Two records side by side. The actions depend on the status of the link. */
const LinkCard = ({ link, text, selected, onSelect, onAction, disabled }) => {
  const { keep, duplicate, status } = link;
  const canUndo = status === "MERGED" || status === "MERGING";
  const canApprove = ["PROPOSED", "BLOCKED", "REJECTED", "UNDONE"].includes(status);
  const canReject = ["PROPOSED", "BLOCKED"].includes(status);
  const button = (action, variation) => (
    <Button
      key={action}
      type="button"
      size="medium"
      variation={variation}
      isDisabled={disabled}
      label={text(`DEDUPE_${action}`)}
      title={text(`DEDUPE_${action}`)}
      onClick={() => onAction([link.id], action)}
    />
  );
  return (
    <section style={css.card} data-testid="dedupe-link">
      <div style={css.cardTop}>
        {onSelect && (
          <label style={css.check}>
            <input type="checkbox" checked={selected} disabled={disabled} onChange={() => onSelect(link.id)} />
            {text("DEDUPE_SELECT")}
          </label>
        )}
        <span>{text("DEDUPE_NAME_MATCH", { percent: Math.round(link.score * 100) })}</span>
        {link.doubleDose && <strong style={css.alert}>{text("DEDUPE_DOUBLE_DOSE")}</strong>}
        {canApprove && haveSameDose(keep, duplicate) && <strong style={css.alert}>{text("DEDUPE_SAME_DOSE")}</strong>}
        {link.reason && <span style={css.warning}>{link.reason}</span>}
      </div>
      <div style={css.scroll}>
        <table style={css.table}>
          <thead>
            <tr>
              <th style={css.label} />
              <th style={css.cell} scope="col">{text("DEDUPE_KEEP")}</th>
              <th style={css.cell} scope="col">{text("DEDUPE_DUPLICATE")}</th>
            </tr>
          </thead>
          <tbody>
            {rows(keep, duplicate, text).map((row) => (
              <tr key={row.code}>
                <th style={css.label} scope="row">{text(row.code)}</th>
                <td style={css.cell}>{row.keep}</td>
                <td style={row.differs ? { ...css.cell, ...css.differs } : css.cell}>
                  {row.duplicate}
                  {row.differs && <span style={css.hint}> ({text("DEDUPE_DIFFERENT")})</span>}
                </td>
              </tr>
            ))}
            <tr>
              <th style={css.label} scope="row">{text("DEDUPE_DOSES")}</th>
              <td style={css.cell}><Doses child={keep} text={text} /></td>
              <td style={css.cell}><Doses child={duplicate} text={text} /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={css.actions}>
        {canReject && button("REJECT", "secondary")}
        {canUndo && button("UNDO", "secondary")}
        {canApprove && button("APPROVE", "primary")}
      </div>
    </section>
  );
};

export default LinkCard;
