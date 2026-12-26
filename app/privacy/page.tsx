import type { Metadata } from "next"

export const metadata: Metadata = {
  title: "Privacy",
  description: "What this site records about a visit, and how to turn it off.",
}

export default function Privacy() {
  return (
    <article className="mx-auto prose py-10 dark:prose-invert">
      <h1>Privacy</h1>
      <p>
        This site has no accounts. It records your visit only if you allow it,
        to find out what works and what does not.
      </p>
      <h2>If you allow it</h2>
      <p>
        <a href="https://posthog.com/privacy">PostHog</a>, an analytics service,
        records for us:
      </p>
      <ul>
        <li>the pages you open, and the site you came from;</li>
        <li>
          a replay of your screen on this site: clicks, scrolling, pointer
          movement and pictures of the maps;
        </li>
        <li>
          what you type to the assistant in Ask the Data, sent or not, its
          answers, and what you open in them. What you type in other boxes is
          hidden;
        </li>
        <li>
          your browser, screen size, language, IP address and the rough location
          that goes with it.
        </li>
      </ul>
      <p>
        A random number kept in your browser tells us that two visits are by the
        same browser. We do not know your name, so please do not type it, or
        anything else personal.
      </p>
      <h2>If you do not</h2>
      <p>
        PostHog is not loaded and gets nothing. A browser that sends the Global
        Privacy Control signal is not asked, and counts as a no.
      </p>
      <h2>Changing your mind</h2>
      <p>
        Turn &ldquo;Record my visits&rdquo; on or off in Settings, at the top
        right of every page. Off stops the recording at once. It does not delete
        what was recorded before.
      </p>
      <h2>The assistant</h2>
      <p>
        Whatever you choose here, questions in Ask the Data go to
        Anthropic&rsquo;s Claude or Google&rsquo;s Gemini to be answered, and
        Anthropic, Google or both may read and keep them.
      </p>
    </article>
  )
}
