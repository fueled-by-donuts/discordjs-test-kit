import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection } from "astro:content";
// The converter behind llms-full.txt, which the package doesn't export. A relative path because
// its exports only list the plugin.
import { entryToSimpleMarkdown } from "../../node_modules/starlight-llms-txt/entryToSimpleMarkdown.ts";

// Every page as Markdown, at its address plus .md. Agents read these instead of the HTML, where
// the navigation comes first and hover types fill the samples.
export const getStaticPaths = (async () =>
  (await getCollection("docs")).map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async (context) => {
  const { entry } = context.props;
  const { title, description } = entry.data;
  const body = (await entryToSimpleMarkdown(entry, context))
    // Code blocks come back with their blank lines doubled.
    .replaceAll(/\n{3,}/g, "\n\n")
    // Links between pages stay in Markdown, and are whole for a tool that shows only the text.
    .replaceAll(
      /\]\(\/([^)#.]*?)\/?(#[^)]*)?\)/g,
      (_link, path, hash = "") =>
        `](${new URL(`${path || "index"}.md${hash}`, context.site)})`,
    )
    // What's left on this site is a file, such as /llms.txt.
    .replaceAll("](/", `](${context.site}`);
  const about = `*From the docs of discordjs-test-kit, a free, MIT-licensed npm package that tests discord.js bots against a fake Discord. All pages: ${new URL("llms.txt", context.site)}*`;
  return new Response(
    `${[`# ${title}`, description && `> ${description}`, about, body].filter(Boolean).join("\n\n")}\n`,
  );
};
