import type { Metadata } from "next";
import { Download, Gauge, Package, UsersRound } from "lucide-react";
import { requirePortalAdmin } from "@/lib/portal/admin/auth";
import {
  CLOSE_BUCKET_LABEL,
  demandRows,
  getDemandLines,
  type CloseBucket,
} from "@/lib/portal/admin/contractor-pipeline";
import { dateShort, money0, num } from "@/lib/portal/admin/format";
import { earliest, STALE_QUOTE_DAYS } from "@/lib/contractor/pipeline-shared";
import { BUTTON } from "@/components/portal/admin/styles";
import {
  BackLink,
  CellLink,
  Empty,
  InfoTip,
  PageHeader,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@/components/portal/admin/ui";
import { PageBox } from "@/components/portal/admin/PageBox";
import { PagePanel, PanelStat } from "@/components/portal/admin/PagePanel";

export const metadata: Metadata = { title: "Demand for Thermo" };

const BUCKETS: readonly CloseBucket[] = [
  "won",
  "week",
  "month",
  "later",
  "unknown",
];

/** "1,250 gal", or units for products not sold by the gallon. */
function amount(gallons: number | null, units: number): string {
  return gallons === null
    ? `${num(units)} unit${units === 1 ? "" : "s"}`
    : `${num(Math.round(gallons))} gal`;
}

/**
 * Demand for Thermo: every contractor's open Crazy Seal quotes, added up by
 * product and size in gallons, with when they're likely to be ordered (a won
 * job any day; else the job's expected close; else the end of the held
 * price), so Thermo's supply chain can stay ahead of inventory. Also by
 * contractor, and as a CSV of every quote line.
 */
export default async function DemandPage() {
  await requirePortalAdmin("contractors");
  const now = new Date().getTime();
  const lines = await getDemandLines(now);
  const rows = demandRows(lines);
  const quoteIds = new Set(lines.map((l) => l.quoteId));
  const gallons = lines.reduce((s, l) => s + (l.gallons ?? 0), 0);
  const soon = lines
    .filter(
      (l) => l.bucket === "won" || l.bucket === "week" || l.bucket === "month",
    )
    .reduce((s, l) => s + (l.gallons ?? 0), 0);
  const value = lines.reduce((s, l) => s + l.lineTotal, 0);

  const byContractor = new Map<
    string,
    {
      id: string;
      name: string;
      quotes: Set<string>;
      gallons: number;
      value: number;
      close: string | null;
    }
  >();
  for (const l of lines) {
    let c = byContractor.get(l.contractorId);
    if (!c)
      byContractor.set(
        l.contractorId,
        (c = {
          id: l.contractorId,
          name: l.contractorName,
          quotes: new Set(),
          gallons: 0,
          value: 0,
          close: null,
        }),
      );
    c.quotes.add(l.quoteId);
    c.gallons += l.gallons ?? 0;
    c.value += l.lineTotal;
    if (l.expectedClose) c.close = earliest(c.close, l.expectedClose);
  }
  const contractors = [...byContractor.values()].sort(
    (a, b) => b.gallons - a.gallons || b.value - a.value,
  );

  return (
    <>
      <BackLink href="/portal/admin/dealers/contractors/">Contractors</BackLink>
      <PageHeader
        title="Demand for Thermo"
        help={{
          what: "What contractors have quoted with us but not ordered yet, added up by product and size, so Thermo can plan stock ahead of the orders.",
          points: [
            `Only contractors’ quotes that are still open count: not ordered, lost or cancelled ones, and not homeowners’ quotes. A quote whose held price ran out more than ${STALE_QUOTE_DAYS} days ago is left out too, unless its job is won.`,
            "“When” uses the best clue each quote has: a won job could order any day; else the job’s expected close date; else the day the held price runs out. When that date has passed, the quote is under “No date to go on”.",
            "Gallons come from each product’s size (a 5 gallon pail is 5). Products not sold by the gallon, like caulk and tape, are counted in units.",
            "Download CSV gives every quote line, for a spreadsheet.",
            "The tabs in the box switch between products and contractors. The totals are in the panel on the right (the Summary button on smaller screens).",
          ],
        }}
        actions={
          <span className="flex items-center gap-0.5">
            <a
              href="/portal/admin/dealers/contractors/demand/csv/"
              className={BUTTON.default}
              download
            >
              <Download className="h-3.5 w-3.5" /> Download CSV
            </a>
            <InfoTip
              label="Download CSV"
              help="A spreadsheet file with one row per product line on every open contractor quote: contractor, quote, status, job stage, expected close, product, size, quantity, gallons and amount."
            />
          </span>
        }
      />

      <PagePanel
        title="Demand for Thermo"
        help={{
          what: "What contractors have quoted with us but not ordered yet, added up.",
          points: [
            "These count every open contractor quote, whichever tab the box shows.",
          ],
        }}
      >
        <PanelStat
          hero
          label="Gallons quoted"
          value={num(Math.round(gallons))}
          sub={`on ${num(quoteIds.size)} open quote${quoteIds.size === 1 ? "" : "s"}`}
          help="All the gallons on contractors’ open quotes, added up."
        />
        <PanelStat
          label="Likely within 30 days"
          value={`${num(Math.round(soon))} gal`}
          sub="won jobs, and dates within 30 days"
          help="Gallons on quotes for won jobs, plus quotes whose expected close or held price ends within 30 days."
        />
        <PanelStat
          label="Quoted value"
          value={money0(value)}
          sub="what the contractors would pay"
          help="The open quotes’ product lines added up, at the contractors’ prices (before shipping)."
        />
        <PanelStat
          label="Contractors"
          value={num(contractors.length)}
          sub="with open quotes"
          help="How many contractors have at least one open quote."
        />
      </PagePanel>

      <PageBox
        icon={<Gauge />}
        tabsLabel="Demand by"
        views={[
          {
            id: "products",
            label: "By product",
            icon: <Package />,
            count: rows.length,
            title: "Open quotes by product",
            meta: rows.length
              ? `${num(rows.length)} product${rows.length === 1 ? "" : "s"} and sizes`
              : undefined,
            help: "Each product and size on open contractor quotes, most gallons first, split by when they’re likely to be ordered.",
            content: (
              <>
                {rows.length ? (
                  <Table>
                    <THead>
                      <Th>Product</Th>
                      <Th align="right" className="hidden @lg:table-cell">
                        Quotes
                      </Th>
                      <Th
                        align="right"
                        help="The total amount quoted: gallons, or units for products not sold by the gallon."
                      >
                        Amount
                      </Th>
                      {BUCKETS.map((b) => (
                        <Th
                          key={b}
                          align="right"
                          className={
                            b === "won" || b === "month"
                              ? "hidden @md:table-cell"
                              : "hidden @2xl:table-cell"
                          }
                          help={bucketHelp(b)}
                        >
                          {CLOSE_BUCKET_LABEL[b]}
                        </Th>
                      ))}
                      <Th
                        className="hidden @4xl:table-cell"
                        help="The earliest expected close among the quotes with this product."
                      >
                        Earliest
                      </Th>
                    </THead>
                    <TBody>
                      {rows.map((r) => (
                        <Tr key={r.key}>
                          <Td className="max-w-[16rem]">
                            <span className="block truncate font-semibold text-adm-ink">
                              {r.product}
                            </span>
                            {r.variant && (
                              <span className="block truncate text-[11px] text-adm-muted">
                                {r.variant}
                              </span>
                            )}
                            {/* Narrow panels hide the "when" columns: the 30-day total here instead. */}
                            {r.byBucket.won +
                              r.byBucket.week +
                              r.byBucket.month >
                              0 && (
                              <span className="block truncate text-[11px] text-adm-muted @md:hidden">
                                {num(
                                  Math.round(
                                    r.byBucket.won +
                                      r.byBucket.week +
                                      r.byBucket.month,
                                  ),
                                )}{" "}
                                {r.gallons === null ? "units" : "gal"} likely
                                within 30 days
                              </span>
                            )}
                          </Td>
                          <Td
                            align="right"
                            muted
                            className="hidden @lg:table-cell"
                          >
                            {num(r.quotes)}
                          </Td>
                          <Td
                            align="right"
                            className="font-semibold text-adm-ink"
                          >
                            {amount(r.gallons, r.quantity)}
                          </Td>
                          {BUCKETS.map((b) => (
                            <Td
                              key={b}
                              align="right"
                              muted
                              className={
                                b === "won" || b === "month"
                                  ? "hidden @md:table-cell"
                                  : "hidden @2xl:table-cell"
                              }
                            >
                              {r.byBucket[b]
                                ? num(Math.round(r.byBucket[b]))
                                : "—"}
                            </Td>
                          ))}
                          <Td muted className="hidden @4xl:table-cell">
                            {r.earliestClose ? dateShort(r.earliestClose) : "—"}
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <Empty>
                    No open contractor quotes yet. When contractors quote in
                    their portal, or we quote for them, the products show here.
                  </Empty>
                )}
              </>
            ),
          },
          {
            id: "contractors",
            label: "By contractor",
            icon: <UsersRound />,
            count: contractors.length,
            title: "Open quotes by contractor",
            help: "Each contractor with open quotes, most gallons first, with the earliest date one of them is likely to order. Click a name to open their record and its Pipeline tab.",
            content: (
              <>
                {contractors.length ? (
                  <Table>
                    <THead>
                      <Th>Contractor</Th>
                      <Th align="right">Quotes</Th>
                      <Th align="right">Gallons</Th>
                      <Th align="right" className="hidden @md:table-cell">
                        Value
                      </Th>
                      <Th
                        className="hidden @lg:table-cell"
                        help="The earliest expected close among their open quotes."
                      >
                        Earliest
                      </Th>
                    </THead>
                    <TBody>
                      {contractors.map((c) => (
                        <Tr key={c.id}>
                          <Td className="max-w-[16rem]">
                            <CellLink
                              href={`/portal/admin/dealers/contractors/${c.id}/`}
                              className="block truncate"
                            >
                              {c.name}
                            </CellLink>
                          </Td>
                          <Td align="right" muted>
                            {num(c.quotes.size)}
                          </Td>
                          <Td
                            align="right"
                            className="font-semibold text-adm-ink"
                          >
                            {num(Math.round(c.gallons))}
                          </Td>
                          <Td
                            align="right"
                            muted
                            className="hidden @md:table-cell"
                          >
                            {money0(c.value)}
                          </Td>
                          <Td muted className="hidden @lg:table-cell">
                            {c.close ? dateShort(c.close) : "—"}
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <Empty>No contractor has an open quote.</Empty>
                )}
              </>
            ),
          },
        ]}
      />
    </>
  );
}

function bucketHelp(b: CloseBucket): string {
  switch (b) {
    case "won":
      return "Gallons (or units) on quotes for jobs the contractor has won: they could order any day.";
    case "week":
      return "Expected close, or the held price’s end, within the next 7 days.";
    case "month":
      return "Expected close, or the held price’s end, in 8 to 30 days.";
    case "later":
      return "Expected close more than 30 days away.";
    case "unknown":
      return "The held price ran out, or the job’s expected close date has passed, so there’s nothing to go on.";
  }
}
