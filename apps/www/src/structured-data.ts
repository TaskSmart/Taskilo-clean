import { GITHUB_URL, SITE_NAME, SITE_URL } from "./site";

export function blogIndexStructuredData(
  posts: readonly {
    title: string;
    description: string;
    url: string;
    image: string;
    published: string;
    updated: string;
  }[],
) {
  const pageUrl = `${SITE_URL}/blog/`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["Blog", "CollectionPage"],
        "@id": `${pageUrl}#blog`,
        url: pageUrl,
        name: "Taskilo Journal",
        description:
          "Practical guides, product notes, and field research for people building and running useful AI companions.",
        inLanguage: "en",
        isPartOf: { "@id": `${SITE_URL}/#website` },
        publisher: { "@id": `${SITE_URL}/#organization` },
        mainEntity: {
          "@type": "ItemList",
          itemListElement: posts.map((post, index) => ({
            "@type": "ListItem",
            position: index + 1,
            item: {
              "@type": "BlogPosting",
              headline: post.title,
              description: post.description,
              url: post.url,
              image: post.image,
              datePublished: post.published,
              dateModified: post.updated,
            },
          })),
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${pageUrl}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Journal", item: pageUrl },
        ],
      },
    ],
  };
}

const LEGAL_NAME = "TaskSmart";

export type HomeFaqItem = {
  question: string;
  answer: string;
};

export type HomeStructuredDataInput = {
  pageUrl: string;
  title: string;
  description: string;
  siteDescription: string;
  inLanguage: string;
  defaultInLanguage: string;
  availableLanguages: string[];
  faq?: readonly HomeFaqItem[];
};

export function homeStructuredData(input: HomeStructuredDataInput) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        legalName: LEGAL_NAME,
        url: `${SITE_URL}/`,
        logo: `${SITE_URL}/brand/taskilo-mark.png`,
        email: "hello@taskilo.ai",
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "customer support",
          email: "hello@taskilo.ai",
          url: `${SITE_URL}/support/`,
          availableLanguage: input.availableLanguages,
        },
        address: {
          "@type": "PostalAddress",
          streetAddress: "131 Continental Dr, Suite 305",
          addressLocality: "Newark",
          addressRegion: "DE",
          postalCode: "19713",
          addressCountry: "US",
        },
        sameAs: [GITHUB_URL, "https://www.getinboxzero.com/"],
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: `${SITE_URL}/`,
        name: SITE_NAME,
        description: input.siteDescription,
        inLanguage: input.defaultInLanguage,
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "WebPage",
        "@id": `${input.pageUrl}#webpage`,
        url: input.pageUrl,
        name: input.title,
        description: input.description,
        inLanguage: input.inLanguage,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#software` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        description: input.siteDescription,
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "AI agent platform",
        operatingSystem: "Web, macOS, Linux, iOS, Android",
        isAccessibleForFree: true,
        codeRepository: GITHUB_URL,
        license: `${GITHUB_URL}/blob/main/LICENSE`,
        provider: { "@id": `${SITE_URL}/#organization` },
        inLanguage: input.availableLanguages,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
      },
      ...(input.faq && input.faq.length > 0
        ? [
            {
              "@type": "FAQPage",
              "@id": `${input.pageUrl}#faq`,
              url: input.pageUrl,
              mainEntity: input.faq.map((item) => ({
                "@type": "Question",
                name: item.question,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: item.answer,
                },
              })),
            },
          ]
        : []),
    ],
  };
}
