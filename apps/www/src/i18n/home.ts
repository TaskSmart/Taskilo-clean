import type { RosterBot } from "../demo.js";
import { DEMO_ROSTER } from "../demo.js";
import { SITE_DESCRIPTION } from "../site.js";
import { CLAUDE_CHATGPT_SUBSCRIPTION_FAQ } from "../subscription-faq.js";
import { demoMessages } from "./demo.js";
import { lookupDemoText } from "./demo-text.js";
import { amharicHomeTranslation } from "./home-am.js";
import type { HomeCopy, HomeTranslation } from "./home-copy.js";
import { asianHomeTranslations } from "./home-locales-asia.js";
import { europeanHomeTranslations } from "./home-locales-europe.js";
import type { Locale } from "./locales.js";

export type { HomeCopy } from "./home-copy.js";

const homeTranslations: Partial<Record<Locale, HomeTranslation>> = {
  am: amharicHomeTranslation,
  ...asianHomeTranslations,
  ...europeanHomeTranslations,
};

const EN_ROSTER = DEMO_ROSTER;
const EN_HERO_MOTION = {
  prefix: "Take your day back with a companion that",
  endings: [
    "gets things done",
    "plans with you",
    "sorts your inbox",
    "takes meeting notes",
    "researches sales leads",
    "shortlists candidates",
    "matches receipts",
    "writes code",
    "runs recurring tasks",
  ],
} as const;

const DE_ROSTER: RosterBot[] = [
  {
    name: "Sales Outbound",
    color: "#F5A03C",
    slug: "taskilo/sales-outbound",
    desc: "Recherchiert nachts Accounts, bewertet Intent, entwirft in deinem Ton und hinterlässt eine Review-Liste.",
  },
  {
    name: "Inbox Manager",
    color: "#6A6BF5",
    slug: "taskilo/inbox-manager",
    desc: "Archiviert den Lärm, antwortet auf Routine-Threads und parkt Entwürfe, die du lesen solltest.",
  },
  {
    name: "Talent Scout",
    color: "#3B82F6",
    slug: "taskilo/talent-scout",
    desc: "Liest jede Bewerbung, shortlistet nach deiner Latte und schreibt die Intro-Mails.",
  },
  {
    name: "Expense Manager",
    color: "#F2622A",
    slug: "taskilo/expense-manager",
    desc: "Ordnet Belege den Buchungen zu, reicht den Report ein und fragt nach, statt zu raten.",
  },
  {
    name: "Coding Agent",
    color: "#5B6EE1",
    slug: "taskilo/coding-agent",
    desc: "Fragt zum Repository und zur Änderung, arbeitet dann auf deiner Maschine und meldet sich, bevor es weitergeht.",
  },
  {
    name: "Account Manager",
    color: "#9B5CF6",
    slug: "taskilo/account-manager",
    desc: "Hält Renewal-Kontext, beantwortet bekannte Fragen und eskaliert den Rest.",
  },
  {
    name: "Paid Media",
    color: "#3EC5A8",
    slug: "taskilo/paid-media",
    desc: "Überwacht den Spend täglich, pausiert, was nicht konvertiert, und meldet, was sich geändert hat.",
  },
  {
    name: "Chief of Staff",
    color: "#8B93A8",
    slug: "taskilo/chief-of-staff",
    desc: "Führt die Woche: Briefings, Buchungen und Übergaben zwischen deinen anderen Bots.",
  },
];

const KO_ROSTER: RosterBot[] = [
  {
    name: "Sales Outbound",
    color: "#F5A03C",
    slug: "taskilo/sales-outbound",
    desc: "밤새 계정을 조사하고 의도를 점수한 뒤, 당신 말투로 초안을 써 검토 목록을 남깁니다.",
  },
  {
    name: "Inbox Manager",
    color: "#6A6BF5",
    slug: "taskilo/inbox-manager",
    desc: "잡음을 보관처리하고, 루틴 스레드에 답하며, 확인이 필요한 초안은 보류합니다.",
  },
  {
    name: "Talent Scout",
    color: "#3B82F6",
    slug: "taskilo/talent-scout",
    desc: "지원서를 모두 읽고 기준에 맞게 숏리스트한 뒤 소개 메일을 작성합니다.",
  },
  {
    name: "Expense Manager",
    color: "#F2622A",
    slug: "taskilo/expense-manager",
    desc: "영수증과 결제를 맞추고 리포트를 제출하며, 추측하기 전에 묻습니다.",
  },
  {
    name: "Coding Agent",
    color: "#5B6EE1",
    slug: "taskilo/coding-agent",
    desc: "저장소와 변경 내용을 물은 뒤, 당신 머신에서 작업하고 더 나가기 전에 확인합니다.",
  },
  {
    name: "Account Manager",
    color: "#9B5CF6",
    slug: "taskilo/account-manager",
    desc: "갱신 맥락을 유지하고 알려진 질문에 답하며, 나머지는 에스컬레이션합니다.",
  },
  {
    name: "Paid Media",
    color: "#3EC5A8",
    slug: "taskilo/paid-media",
    desc: "매일 지출을 지켜보고 전환되지 않는 건 일시정지한 뒤, 바뀐 점을 보고합니다.",
  },
  {
    name: "Chief of Staff",
    color: "#8B93A8",
    slug: "taskilo/chief-of-staff",
    desc: "한 주를 운영합니다: 브리핑, 예약, 다른 봇 사이의 핸드오프.",
  },
];

const ZH_ROSTER: RosterBot[] = [
  {
    name: "Sales Outbound",
    color: "#F5A03C",
    slug: "taskilo/sales-outbound",
    desc: "夜间调研客户、评估意向，用你的语气起草跟进，并留下待审清单。",
  },
  {
    name: "Inbox Manager",
    color: "#6A6BF5",
    slug: "taskilo/inbox-manager",
    desc: "归档杂音、回复例行邮件，把需要你过目的草稿先搁置起来。",
  },
  {
    name: "Talent Scout",
    color: "#3B82F6",
    slug: "taskilo/talent-scout",
    desc: "通读每份简历，按你的标准筛出候选名单，并写好介绍邮件。",
  },
  {
    name: "Expense Manager",
    color: "#F2622A",
    slug: "taskilo/expense-manager",
    desc: "核对票据与账目、提交报销，拿不准时先问而不是猜。",
  },
  {
    name: "Coding Agent",
    color: "#5B6EE1",
    slug: "taskilo/coding-agent",
    desc: "先问清仓库和这次改动，再在你的机器上干活，继续之前会回来确认。",
  },
  {
    name: "Account Manager",
    color: "#9B5CF6",
    slug: "taskilo/account-manager",
    desc: "掌握续约背景，回答常见问题，其余的自动升级给你。",
  },
  {
    name: "Paid Media",
    color: "#3EC5A8",
    slug: "taskilo/paid-media",
    desc: "每天盯投放，暂停没有转化的广告，并汇报发生了什么变化。",
  },
  {
    name: "Chief of Staff",
    color: "#8B93A8",
    slug: "taskilo/chief-of-staff",
    desc: "统筹整周：准备简报、安排日程，并协调其他 Bot 之间的交接。",
  },
];

const TESTIMONIALS: HomeCopy["testimonials"]["items"] = [
  {
    quote:
      "Im a co-founder and cto, loving taskilo, we have it running against private on qwen 3.8 with strong hw/gpus - all private.",
    attribution: "@bc101101",
  },
  {
    quote:
      "I use it to find cheap servers and computer parts on ebay and all other marketplaces and send me everything he decided is a good deal.",
    attribution: "@michaelortnerit",
  },
  {
    quote:
      "Hermes is good but more complicated setup. Taskilo has better multi agent workflow and simpler to setup",
    attribution: "@notabot_92732",
  },
  {
    quote: "ive been using taskilo for 1 month in claude oauth no problems yet",
    attribution: "@hey_cabron",
  },
  {
    quote:
      "I set up the mobile app today with expo, first time using expo but was easy with taskilo walking me through",
    attribution: "@mithril0x",
  },
];

const HOME_COPY: Partial<Record<Locale, HomeCopy>> & { en: HomeCopy } = {
  en: {
    title: "Taskilo | Your personal AI companion",
    description: SITE_DESCRIPTION,
    ogImageAlt:
      "Taskilo. Your personal companion for every device, every day, and the work that matters.",
    availableLanguage: "English",
    skipToContent: "Skip to content",
    starFallback: "Star",
    nav: {
      home: "Taskilo home",
      primary: "Primary",
      menu: "Menu",
      product: "Product",
      bots: "Bots",
      selfHost: "Self-host",
      openSource: "Plans",
      grokBot: "Grok Bot",
      docs: "Docs",
      blog: "Blog",
      alternatives: "Alternatives",
      alternativesMenu: "Alternative pages",
      viewOnGithub: "View on GitHub",
      iosApp: "Download Taskilo for iPhone",
    },
    hero: {
      badge: "Private by design",
      pill: "Web · mobile · desktop",
      heading: `${EN_HERO_MOTION.prefix} ${EN_HERO_MOTION.endings[0]}`,
      lead: "Taskilo remembers what matters, plans with you, and safely handles work across your apps—wherever you are.",
      headingMotion: EN_HERO_MOTION,
      getStarted: "Get started",
      viewOnGithub: "View on GitHub",
      setupWithAgent: "Set up with your agent",
      copiedForAgent: "Copied for your agent",
      copyFailed: "Copy failed. Try again.",
    },
    selfHost: {
      eyebrow: "One companion, everywhere",
      heading: "Start on your phone. Continue on your computer.",
      copy: "One Taskilo account keeps your conversations, plans, integrations, and companions in sync across web, iPhone, iPad, Android, macOS, Windows, and Linux.",
      features: [
        {
          title: "Connect the apps you use",
          body: "Bring Gmail, Calendar, Slack, Notion, GitHub, and hundreds more into one conversation through managed connectors or your own MCP servers.",
        },
        {
          title: "A companion that remembers",
          body: "Choose a Taskilo companion. Its look can change while your conversations, preferences, memory, and routines stay with you.",
        },
        {
          title: "You stay in control",
          body: "Taskilo asks before consequential actions, isolates computer work, and keeps an audit trail you can review.",
        },
      ],
    },
    roster: {
      eyebrow: "Ready for real work",
      heading: "Give each companion a role",
      copy: "Start with everyday planning or create focused companions for your inbox, research, customers, hiring, expenses, and more.",
      bots: EN_ROSTER,
    },
    testimonials: {
      heading: "Testimonials",
      pause: "Pause",
      play: "Play",
      items: TESTIMONIALS,
    },
    faq: {
      heading: "FAQ",
      items: [
        CLAUDE_CHATGPT_SUBSCRIPTION_FAQ,
        {
          question: "Do I need an API key if I already pay for Claude or ChatGPT?",
          answer:
            "No. Sign in with Claude Pro/Max or ChatGPT Plus/Pro and that subscription covers the model. An API key is the other path, for Anthropic, OpenAI, OpenRouter, or Grok. Taskilo does not pay either way.",
        },
        {
          question: "Can I run a local model?",
          answer:
            "Yes. Point a bot at a local OpenAI-compatible server such as Ollama or LM Studio. Each bot can use a different model.",
        },
      ],
    },
    openSource: {
      eyebrow: "Choose how to use Taskilo",
      heading: "Easy to start. Yours to control.",
      copy: "Sign up or log in to Taskilo’s server. A supported local installer is coming soon.",
      selfHostTitle: "Local",
      selfHostMeta: "Coming soon",
      selfHostItems: [
        "Docker runner and sandboxed browser",
        "Bring your own model keys",
        "Routines, memory, and audit log",
        "Unlimited bots, no seats, no limits",
        "Community support on GitHub",
      ],
      starOnGithub: "Star on GitHub",
      readTheDocs: "Self-hosting updates",
      openClawAlternative: "OpenClaw alternative",
      cloudTitle: "Taskilo server",
      cloudBadge: "Private beta",
      cloudMeta: "Sign up or log in",
      cloudItems: [
        "No Docker, server, or API keys to configure",
        "AI access configured by Taskilo",
        "Use the same account and workspace on connected devices",
      ],
      getStarted: "Get started",
    },
    cta: {
      heading: "Meet your Taskilo companion",
      copy: "Choose a companion, connect the apps you trust, and give it something you have been putting off.",
      getStarted: "Get started",
      viewOnGithub: "View on GitHub",
      openSourceValue: "Open source",
      selfHostValue: "Self-host",
      stats: [
        { value: "stars", label: "GitHub stars" },
        { value: "license", label: "License" },
        { value: "openSource", label: "No seats, no gates" },
        { value: "selfHost", label: "Your machine" },
      ],
    },
    getStartedDialog: {
      closeLabel: "Close get started dialog",
      eyebrow: "Get started",
      title: "How do you want to start?",
      copy: "Use Taskilo’s server, or run locally when the supported desktop installer is ready.",
      selfHostNow: "Local — coming soon",
      selfHostHint: "We’re preparing a supported installation experience.",
      serverTitle: "Taskilo server",
      serverHint: "Create an account or log in. No local server or personal AI key is required.",
      signUp: "Sign up",
      logIn: "Log in",
    },
    waitlist: {
      emailLabel: "Email address",
      placeholder: "you@company.com",
      submit: "Continue",
      joining: "Joining…",
      success: "You’re in.",
      added: "Added",
      error: "Couldn’t add you. Try again.",
    },
    footer: {
      navLabel: "Footer",
      languagesLabel: "Language",
      links: {
        docs: "Docs",
        product: "Product",
        resources: "Resources",
        changelog: "Changelog",
        alternatives: "Alternatives",
        all: "All",
        about: "About",
        support: "Support",
        privacy: "Privacy",
        terms: "Terms",
        company: "Company",
        blog: "Blog",
        iosApp: "iPhone app",
        androidApp: "Android app",
        integrations: "Integrations",
        submitPlugin: "Submit a plugin",
      },
    },
  },
  de: {
    title: "Taskilo | KI-Teamkollegen auf deinen Geräten",
    description:
      "Taskilo verbindet deine KI-Teamkollegen über Web, Desktop und Mobilgeräte. Eine unterstützte Self-hosted-Version folgt bald.",
    ogImageAlt: "Taskilo. Deine KI-Teamkollegen auf Web, Desktop und Mobilgeräten.",
    availableLanguage: "German",
    skipToContent: "Zum Inhalt springen",
    starFallback: "Star",
    nav: {
      home: "Taskilo-Startseite",
      primary: "Hauptnavigation",
      menu: "Menü",
      product: "Produkt",
      bots: "Bots",
      selfHost: "Self-host",
      openSource: "Tarife",
      grokBot: "Grok Bot",
      docs: "Docs",
      blog: "Blog",
      alternatives: "Alternativen",
      alternativesMenu: "Vergleichsseiten",
      viewOnGithub: "Auf GitHub ansehen",
      iosApp: "Taskilo für iPhone laden",
    },
    hero: {
      badge: "Private by design",
      pill: "Web · Mobile · Desktop",
      heading: "Dein persönlicher KI-Begleiter für jeden Tag",
      headingMotion: {
        prefix: "Dein KI-Begleiter für jeden Tag",
        endings: [
          "erledigt Aufgaben",
          "plant mit dir",
          "sortiert deine E-Mails",
          "protokolliert Meetings",
          "findet potenzielle Kunden",
          "wählt Bewerber aus",
          "ordnet Belege zu",
          "schreibt Code",
          "führt Routinen aus",
        ],
      },
      lead: "Gib einem Bot echte Arbeit. Er meldet sich in deinen Tools an, nutzt sie wie du. Er kommt zurück, wenn er dich braucht.",
      getStarted: "Loslegen",
      viewOnGithub: "Auf GitHub ansehen",
      setupWithAgent: "Mit deinem Agenten einrichten",
      copiedForAgent: "Für deinen Agenten kopiert",
      copyFailed: "Kopieren fehlgeschlagen. Erneut versuchen.",
    },
    selfHost: {
      eyebrow: "Auf allen Geräten",
      heading: "Ein Konto für Web, Desktop und Mobilgeräte.",
      copy: "Deine Gespräche und Begleiter bleiben über dein Taskilo-Konto verbunden. Unterstütztes Self-hosting folgt bald.",
      features: [
        {
          title: "Dein Modell",
          body: "Melde dich mit Claude Pro/Max (Sonnet oder Opus) oder ChatGPT Plus/Pro an, oder nutze einen Anthropic- oder OpenAI-API-Key. OpenRouter, Grok oder SuperGrok und Ollama oder LM Studio gehen auch. Pro Bot wechselbar: der günstige triagiert, der smarte schreibt.",
        },
        {
          title: "Lesbare Routinen",
          body: "Zeig einem Bot einmal einen Workflow. Er speichert eine Routine als Markdown, das du lesen, editieren und committen kannst.",
        },
        {
          title: "Freigaben, die greifen",
          body: "Lege fest, was ein Bot allein darf und worum er fragen muss. Jede Aktion landet in einem Audit-Log, das dir gehört.",
        },
      ],
    },
    roster: {
      eyebrow: "Bot-Vorlagen",
      heading: "Gib jedem Bot eine Aufgabe",
      copy: "Starte einen neuen Bot und er interviewt dich. Ein paar Fragen zur Arbeit, zu deinem Schreibstil und wo sie lebt. Dann legt er los.",
      bots: DE_ROSTER,
    },
    testimonials: {
      heading: "Kundenstimmen",
      pause: "Pause",
      play: "Weiter",
      items: TESTIMONIALS,
    },
    faq: {
      heading: "FAQ",
      items: [
        {
          question: "Kann ich mein Claude Pro/Max- oder ChatGPT Plus/Pro-Abo nutzen?",
          answer:
            "Ja — melde dich mit diesem Abo an, oder nutze einen API-Key, OpenRouter oder einen lokalen OpenAI-kompatiblen Server (Ollama, LM Studio usw.). Taskilo zahlt die Modellrechnung nicht.",
        },
        {
          question: "Brauche ich einen API-Key, wenn ich schon für Claude oder ChatGPT zahle?",
          answer:
            "Nein. Melde dich mit Claude Pro/Max oder ChatGPT Plus/Pro an. Dieses Abo deckt das Modell ab. Ein API-Key ist der andere Weg, für Anthropic, OpenAI, OpenRouter oder Grok. Taskilo zahlt so oder so nicht.",
        },
        {
          question: "Kann ich ein lokales Modell nutzen?",
          answer:
            "Ja. Richte einen Bot auf einen lokalen OpenAI-kompatiblen Server wie Ollama oder LM Studio. Jeder Bot kann ein anderes Modell nutzen.",
        },
      ],
    },
    openSource: {
      eyebrow: "Zugang wählen",
      heading: "Einfach starten. Die Kontrolle behalten.",
      copy: "Registriere dich auf dem Taskilo-Server oder melde dich an. Ein unterstütztes lokales Installationsprogramm folgt bald.",
      selfHostTitle: "Lokal",
      selfHostMeta: "Demnächst",
      selfHostItems: [
        "Docker-Runner und sandboxierter Browser",
        "Eigene Model-Keys mitbringen",
        "Routinen, Memory und Audit-Log",
        "Unbegrenzte Bots, keine Seats, keine Limits",
        "Community-Support auf GitHub",
      ],
      starOnGithub: "Auf GitHub mit Stern markieren",
      readTheDocs: "Self-hosting-Updates",
      openClawAlternative: "OpenClaw-Alternative",
      cloudTitle: "Taskilo-Server",
      cloudBadge: "Private Beta",
      cloudMeta: "Registrieren oder anmelden",
      cloudItems: [
        "Kein Docker, eigener Server oder KI-Schlüssel erforderlich",
        "KI-Zugang von Taskilo eingerichtet",
        "Dasselbe Konto und denselben Arbeitsbereich auf verbundenen Geräten nutzen",
      ],
      getStarted: "Loslegen",
    },
    cta: {
      heading: "Triff deinen ersten Bot",
      copy: "Gib Taskilo etwas, das du aufgeschoben hast. Lass es den Follow-through übernehmen.",
      getStarted: "Loslegen",
      viewOnGithub: "Auf GitHub ansehen",
      openSourceValue: "Open Source",
      selfHostValue: "Self-host",
      stats: [
        { value: "stars", label: "GitHub Stars" },
        { value: "license", label: "Lizenz" },
        { value: "openSource", label: "Keine Seats, keine Gates" },
        { value: "selfHost", label: "Deine Maschine" },
      ],
    },
    getStartedDialog: {
      closeLabel: "Loslegen-Dialog schließen",
      eyebrow: "Loslegen",
      title: "Wie willst du starten?",
      copy: "Nutze den Taskilo-Server oder die lokale Version, sobald das unterstützte Installationsprogramm bereit ist.",
      selfHostNow: "Lokal — bald verfügbar",
      selfHostHint: "Wir bereiten eine unterstützte Installation vor.",
      serverTitle: "Taskilo-Server",
      serverHint:
        "Erstelle ein Konto oder melde dich an. Kein lokaler Server oder eigener KI-Schlüssel erforderlich.",
      signUp: "Registrieren",
      logIn: "Anmelden",
    },
    waitlist: {
      emailLabel: "E-Mail-Adresse",
      placeholder: "du@firma.com",
      submit: "Weiter",
      joining: "Wird eingetragen…",
      success: "Du bist dabei.",
      added: "Hinzugefügt",
      error: "Konnte dich nicht eintragen. Bitte erneut versuchen.",
    },
    footer: {
      navLabel: "Fußzeile",
      languagesLabel: "Sprache",
      links: {
        docs: "Dokumentation",
        product: "Produkt",
        resources: "Ressourcen",
        changelog: "Änderungsprotokoll",
        alternatives: "Alternativen",
        all: "Alle",
        about: "Über uns",
        support: "Support",
        privacy: "Datenschutz",
        terms: "AGB",
        company: "Unternehmen",
        blog: "Blog",
        iosApp: "iPhone-App",
        androidApp: "Android-App",
        integrations: "Integrationen",
        submitPlugin: "Plugin einreichen",
      },
    },
  },
  ko: {
    title: "Taskilo | 모든 기기에서 함께하는 AI 팀원",
    description:
      "웹, 데스크톱, 모바일에서 Taskilo AI 팀원과 함께하세요. 지원되는 셀프 호스팅 버전은 준비 중입니다.",
    ogImageAlt: "Taskilo. 웹, 데스크톱, 모바일에서 함께하는 AI 팀원.",
    availableLanguage: "Korean",
    skipToContent: "본문으로 건너뛰기",
    starFallback: "Star",
    nav: {
      home: "Taskilo 홈",
      primary: "주 메뉴",
      menu: "메뉴",
      product: "제품",
      bots: "봇",
      selfHost: "셀프 호스트",
      openSource: "요금제",
      grokBot: "Grok Bot",
      docs: "Docs",
      blog: "블로그",
      alternatives: "대안",
      alternativesMenu: "대안 페이지",
      viewOnGithub: "GitHub에서 보기",
      iosApp: "iPhone용 Taskilo 받기",
    },
    hero: {
      badge: "개인정보 보호 중심",
      pill: "웹 · 모바일 · 데스크톱",
      heading: "일상을 돕는 나만의 AI 동반자",
      headingMotion: {
        prefix: "일상을 돕는 나만의 AI 동반자",
        endings: [
          "일을 처리합니다",
          "함께 계획을 세웁니다",
          "받은편지함을 정리합니다",
          "회의 내용을 기록합니다",
          "잠재 고객을 조사합니다",
          "적합한 지원자를 추립니다",
          "영수증과 결제 내역을 맞춥니다",
          "코드를 작성합니다",
          "반복 업무를 실행합니다",
        ],
      },
      lead: "봇에게 실제 업무를 맡기세요. 봇이 도구에 로그인하고, 당신처럼 사용하며, 필요할 때 돌아와 묻습니다.",
      getStarted: "시작하기",
      viewOnGithub: "GitHub에서 보기",
      setupWithAgent: "에이전트로 설정하기",
      copiedForAgent: "에이전트용으로 복사됨",
      copyFailed: "복사 실패. 다시 시도하세요.",
    },
    selfHost: {
      eyebrow: "모든 기기에서",
      heading: "웹, 데스크톱, 모바일을 하나의 계정으로.",
      copy: "Taskilo 계정으로 대화와 동반자를 이어가세요. 공식 셀프 호스팅은 출시 예정입니다.",
      features: [
        {
          title: "당신 모델",
          body: "Claude Pro/Max(Sonnet 또는 Opus) 또는 ChatGPT Plus/Pro로 로그인하거나 Anthropic·OpenAI API 키를 사용하세요. OpenRouter, Grok 또는 SuperGrok, Ollama나 LM Studio도 됩니다. 봇마다 바꿀 수 있습니다. 저렴한 모델은 분류하고, 똑똑한 모델은 작성합니다.",
        },
        {
          title: "읽을 수 있는 루틴",
          body: "워크플로를 한 번 보여주면 봇이 읽고 수정하고 커밋할 수 있는 Markdown 루틴으로 저장합니다.",
        },
        {
          title: "지키는 승인",
          body: "봇이 혼자 해도 되는 일과 물어야 하는 일을 정하세요. 모든 액션은 당신이 소유한 감사 로그에 남습니다.",
        },
      ],
    },
    roster: {
      eyebrow: "봇 템플릿",
      heading: "봇마다 역할을 주세요",
      copy: "새 봇을 시작하면 인터뷰합니다. 업무, 글쓰기 방식, 작업이 어디에 있는지 몇 가지 질문. 그다음 바로 시작합니다.",
      bots: KO_ROSTER,
    },
    testimonials: {
      heading: "후기",
      pause: "일시정지",
      play: "재생",
      items: TESTIMONIALS,
    },
    faq: {
      heading: "질문",
      items: [
        {
          question: "Claude Pro/Max 또는 ChatGPT Plus/Pro 구독을 쓸 수 있나요?",
          answer:
            "네 — 그 구독으로 로그인하거나, API 키, OpenRouter, 로컬 OpenAI 호환 서버(Ollama, LM Studio 등)를 사용하세요. 모델 요금은 Taskilo가 내지 않습니다.",
        },
        {
          question: "이미 Claude나 ChatGPT를 결제 중이면 API 키가 필요한가요?",
          answer:
            "아니요. Claude Pro/Max 또는 ChatGPT Plus/Pro로 로그인하면 그 구독이 모델을 부담합니다. API 키는 Anthropic, OpenAI, OpenRouter, Grok을 쓰는 다른 경로입니다. 어느 쪽이든 Taskilo가 요금을 내지 않습니다.",
        },
        {
          question: "로컬 모델을 쓸 수 있나요?",
          answer:
            "네. Ollama나 LM Studio 같은 로컬 OpenAI 호환 서버에 봇을 연결하세요. 봇마다 다른 모델을 쓸 수 있습니다.",
        },
      ],
    },
    openSource: {
      eyebrow: "시작 방법 선택",
      heading: "간편하게 시작하고 직접 관리하세요.",
      copy: "Taskilo 서버에 가입하거나 로그인하세요. 공식 로컬 설치 프로그램은 출시 예정입니다.",
      selfHostTitle: "로컬",
      selfHostMeta: "출시 예정",
      selfHostItems: [
        "Docker 러너와 샌드박스 브라우저",
        "모델 키는 직접 가져오기",
        "루틴, 메모리, 감사 로그",
        "봇 무제한, 시트·한도 없음",
        "GitHub 커뮤니티 지원",
      ],
      starOnGithub: "GitHub에서 Star",
      readTheDocs: "셀프 호스팅 소식",
      openClawAlternative: "OpenClaw 대안",
      cloudTitle: "Taskilo 서버",
      cloudBadge: "비공개 베타",
      cloudMeta: "가입 또는 로그인",
      cloudItems: [
        "Docker, 개인 서버 또는 AI 키 설정 불필요",
        "Taskilo에서 설정한 AI 사용",
        "연결된 기기에서 같은 계정과 작업 공간 사용",
      ],
      getStarted: "시작하기",
    },
    cta: {
      heading: "첫 봇을 만나보세요",
      copy: "미뤄 두었던 일을 Taskilo에 맡기고, 후속까지 맡기세요.",
      getStarted: "시작하기",
      viewOnGithub: "GitHub에서 보기",
      openSourceValue: "오픈소스",
      selfHostValue: "셀프 호스트",
      stats: [
        { value: "stars", label: "GitHub 스타" },
        { value: "license", label: "라이선스" },
        { value: "openSource", label: "시트·게이트 없음" },
        { value: "selfHost", label: "당신 머신" },
      ],
    },
    getStartedDialog: {
      closeLabel: "시작하기 대화상자 닫기",
      eyebrow: "시작하기",
      title: "어떻게 시작할까요?",
      copy: "Taskilo 서버를 사용하거나 공식 데스크톱 설치 프로그램이 준비되면 로컬로 실행하세요.",
      selfHostNow: "로컬 — 출시 예정",
      selfHostHint: "지원되는 설치 환경을 준비하고 있습니다.",
      serverTitle: "Taskilo 서버",
      serverHint: "가입하거나 로그인하세요. 로컬 서버나 개인 AI 키가 필요하지 않습니다.",
      signUp: "가입",
      logIn: "로그인",
    },
    waitlist: {
      emailLabel: "이메일 주소",
      placeholder: "you@company.com",
      submit: "계속",
      joining: "등록 중…",
      success: "등록되었습니다.",
      added: "추가됨",
      error: "등록하지 못했습니다. 다시 시도하세요.",
    },
    footer: {
      navLabel: "푸터",
      languagesLabel: "언어",
      links: {
        docs: "문서",
        product: "제품",
        resources: "리소스",
        changelog: "변경 내역",
        alternatives: "대안",
        all: "전체",
        about: "소개",
        support: "지원",
        privacy: "개인정보 처리방침",
        terms: "이용약관",
        company: "회사",
        blog: "블로그",
        iosApp: "iPhone 앱",
        androidApp: "Android 앱",
        integrations: "연동",
        submitPlugin: "플러그인 제출",
      },
    },
  },
  zh: {
    title: "Taskilo | 跨设备的 AI 队友",
    description: "在网页、桌面和移动设备上使用 Taskilo AI 队友。受支持的自托管版本即将推出。",
    ogImageAlt: "Taskilo：网页、桌面和移动设备上的 AI 队友。",
    availableLanguage: "Chinese",
    skipToContent: "跳到主要内容",
    starFallback: "加星",
    nav: {
      home: "Taskilo 首页",
      primary: "主导航",
      menu: "菜单",
      product: "产品",
      bots: "Bot",
      selfHost: "自托管",
      openSource: "方案",
      grokBot: "Grok Bot",
      docs: "文档",
      blog: "博客",
      alternatives: "替代方案",
      alternativesMenu: "替代页面",
      viewOnGithub: "在 GitHub 上查看",
      iosApp: "下载 iPhone 版 Taskilo",
    },
    hero: {
      badge: "隐私优先",
      pill: "网页 · 手机 · 桌面",
      heading: "陪伴你每一天的个人 AI 助手",
      headingMotion: {
        prefix: "你的个人 AI 助手",
        endings: [
          "帮你完成工作",
          "与你一起规划",
          "整理你的收件箱",
          "记录会议内容",
          "调研潜在客户",
          "筛选合适的候选人",
          "匹配收据和付款",
          "编写代码",
          "执行重复任务",
        ],
      },
      lead: "把真正的工作交给 Bot：它会登录你的工具，像你一样使用它们，并在需要你时回来询问。",
      getStarted: "开始使用",
      viewOnGithub: "在 GitHub 上查看",
      setupWithAgent: "用你的智能体安装",
      copiedForAgent: "已为你的智能体复制",
      copyFailed: "复制失败。请重试。",
    },
    selfHost: {
      eyebrow: "跨设备使用",
      heading: "一个账号，连接网页、桌面与手机。",
      copy: "使用 Taskilo 账号同步对话与伙伴。受支持的自托管版本即将推出。",
      features: [
        {
          title: "你的模型",
          body: "使用 Claude Pro/Max（Sonnet 或 Opus）或 ChatGPT Plus/Pro 登录，或使用 Anthropic、OpenAI 的 API 密钥。OpenRouter、Grok 或 SuperGrok，以及 Ollama、LM Studio 也可以。可按 Bot 切换：用便宜的模型做分流，用聪明的模型写作。",
        },
        {
          title: "可读的例行任务",
          body: "给 Bot 演示一次工作流程，它就会把例行任务保存为纯 Markdown，你可以阅读、编辑并提交到版本库。",
        },
        {
          title: "可靠的审批",
          body: "设定 Bot 可以独立做什么、什么必须先请示。每个操作都会写入归你所有的审计日志。",
        },
      ],
    },
    roster: {
      eyebrow: "Bot 模板",
      heading: "给每个 Bot 分配一份工作",
      copy: "新建一个 Bot，它会先面试你：几个关于工作内容、写作风格和运行位置的问题。然后它就开始干活。",
      bots: ZH_ROSTER,
    },
    testimonials: {
      heading: "用户评价",
      pause: "暂停",
      play: "播放",
      items: TESTIMONIALS,
    },
    faq: {
      heading: "常见问题",
      items: [
        {
          question: "可以用我的 Claude Pro/Max 或 ChatGPT Plus/Pro 订阅吗？",
          answer:
            "可以 — 用该订阅登录，或使用 API 密钥、OpenRouter，或本地的 OpenAI 兼容服务（Ollama、LM Studio 等）。模型费用不由 Taskilo 支付。",
        },
        {
          question: "已经在为 Claude 或 ChatGPT 付费，还需要 API 密钥吗？",
          answer:
            "不需要。用 Claude Pro/Max 或 ChatGPT Plus/Pro 登录，由该订阅承担模型费用。API 密钥是另一条路，用于 Anthropic、OpenAI、OpenRouter 或 Grok。两种方式都不是 Taskilo 付费。",
        },
        {
          question: "可以用本地模型吗？",
          answer:
            "可以。把 Bot 指向 Ollama 或 LM Studio 这类本地 OpenAI 兼容服务。每个 Bot 可以使用不同的模型。",
        },
      ],
    },
    openSource: {
      eyebrow: "选择开始方式",
      heading: "轻松开始，保持掌控。",
      copy: "注册或登录 Taskilo 服务器。受支持的本地安装程序即将推出。",
      selfHostTitle: "本地版",
      selfHostMeta: "即将推出",
      selfHostItems: [
        "Docker 运行器和沙箱浏览器",
        "自带模型密钥",
        "例行任务、记忆和审计日志",
        "Bot 数量不限，无席位、无额度限制",
        "GitHub 社区支持",
      ],
      starOnGithub: "在 GitHub 上点星",
      readTheDocs: "自托管版进展",
      openClawAlternative: "OpenClaw 替代方案",
      cloudTitle: "Taskilo 服务器",
      cloudBadge: "内测版",
      cloudMeta: "注册或登录",
      cloudItems: [
        "无需配置 Docker、个人服务器或 AI 密钥",
        "由 Taskilo 配置 AI 访问",
        "在已连接的设备上使用同一账户和工作区",
      ],
      getStarted: "开始使用",
    },
    cta: {
      heading: "认识你的第一个 Bot",
      copy: "把一件你一直拖延的事交给 Taskilo，让它负责跟进到底。",
      getStarted: "开始使用",
      viewOnGithub: "在 GitHub 上查看",
      openSourceValue: "开源",
      selfHostValue: "自托管",
      stats: [
        { value: "stars", label: "GitHub 星标" },
        { value: "license", label: "许可证" },
        { value: "openSource", label: "无席位、无门槛" },
        { value: "selfHost", label: "你的机器" },
      ],
    },
    getStartedDialog: {
      closeLabel: "关闭开始使用对话框",
      eyebrow: "开始使用",
      title: "你想如何开始？",
      copy: "使用 Taskilo 服务器，或在受支持的桌面安装程序准备就绪后本地运行。",
      selfHostNow: "本地版 — 即将推出",
      selfHostHint: "我们正在准备受支持的安装体验。",
      serverTitle: "Taskilo 服务器",
      serverHint: "注册或登录，无需本地服务器或个人 AI 密钥。",
      signUp: "注册",
      logIn: "登录",
    },
    waitlist: {
      emailLabel: "邮箱地址",
      placeholder: "you@company.com",
      submit: "继续",
      joining: "正在登记…",
      success: "登记成功。",
      added: "已添加",
      error: "未能添加你，请重试。",
    },
    footer: {
      navLabel: "页脚",
      languagesLabel: "语言",
      links: {
        docs: "文档",
        product: "产品",
        resources: "资源",
        changelog: "更新日志",
        alternatives: "替代方案",
        all: "全部",
        about: "关于",
        support: "支持",
        privacy: "隐私",
        terms: "条款",
        company: "公司",
        blog: "博客",
        iosApp: "iPhone 应用",
        androidApp: "Android 应用",
        integrations: "集成",
        submitPlugin: "提交插件",
      },
    },
  },
};

export function getHomeCopy(locale: Locale): HomeCopy {
  const translation = homeTranslations[locale];
  if (!translation) return HOME_COPY[locale] ?? HOME_COPY.en;

  const en = HOME_COPY.en;
  const demoText = demoMessages(locale);
  const { descriptions, ...roster } = translation.roster;
  return {
    ...en,
    ...translation,
    nav: { ...en.nav, ...translation.nav },
    hero: { ...en.hero, ...translation.hero },
    roster: {
      ...roster,
      bots: EN_ROSTER.map((bot) => ({
        ...bot,
        name: lookupDemoText(demoText, bot.name),
        desc: descriptions[bot.slug] ?? bot.desc,
      })),
    },
    openSource: { ...en.openSource, ...translation.openSource },
    cta: { ...en.cta, ...translation.cta },
  };
}
