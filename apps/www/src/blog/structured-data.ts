import { SITE_NAME, SITE_URL } from "../site";
import { BLOG_AUTHOR } from "./format";

export function blogPostStructuredData(input: {
  pageUrl: string;
  title: string;
  description: string;
  published: string;
  updated: string;
  image: string;
  categoryLabel: string;
  categoryUrl: string;
  wordCount?: number;
}) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        "@id": `${input.pageUrl}#article`,
        headline: input.title,
        description: input.description,
        datePublished: input.published,
        dateModified: input.updated,
        inLanguage: "en",
        articleSection: input.categoryLabel,
        ...(input.wordCount ? { wordCount: input.wordCount } : {}),
        author: {
          "@type": "Person",
          name: BLOG_AUTHOR,
        },
        publisher: {
          "@type": "Organization",
          name: SITE_NAME,
          url: `${SITE_URL}/`,
          logo: {
            "@type": "ImageObject",
            url: `${SITE_URL}/brand/taskilo-mark.png`,
            width: 512,
            height: 512,
          },
        },
        image: [input.image],
        isPartOf: {
          "@type": "Blog",
          "@id": `${SITE_URL}/blog/#blog`,
          name: "Taskilo Journal",
          url: `${SITE_URL}/blog/`,
        },
        mainEntityOfPage: input.pageUrl,
        url: input.pageUrl,
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${input.pageUrl}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Blog", item: `${SITE_URL}/blog/` },
          {
            "@type": "ListItem",
            position: 3,
            name: input.categoryLabel,
            item: input.categoryUrl,
          },
          { "@type": "ListItem", position: 4, name: input.title, item: input.pageUrl },
        ],
      },
    ],
  };
}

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
