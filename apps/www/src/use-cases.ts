export const USE_CASE_CATEGORIES = [
  "Work & operations",
  "Sales & customers",
  "Finance & admin",
  "People & hiring",
  "Engineering",
  "Marketing & research",
] as const;

export type UseCaseCategory = (typeof USE_CASE_CATEGORIES)[number];

export type UseCaseStep = {
  title: string;
  body: string;
};

export type UseCaseCompanionId =
  | "bleuy"
  | "ember"
  | "forti"
  | "sunny"
  | "ripple"
  | "mochi"
  | "oyama"
  | "luna"
  | "sprout";

export type TaskiloUseCase = {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  category: UseCaseCategory;
  companion: string;
  companionId: UseCaseCompanionId;
  outcome: string;
  setupTime: string;
  cadence: string;
  apps: string[];
  modes: string[];
  permissions: string[];
  guardrail: string;
  starterInstruction: string;
  steps: UseCaseStep[];
  keywords: string[];
  reviewed: string;
};

export const TASKILO_USE_CASES: TaskiloUseCase[] = [
  {
    slug: "ai-inbox-manager",
    title: "Clear an overloaded inbox without losing important messages",
    shortTitle: "AI inbox manager",
    description:
      "Sort incoming mail, archive routine noise, prepare replies in your voice, and hold uncertain or sensitive messages for review.",
    category: "Work & operations",
    companion: "Inbox Manager",
    companionId: "bleuy",
    outcome: "A prioritized inbox with routine replies drafted and exceptions waiting for you.",
    setupTime: "15–25 minutes",
    cadence: "Hourly or every weekday morning",
    apps: ["Gmail", "Outlook", "Calendar"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: ["Read selected mailboxes", "Draft replies", "Archive approved categories"],
    guardrail:
      "Sending stays behind approval until you explicitly allow a narrow class of replies.",
    starterInstruction:
      "Review unread email since the previous run. Archive newsletters and automated receipts, draft routine scheduling and acknowledgement replies in my voice, and place anything involving money, contracts, complaints, or uncertainty in a review list. Do not send unless the rule has already been approved.",
    steps: [
      {
        title: "Connect mail",
        body: "Choose the mailbox Taskilo may read and the folders it may change.",
      },
      {
        title: "Teach the boundary",
        body: "List messages that may be archived, drafted, escalated, or never touched.",
      },
      {
        title: "Review the first sweep",
        body: "Inspect the proposed actions and correct the companion before enabling a routine.",
      },
      {
        title: "Schedule safely",
        body: "Run the sweep on a schedule while sensitive actions continue to require approval.",
      },
    ],
    keywords: ["email", "inbox", "gmail", "outlook", "reply", "archive", "newsletter", "calendar"],
    reviewed: "2026-10-20",
  },
  {
    slug: "ai-sales-prospecting",
    title: "Research and score sales prospects overnight",
    shortTitle: "Sales prospecting",
    description:
      "Research a target account list, find live buying signals, rank prospects, and prepare outreach for review before the next workday.",
    category: "Sales & customers",
    companion: "Sales Outbound",
    companionId: "ember",
    outcome:
      "A ranked account list with source-backed notes and personalized drafts ready for review.",
    setupTime: "25–40 minutes",
    cadence: "Nightly or on demand",
    apps: ["HubSpot", "Browser", "LinkedIn", "Email"],
    modes: ["Taskilo Cloud", "Desktop", "Self-hosted — coming soon"],
    permissions: [
      "Read selected CRM lists",
      "Browse public company sources",
      "Create CRM notes and drafts",
    ],
    guardrail: "Taskilo prepares research and drafts; no outreach is sent without approval.",
    starterInstruction:
      "Research the accounts in my selected CRM list. Score each account using recent funding, hiring, product launches, and the qualification rules I provide. Cite the source for every live signal. Draft personalized outreach for the strongest prospects, but do not send anything.",
    steps: [
      {
        title: "Choose the list",
        body: "Select a CRM view or upload the accounts you want researched.",
      },
      {
        title: "Define fit",
        body: "Give Taskilo your ideal customer profile, exclusions, and scoring rules.",
      },
      {
        title: "Inspect evidence",
        body: "Review the sources and adjust the score for weak or stale signals.",
      },
      {
        title: "Approve drafts",
        body: "Keep outreach in a review queue until a person approves it.",
      },
    ],
    keywords: ["sales", "leads", "prospects", "crm", "hubspot", "linkedin", "outreach", "research"],
    reviewed: "2026-10-20",
  },
  {
    slug: "monday-executive-briefing",
    title: "Prepare a Monday executive briefing from scattered work",
    shortTitle: "Executive briefing",
    description:
      "Collect the latest decisions, risks, deadlines, and unanswered questions into one concise weekly briefing.",
    category: "Work & operations",
    companion: "Chief of Staff",
    companionId: "forti",
    outcome: "One source-linked briefing with priorities, blockers, owners, and decisions needed.",
    setupTime: "20–35 minutes",
    cadence: "Every Monday morning",
    apps: ["Slack", "Notion", "Calendar", "Google Drive"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: [
      "Read approved channels and documents",
      "Read calendar events",
      "Draft a briefing document",
    ],
    guardrail:
      "The companion summarizes approved sources and labels assumptions instead of inventing missing status.",
    starterInstruction:
      "Every Monday, prepare a one-page briefing from the approved project channels, meeting notes, calendar, and operating documents. Include completed work, this week's priorities, blockers, deadlines, owners, and decisions I need to make. Link every material claim to its source and label missing information.",
    steps: [
      {
        title: "Select sources",
        body: "Choose the channels, folders, calendars, and documents that represent current work.",
      },
      {
        title: "Set the format",
        body: "Define the sections, length, timezone, and audience for the briefing.",
      },
      {
        title: "Check one draft",
        body: "Confirm that names, dates, risks, and source links are reliable.",
      },
      {
        title: "Add the routine",
        body: "Schedule preparation before the weekly leadership meeting.",
      },
    ],
    keywords: [
      "briefing",
      "chief of staff",
      "weekly",
      "monday",
      "slack",
      "notion",
      "calendar",
      "leadership",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "ai-expense-reconciliation",
    title: "Match receipts to expenses and prepare the monthly report",
    shortTitle: "Expense reconciliation",
    description:
      "Collect receipts, match them to charges, flag missing evidence, and prepare an expense report without guessing.",
    category: "Finance & admin",
    companion: "Expense Manager",
    companionId: "sunny",
    outcome:
      "A reconciled expense packet with unmatched charges and policy exceptions clearly flagged.",
    setupTime: "20–30 minutes",
    cadence: "Weekly or month end",
    apps: ["Gmail", "Google Drive", "QuickBooks", "Expensify"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: [
      "Read receipt folders and email",
      "Read selected transactions",
      "Draft an expense report",
    ],
    guardrail: "Taskilo never fabricates a receipt, category, tax treatment, or business purpose.",
    starterInstruction:
      "Match receipts in the approved mailbox and drive folder to the selected transactions. Use amount, merchant, currency, and date as evidence. Prepare the expense report, and place unmatched charges, duplicate receipts, policy exceptions, and uncertain categories in a review list. Never guess missing details.",
    steps: [
      {
        title: "Connect evidence",
        body: "Select the receipt mailbox, drive folder, and expense system.",
      },
      {
        title: "Load the policy",
        body: "Add allowed categories, thresholds, currencies, and required fields.",
      },
      {
        title: "Review exceptions",
        body: "Resolve unmatched charges and uncertain tax or business-purpose fields.",
      },
      {
        title: "Export the packet",
        body: "Generate a report only after the exception list is cleared or acknowledged.",
      },
    ],
    keywords: [
      "expense",
      "receipt",
      "quickbooks",
      "expensify",
      "finance",
      "reconciliation",
      "accounting",
      "report",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "ai-candidate-screening",
    title: "Screen applicants against evidence-based hiring criteria",
    shortTitle: "Candidate screening",
    description:
      "Read applications consistently, build a source-backed shortlist, and prepare introductions without making the hiring decision.",
    category: "People & hiring",
    companion: "Talent Scout",
    companionId: "ripple",
    outcome: "A consistent shortlist that shows exactly which evidence met each job criterion.",
    setupTime: "25–40 minutes",
    cadence: "On demand or twice weekly",
    apps: ["Ashby", "Greenhouse", "Google Drive", "Email"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: [
      "Read applications for one role",
      "Create private review notes",
      "Draft candidate messages",
    ],
    guardrail:
      "Protected characteristics are excluded, and a human remains responsible for every hiring decision.",
    starterInstruction:
      "Review candidates for the selected role using only the job-related criteria I provide. Quote the application evidence that supports each criterion, identify missing evidence, and create a shortlist for human review. Ignore protected characteristics. Draft introductions only after I approve the shortlist, and do not reject or contact anyone automatically.",
    steps: [
      {
        title: "Define criteria",
        body: "Turn the role requirements into observable, job-related evidence.",
      },
      {
        title: "Restrict access",
        body: "Give Taskilo access only to applicants for the selected role.",
      },
      {
        title: "Audit the shortlist",
        body: "Review citations, missing evidence, and inconsistent scoring.",
      },
      {
        title: "Approve communication",
        body: "Keep all candidate messages in draft until a person approves them.",
      },
    ],
    keywords: [
      "hiring",
      "recruiting",
      "candidate",
      "applicant",
      "resume",
      "ashby",
      "greenhouse",
      "talent",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "customer-renewal-watch",
    title: "Monitor customer renewals and prepare the next action",
    shortTitle: "Renewal watch",
    description:
      "Keep account context together, detect approaching renewals, summarize risk, and draft the right follow-up.",
    category: "Sales & customers",
    companion: "Account Manager",
    companionId: "mochi",
    outcome: "A renewal queue with customer history, risks, owners, and proposed next actions.",
    setupTime: "20–35 minutes",
    cadence: "Daily",
    apps: ["HubSpot", "Salesforce", "Slack", "Email", "Calendar"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: [
      "Read selected account records",
      "Read account communication",
      "Draft CRM notes and follow-ups",
    ],
    guardrail: "Pricing, commitments, contract changes, and customer messages require approval.",
    starterInstruction:
      "Review accounts renewing in the next 90 days. Summarize the current contract, product usage signals available to me, open support concerns, stakeholders, previous commitments, and next meeting. Rank renewal risk with cited evidence and draft the next internal or customer action. Do not change pricing, make commitments, or contact the customer without approval.",
    steps: [
      {
        title: "Choose accounts",
        body: "Select the portfolio and renewal window the companion may monitor.",
      },
      {
        title: "Connect context",
        body: "Add the CRM, approved communication channels, and relevant customer records.",
      },
      {
        title: "Define risk",
        body: "Specify the signals that should raise, lower, or leave risk unknown.",
      },
      {
        title: "Review each action",
        body: "Approve external communication and contractual decisions individually.",
      },
    ],
    keywords: [
      "renewal",
      "customer success",
      "account",
      "crm",
      "salesforce",
      "hubspot",
      "contract",
      "churn",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "software-bug-triage",
    title: "Reproduce and triage a software bug with a local coding agent",
    shortTitle: "Software bug triage",
    description:
      "Use Codex CLI or Claude Code on a selected local workspace to reproduce an issue, explain the cause, and prepare a bounded fix.",
    category: "Engineering",
    companion: "Coding Agent",
    companionId: "oyama",
    outcome:
      "A reproducible issue report, likely cause, focused diff, and test evidence for review.",
    setupTime: "15–30 minutes",
    cadence: "On demand",
    apps: ["Codex CLI", "Claude Code", "GitHub", "Local workspace"],
    modes: ["Desktop", "Local CLI"],
    permissions: [
      "Read an approved folder",
      "Run approved development commands",
      "Edit within the granted workspace",
    ],
    guardrail:
      "The local bridge uses folder grants and Taskilo approvals; destructive or external actions stay blocked.",
    starterInstruction:
      "In the selected repository, reproduce the reported issue before changing code. Identify the smallest responsible component, explain the cause with file references, propose a bounded fix, and add or update a regression test. Do not modify unrelated files, publish, push, or run destructive commands without approval.",
    steps: [
      {
        title: "Select the runtime",
        body: "Choose an authenticated Codex CLI or Claude Code installation on this computer.",
      },
      {
        title: "Grant one folder",
        body: "Give Taskilo access only to the repository needed for this issue.",
      },
      {
        title: "Set command policy",
        body: "Allow safe test commands and require approval for sensitive actions.",
      },
      {
        title: "Review the evidence",
        body: "Inspect reproduction steps, the diff, and passing regression tests before accepting the fix.",
      },
    ],
    keywords: [
      "bug",
      "code",
      "codex",
      "claude code",
      "developer",
      "github",
      "repository",
      "test",
      "debug",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "paid-media-monitoring",
    title: "Watch paid-media performance and surface costly changes",
    shortTitle: "Paid-media monitoring",
    description:
      "Compare spend and conversion signals, explain material changes, and prepare recommended actions for approval.",
    category: "Marketing & research",
    companion: "Paid Media",
    companionId: "luna",
    outcome: "A daily exception report showing where spend changed and which action needs review.",
    setupTime: "25–45 minutes",
    cadence: "Daily",
    apps: ["Google Ads", "Meta Ads", "Analytics", "Slack"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: [
      "Read campaign performance",
      "Read conversion analytics",
      "Draft recommendations and reports",
    ],
    guardrail:
      "Budget, bids, targeting, and campaign status never change without explicit approval.",
    starterInstruction:
      "Compare yesterday and the trailing seven days across the approved advertising and analytics accounts. Flag material changes in spend, conversion rate, acquisition cost, and tracking quality. Explain the evidence, separate data problems from performance problems, and recommend a next action. Do not change budgets, bids, targeting, creative, or campaign status without approval.",
    steps: [
      {
        title: "Connect read-only data",
        body: "Start with reporting access to advertising and analytics accounts.",
      },
      {
        title: "Set thresholds",
        body: "Define material changes, budget boundaries, and the conversion source of truth.",
      },
      {
        title: "Validate attribution",
        body: "Confirm that tracking issues are separated from real performance changes.",
      },
      {
        title: "Keep changes gated",
        body: "Review every proposed campaign action before execution.",
      },
    ],
    keywords: [
      "ads",
      "marketing",
      "paid media",
      "google ads",
      "meta ads",
      "campaign",
      "conversion",
      "analytics",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "daily-research-digest",
    title: "Turn trusted sources into a daily research digest",
    shortTitle: "Research digest",
    description:
      "Monitor a focused question, remove duplicates, summarize only material updates, and preserve links to the original evidence.",
    category: "Marketing & research",
    companion: "Research Companion",
    companionId: "sprout",
    outcome:
      "A short daily digest of genuinely new findings with citations and unresolved questions.",
    setupTime: "15–30 minutes",
    cadence: "Daily or weekly",
    apps: ["Browser", "RSS", "Google Drive", "Email"],
    modes: ["Taskilo Cloud", "Desktop", "Self-hosted — coming soon"],
    permissions: [
      "Browse approved domains and feeds",
      "Read selected documents",
      "Draft and store a digest",
    ],
    guardrail:
      "Every claim keeps a source link, and low-confidence or conflicting findings are labelled.",
    starterInstruction:
      "Monitor the approved sources for meaningful updates to my research question. Remove duplicates and restatements, distinguish new evidence from opinion, preserve the original source and publication date, and produce a concise digest with key findings, disagreements, and unanswered questions. Do not present an unsupported claim as fact.",
    steps: [
      {
        title: "Frame the question",
        body: "Write one bounded research question and define what counts as a useful update.",
      },
      {
        title: "Select sources",
        body: "Add authoritative domains, feeds, files, and exclusions.",
      },
      {
        title: "Inspect citations",
        body: "Check that important claims resolve to the cited source and date.",
      },
      {
        title: "Choose delivery",
        body: "Save the digest, send it to your inbox, or post it to an approved channel.",
      },
    ],
    keywords: ["research", "digest", "news", "monitor", "rss", "sources", "brief", "newsletter"],
    reviewed: "2026-10-20",
  },
  {
    slug: "meeting-follow-up",
    title: "Turn meeting decisions into accountable follow-up",
    shortTitle: "Meeting follow-up",
    description:
      "Extract decisions and action items from approved notes, confirm owners and deadlines, and prepare follow-up without inventing commitments.",
    category: "Work & operations",
    companion: "Chief of Staff",
    companionId: "forti",
    outcome:
      "A decision log and follow-up draft with explicit owners, dates, and unresolved items.",
    setupTime: "10–20 minutes",
    cadence: "After each selected meeting",
    apps: ["Calendar", "Zoom", "Google Meet", "Notion", "Slack"],
    modes: ["Taskilo Cloud", "Self-hosted — coming soon"],
    permissions: [
      "Read selected meeting notes or transcripts",
      "Read attendees and calendar context",
      "Draft tasks and follow-up",
    ],
    guardrail:
      "Unclear ownership or deadlines are returned as questions instead of being inferred.",
    starterInstruction:
      "From the approved meeting notes or transcript, extract decisions, action items, owners, deadlines, open questions, and risks. Quote the supporting passage for each item. If an owner or date is unclear, ask instead of guessing. Prepare the follow-up message and task list, but do not send or assign work until I approve it.",
    steps: [
      {
        title: "Choose meetings",
        body: "Limit the routine to selected calendars, meeting types, or tags.",
      },
      {
        title: "Select the record",
        body: "Use approved notes or transcripts and define the destination for tasks.",
      },
      {
        title: "Resolve ambiguity",
        body: "Answer questions about unclear owners, dates, and commitments.",
      },
      {
        title: "Approve follow-up",
        body: "Review the task list and message before anyone is notified.",
      },
    ],
    keywords: [
      "meeting",
      "notes",
      "transcript",
      "action items",
      "follow up",
      "zoom",
      "calendar",
      "tasks",
    ],
    reviewed: "2026-10-20",
  },
  {
    slug: "support-ticket-triage",
    title: "Sort new support tickets by urgency and prepare handoffs",
    shortTitle: "Support ticket triage",
    description:
      "Review new support tickets, group repeat reports, and flag issues that need a quick response.",
    category: "Sales & customers",
    companion: "Account Manager",
    companionId: "mochi",
    outcome: "A prioritized list of tickets with links, reasons, and suggested teams.",
    setupTime: "15–25 minutes",
    cadence: "At the start of each support shift",
    apps: ["Help desk", "Support handbook"],
    modes: ["Taskilo Cloud"],
    permissions: ["Read the selected support queue", "Read the support handbook"],
    guardrail: "The companion leaves ticket status, assignments, and customer replies to the team.",
    starterInstruction:
      "Review new tickets in the selected queue. Use our support handbook to suggest urgency and a team for each ticket. Group reports that describe the same issue and keep links to each ticket. Flag uncertain cases for review. Do not reply to customers or change any tickets.",
    steps: [
      {
        title: "Choose a queue",
        body: "Start with one queue or an export that your team has approved.",
      },
      {
        title: "Share your triage rules",
        body: "Provide the current priority guide and the teams that handle each type of issue.",
      },
      {
        title: "Review the first list",
        body: "Check suggested priorities, repeated reports, and unresolved questions.",
      },
      {
        title: "Use it at handoff",
        body: "Share the checked list with the next shift so they can assign the work.",
      },
    ],
    keywords: ["support tickets", "help desk", "queue", "triage", "handoff", "duplicate reports"],
    reviewed: "2026-12-02",
  },
  {
    slug: "vendor-invoice-watch",
    title: "See which vendor invoices are due this week",
    shortTitle: "Vendor invoice watch",
    description:
      "Check approved invoices against your tracker and flag upcoming due dates, overdue balances, and possible duplicates.",
    category: "Finance & admin",
    companion: "Expense Manager",
    companionId: "sunny",
    outcome: "A due-date list with amounts, source links, and items for finance to check.",
    setupTime: "15–25 minutes",
    cadence: "Weekly, before the payment run",
    apps: ["Invoice folder", "Payment tracker"],
    modes: ["Taskilo Cloud"],
    permissions: ["Read the approved invoice folder", "Read the payment tracker"],
    guardrail: "Finance reviews the list and handles any corrections or payments.",
    starterInstruction:
      "Compare approved invoices with the payment tracker. List unpaid invoices due in the next seven days and any overdue items. Include the vendor, invoice number, amount, due date, and source link. Flag possible duplicates and discrepancies separately. Do not edit records or make payments.",
    steps: [
      {
        title: "Select the sources",
        body: "Choose one approved invoice folder and its matching payment tracker.",
      },
      {
        title: "Set the date range",
        body: "Choose how far ahead to look and which tracker statuses count as paid.",
      },
      {
        title: "Check the first list",
        body: "Compare due dates and flagged items with the original invoices.",
      },
      {
        title: "Review before payment day",
        body: "Give finance time to resolve discrepancies before the next payment run.",
      },
    ],
    keywords: ["vendor invoices", "accounts payable", "due dates", "overdue", "payment run"],
    reviewed: "2026-12-02",
  },
];

export function findUseCase(slug: string): TaskiloUseCase | undefined {
  return TASKILO_USE_CASES.find((item) => item.slug === slug);
}

function normalizedTokens(value: string): string[] {
  return [...new Set(value.toLowerCase().match(/[a-z0-9]+/g) ?? [])].filter(
    (token) => token.length > 2,
  );
}

export function recommendUseCases(
  query: string,
  useCases: readonly TaskiloUseCase[] = TASKILO_USE_CASES,
  limit = 3,
): TaskiloUseCase[] {
  const tokens = normalizedTokens(query);
  if (tokens.length === 0) return useCases.slice(0, limit);

  return useCases
    .map((item, index) => {
      const fields = {
        title: `${item.title} ${item.shortTitle} ${item.companion}`.toLowerCase(),
        summary: `${item.description} ${item.outcome} ${item.category}`.toLowerCase(),
        apps: item.apps.join(" ").toLowerCase(),
        keywords: item.keywords.join(" ").toLowerCase(),
      };
      const score = tokens.reduce(
        (total, token) =>
          total +
          (fields.title.includes(token) ? 5 : 0) +
          (fields.summary.includes(token) ? 3 : 0) +
          (fields.apps.includes(token) ? 4 : 0) +
          (fields.keywords.includes(token) ? 6 : 0),
        0,
      );
      return { item, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map(({ item }) => item);
}

export function relatedUseCases(useCase: TaskiloUseCase, limit = 3): TaskiloUseCase[] {
  return TASKILO_USE_CASES.filter((item) => item.slug !== useCase.slug)
    .map((item) => ({
      item,
      score:
        (item.category === useCase.category ? 5 : 0) +
        item.apps.filter((app) => useCase.apps.includes(app)).length * 2 +
        item.modes.filter((mode) => useCase.modes.includes(mode)).length,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ item }) => item);
}
