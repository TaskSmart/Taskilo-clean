/**
 * The page every saved Coach report shows. It carries no figures: the server binds the owner's
 * report data to its source each time the owner opens it, so the stored page holds no health data.
 */
export const COACH_REPORT_PAGE_SOURCE = `/* page-sources
{"coach-report": {"snapshot": null}}
*/
const number = (value) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });
const day = (date) =>
  new Date(date + "T00:00:00Z").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

export default function CoachReport() {
  const report = useSource("coach-report").value;
  if (!report) return null;
  const { labels } = report;
  // An estimate reads as Today shows it: approximately, with a note saying why.
  const amount = (value, estimated) =>
    (estimated ? "≈ " : "") + (labels.unit ? number(value) + " " + labels.unit : number(value));
  const estimated = report.days.some((entry) => entry.estimated);
  const metrics = [];
  if (report.total !== null) metrics.push({ value: amount(report.total, estimated), label: labels.total });
  if (report.average !== null) metrics.push({ value: amount(report.average, estimated), label: labels.average });
  // Every day keeps its place; a day with nothing recorded breaks the line instead of bridging it.
  const points = report.days.map((entry) => ({ label: day(entry.date), value: entry.value }));
  const recorded = report.days.filter((entry) => entry.value !== null).length;
  const partial = report.days.some((entry) => entry.partial);
  return (
    <Page title={labels.metric} summary={day(report.from) + " – " + day(report.through)}>
      {metrics.length ? <Metrics metrics={metrics} /> : <Text>{labels.empty}</Text>}
      {partial ? <Callout tone="warning">{labels.partial}</Callout> : null}
      {estimated && labels.estimated ? <Text>{labels.estimated}</Text> : null}
      {recorded > 1 ? (
        <Section heading={labels.metric}>
          <LineChart points={points} unit={labels.unit} />
        </Section>
      ) : null}
      {report.entries.length ? (
        <Section heading={labels.entries}>
          <Table
            columns={[labels.date, labels.entry, labels.metric]}
            rows={report.entries.map((entry) => [day(entry.date), entry.name, amount(entry.value, entry.estimated)])}
          />
        </Section>
      ) : null}
    </Page>
  );
}
`;
