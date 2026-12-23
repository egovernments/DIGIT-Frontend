import React, { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button, Loader, PopUp, Toast } from "@egovernments/digit-ui-components";
import LinkCard from "./LinkCard";
import { decideLinks, errorCode, PAGE_SIZE, searchLinks } from "./api";
import { css } from "./styles";
import { useText } from "./useText";
import { MESSAGES } from "./messages";

const STATUSES = ["PROPOSED", "MERGING", "MERGED", "BLOCKED", "REJECTED", "UNDOING", "UNDONE"];

const ReviewPage = () => {
  const text = useText();
  const [status, setStatus] = useState("PROPOSED");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState([]);
  const [ask, setAsk] = useState(null); // { ids, action }
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);

  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["DEDUPE_LINKS", Digit.ULBService.getCurrentTenantId(), status, page],
    queryFn: () => searchLinks(status, page),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const links = data?.links || [];
  const total = data?.total || 0;
  const canSelect = status === "PROPOSED";

  // The last pair of the last page got a decision.
  useEffect(() => {
    if (data && links.length === 0 && page > 0) setPage(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
  }, [data]);

  const open = (nextStatus, nextPage) => {
    setSelected([]);
    setStatus(nextStatus);
    setPage(nextPage);
  };

  const reasonOf = (code) => text(MESSAGES[`DEDUPE_ERROR_${code}`] ? `DEDUPE_ERROR_${code}` : "DEDUPE_ERROR");

  const decide = async () => {
    setSaving(true);
    try {
      const results = await decideLinks(ask.ids, ask.action, note.trim());
      const failed = results.filter((r) => r.code);
      const count = results.length - failed.length;
      setToast(
        failed.length
          ? { type: "warning", label: text("DEDUPE_PARTLY_DONE", { count, failed: failed.length, reason: reasonOf(failed[0].code) }) }
          : { type: "success", label: text("DEDUPE_DONE", { count }) }
      );
    } catch (e) {
      setToast({ type: "error", label: reasonOf(errorCode(e)) });
    }
    setSaving(false);
    setAsk(null);
    setNote("");
    setSelected([]);
    refetch();
  };

  const toggle = (id) => setSelected((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  const button = (label, onClick, isDisabled, variation = "secondary") => (
    <Button key={label} type="button" size="medium" variation={variation} label={label} title={label} isDisabled={isDisabled} onClick={onClick} />
  );
  const busy = isFetching || saving;

  return (
    <div style={css.page}>
      <Link to={`/${window?.contextPath}/employee`}>{text("DEDUPE_HOME")}</Link>
      <h1 style={css.title}>{text("DEDUPE_TITLE")}</h1>
      <div style={css.tabs}>
        {STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={s === status} style={s === status ? { ...css.tab, ...css.tabActive } : css.tab} onClick={() => open(s, 0)}>
            {text(`DEDUPE_STATUS_${s}`)}
          </button>
        ))}
      </div>
      <div style={css.bar}>
        {canSelect && links.length > 0 && (
          <>
            <label style={css.check}>
              <input
                type="checkbox"
                disabled={busy}
                checked={selected.length === links.length}
                onChange={() => setSelected(selected.length === links.length ? [] : links.map((l) => l.id))}
              />
              {text("DEDUPE_SELECT_ALL")}
            </label>
            {button(text("DEDUPE_REJECT_SELECTED", { count: selected.length }), () => setAsk({ ids: selected, action: "REJECT" }), busy || !selected.length)}
            {button(text("DEDUPE_APPROVE_SELECTED", { count: selected.length }), () => setAsk({ ids: selected, action: "APPROVE" }), busy || !selected.length, "primary")}
          </>
        )}
        {button(text("DEDUPE_REFRESH"), () => { setSelected([]); refetch(); }, busy)}
      </div>

      {isFetching && <Loader />}
      {!isFetching && error && <p role="alert" style={css.warning}>{reasonOf(errorCode(error))}</p>}
      {!isFetching && !error && links.length === 0 && <p>{text("DEDUPE_EMPTY")}</p>}
      {!isFetching && !error && links.map((link) => (
        <LinkCard
          key={link.id}
          link={link}
          text={text}
          disabled={busy}
          selected={selected.includes(link.id)}
          onSelect={canSelect ? toggle : undefined}
          onAction={(ids, action) => setAsk({ ids, action })}
        />
      ))}

      {total > PAGE_SIZE && (
        <div style={css.bar}>
          {button(text("DEDUPE_PREVIOUS"), () => open(status, page - 1), busy || page === 0)}
          <span>{text("DEDUPE_RANGE", { from: page * PAGE_SIZE + 1, to: Math.min(total, (page + 1) * PAGE_SIZE), total })}</span>
          {button(text("DEDUPE_NEXT"), () => open(status, page + 1), busy || (page + 1) * PAGE_SIZE >= total)}
        </div>
      )}

      {ask && (
        <PopUp
          type="default"
          heading={text(`DEDUPE_CONFIRM_${ask.action}`, { count: ask.ids.length })}
          onClose={() => !saving && setAsk(null)}
          onOverlayClick={() => !saving && setAsk(null)}
          footerChildren={[
            button(text("DEDUPE_CANCEL"), () => setAsk(null), saving),
            button(text("DEDUPE_CONFIRM"), decide, saving, "primary"),
          ]}
        >
          <p>{text(`DEDUPE_CONFIRM_${ask.action}_TEXT`)}</p>
          <label>
            {text("DEDUPE_NOTE")}
            <textarea style={css.note} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </label>
        </PopUp>
      )}
      {toast && <Toast type={toast.type} label={toast.label} isDleteBtn={true} onClose={() => setToast(null)} />}
    </div>
  );
};

export default ReviewPage;
