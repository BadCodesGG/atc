import { ABOUT, FAQ, HOW_IT_WORKS } from "./home-content";
import { llmsFullTxt, llmsTxt, ROOT_URL } from "./seo-kit";
import { CASE_STUDY_URL, SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "./site";

const details = ABOUT.join("\n\n");

/** /llms.txt: what the site is and where to read more. */
export function llmsIndex(): string {
  return llmsTxt({
    name: SITE_NAME,
    summary: SITE_DESCRIPTION,
    details,
    sections: [
      {
        title: "Pages",
        links: [
          { title: "ATC", url: `${SITE_URL}/`, description: "the live map and airport dioramas, with About, How it works and FAQ" },
          { title: "Full text", url: `${SITE_URL}/llms-full.txt`, description: "the page's copy as plain Markdown" },
        ],
      },
      {
        title: "About the author",
        links: [
          { title: "Case study", url: CASE_STUDY_URL, description: "how ATC was built" },
          { title: "badcodes.dev", url: ROOT_URL, description: "the other apps by the same author" },
        ],
      },
    ],
  });
}

/** /llms-full.txt: the page's copy itself. */
export function llmsFull(): string {
  return llmsFullTxt({
    name: SITE_NAME,
    summary: SITE_DESCRIPTION,
    details,
    sections: [
      { title: "How it works", entries: HOW_IT_WORKS.map((step) => ({ title: step.title, body: step.body })) },
      { title: "FAQ", entries: FAQ.map((item) => ({ title: item.question, body: item.answer })) },
    ],
  });
}
