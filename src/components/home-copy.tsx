import { ABOUT, FAQ, HOW_IT_WORKS } from "@/lib/home-content";
import { ROOT_URL } from "@/lib/seo-kit";

const HEADING = "text-[15px] font-bold text-ink";

/** Words that must not wrap inside themselves: "ADS-B" at its hyphen, an address after its "?". */
const UNBROKEN = /(ADS-B|\?airport=\w+)/;

/** A run of copy, with those words held together. */
function Prose({ text }: { text: string }) {
  return text.split(UNBROKEN).map((part, i) =>
    i % 2 ? (
      <span key={i} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * About ATC, How it works and the FAQ, at the foot of the airport's Sheet: under the traffic, so the map and the
 * airport's figures come first, and in the server's HTML, so readers and crawlers without the map get the same words.
 * Its headings are h3: the Sheet's title is the h2, and the page's one h1 is in the top bar.
 */
export function HomeCopy() {
  return (
    <div data-home-copy className="flex flex-col gap-5 border-t border-hairline px-4 pb-4 pt-4 text-sm leading-[20px] text-ink-2 max-[340px]:px-3">
      <section aria-labelledby="about-atc" className="flex flex-col gap-2">
        <h3 id="about-atc" className={HEADING}>
          About ATC
        </h3>
        {ABOUT.map((p) => (
          <p key={p.slice(0, 32)}>
            <Prose text={p} />
          </p>
        ))}
      </section>
      <section aria-labelledby="how-it-works" className="flex flex-col gap-2">
        <h3 id="how-it-works" className={HEADING}>
          How it works
        </h3>
        <ol className="flex flex-col gap-2.5">
          {HOW_IT_WORKS.map((step, i) => (
            <li key={step.title}>
              <p className="font-semibold text-ink">
                {i + 1}. {step.title}
              </p>
              <p>
                <Prose text={step.body} />
              </p>
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="atc-faq" className="flex flex-col gap-2">
        <h3 id="atc-faq" className={HEADING}>
          Questions
        </h3>
        <dl className="flex flex-col gap-2.5">
          {FAQ.map((item) => (
            <div key={item.question}>
              <dt className="font-semibold text-ink">{item.question}</dt>
              <dd>
                <Prose text={item.answer} />
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="text-[13px] text-muted">
        <a href={ROOT_URL} className="inline-flex min-h-6 items-center underline underline-offset-2 hover:text-ink">
          Part of badcodes.dev
        </a>
      </p>
    </div>
  );
}
