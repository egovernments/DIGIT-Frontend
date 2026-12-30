import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";

const KEYS = I18N_KEYS.COMMODITY_MANAGEMENT;

/**
 * Pagination control for cursor-paged tables (contract §3.1).
 *
 * The default react-data-table-component footer offers first/previous/next/last
 * and a page count. None of that survives cursor paging:
 *
 *   - Each page is reached only by replaying the token from the page before it,
 *     so there is no way to jump to page N and no way to reach the last page.
 *   - Previous works only because the caller keeps the tokens already seen.
 *
 * Offering a disabled "last page" button would be worse than offering none, so
 * this component renders just a range, a page-size selector, and the two moves
 * that cursor paging can actually make.
 */
const CursorPagination = ({
  pageIndex = 0,
  pageSize = 10,
  rowCount = 0,
  total,
  canNext = false,
  canPrev = false,
  onNext,
  onPrev,
  onPageSizeChange,
  rowsPerPageOptions = [10, 20, 50, 100],
  isFetching = false,
  rangeLabel,
}) => {
  const { t } = useTranslation();

  const first = rowCount === 0 ? 0 : pageIndex * pageSize + 1;
  const last = rowCount === 0 ? 0 : first + rowCount - 1;

  // `total` comes from trackTotalHits on page 1. It is absent when the result
  // ran past 10,000 without that flag, in which case show the range alone
  // rather than inventing a denominator.
  //
  // `rangeLabel` overrides the arithmetic entirely, for a caller whose page
  // size does not count table rows. §3.4 pages by FACILITY, and one facility
  // with three products is three rows, so deriving a position from rowCount
  // there would produce a range wider than the page it describes.
  const range =
    rangeLabel !== undefined && rangeLabel !== null
      ? rangeLabel
      : typeof total === "number"
      ? `${first}-${last} / ${total}`
      : `${first}-${last}`;

  return (
    <div className="commodity-cursor-pagination">
      {typeof onPageSizeChange === "function" && (
        <span className="commodity-cursor-pagination-size">
          <label htmlFor="commodity-rows-per-page">
            {t(I18N_KEYS.APP_CONFIGURATION.CS_COMMON_ROWS_PER_PAGE)}
          </label>
          <select
            id="commodity-rows-per-page"
            value={pageSize}
            disabled={isFetching}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
          >
            {rowsPerPageOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </span>
      )}

      <span className="commodity-cursor-pagination-range">{range}</span>

      <Button
        type="button"
        variation="secondary"
        size="small"
        label={t(KEYS.HCM_PAGINATION_PREVIOUS)}
        onClick={onPrev}
        isDisabled={!canPrev || isFetching}
      />
      <Button
        type="button"
        variation="secondary"
        size="small"
        label={t(KEYS.HCM_PAGINATION_NEXT)}
        onClick={onNext}
        isDisabled={!canNext || isFetching}
      />
    </div>
  );
};

export default CursorPagination;
