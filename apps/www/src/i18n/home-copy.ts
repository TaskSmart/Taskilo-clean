import type { RosterBot } from "../demo.js";

export type HomeCopy = {
  title: string;
  description: string;
  ogImageAlt: string;
  availableLanguage: string;
  skipToContent: string;
  starFallback: string;
  nav: {
    home: string;
    primary: string;
    menu: string;
    product: string;
    bots: string;
    selfHost: string;
    openSource: string;
    grokBot: string;
    docs: string;
    blog: string;
    alternatives: string;
    alternativesMenu: string;
    viewOnGithub: string;
    iosApp: string;
  };
  hero: {
    badge: string;
    pill: string;
    heading: string;
    lead: string;
    headingMotion: {
      prefix: string;
      endings: readonly [
        summary: string,
        ...capabilities: [string, string, string, string, string, string, string, string],
      ];
    };
    getStarted: string;
    viewOnGithub: string;
    setupWithAgent: string;
    copiedForAgent: string;
    copyFailed: string;
  };
  selfHost: {
    eyebrow: string;
    heading: string;
    copy: string;
    features: Array<{ title: string; body: string }>;
  };
  roster: {
    eyebrow: string;
    heading: string;
    copy: string;
    bots: RosterBot[];
  };
  testimonials: {
    heading: string;
    pause: string;
    play: string;
    items: ReadonlyArray<{ quote: string; attribution: string }>;
  };
  faq: {
    heading: string;
    items: Array<{ question: string; answer: string }>;
  };
  openSource: {
    eyebrow: string;
    heading: string;
    copy: string;
    selfHostTitle: string;
    selfHostMeta: string;
    selfHostItems: string[];
    starOnGithub: string;
    readTheDocs: string;
    openClawAlternative: string;
    cloudTitle: string;
    cloudBadge: string;
    cloudMeta: string;
    cloudItems: string[];
    getStarted: string;
  };
  cta: {
    heading: string;
    copy: string;
    getStarted: string;
    viewOnGithub: string;
    openSourceValue: string;
    selfHostValue: string;
    stats: Array<{ value: "stars" | "license" | "openSource" | "selfHost"; label: string }>;
  };
  getStartedDialog: {
    closeLabel: string;
    eyebrow: string;
    title: string;
    copy: string;
    selfHostNow: string;
    selfHostHint: string;
    serverTitle: string;
    serverHint: string;
    signUp: string;
    logIn: string;
  };
  waitlist: {
    emailLabel: string;
    placeholder: string;
    submit: string;
    joining: string;
    success: string;
    added: string;
    error: string;
  };
  footer: {
    navLabel: string;
    languagesLabel: string;
    links: {
      docs: string;
      product: string;
      resources: string;
      changelog: string;
      alternatives: string;
      all: string;
      about: string;
      support: string;
      privacy: string;
      terms: string;
      company: string;
      blog: string;
      iosApp: string;
      androidApp: string;
      integrations: string;
      submitPlugin: string;
    };
  };
};

export type HomeTranslation = Pick<
  HomeCopy,
  | "title"
  | "description"
  | "ogImageAlt"
  | "availableLanguage"
  | "skipToContent"
  | "starFallback"
  | "selfHost"
  | "faq"
  | "footer"
> & {
  nav: Omit<HomeCopy["nav"], "grokBot">;
  hero: Pick<HomeCopy["hero"], "heading" | "headingMotion" | "lead">;
  roster: Omit<HomeCopy["roster"], "bots"> & { descriptions: Record<string, string> };
  openSource: Omit<
    HomeCopy["openSource"],
    "selfHostItems" | "starOnGithub" | "openClawAlternative" | "getStarted"
  >;
  cta: Pick<HomeCopy["cta"], "heading" | "copy">;
};
