// The docs' pages by section, read from their frontmatter. llms.txt (astro.config.mjs) and the 404
// pages list them from here. Reads the files itself: astro.config.mjs can't query the collection.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// The build runs from site/.
const docs = resolve(process.cwd(), "src/content/docs");

function readPage(file) {
  const text = readFileSync(resolve(docs, file), "utf8");
  const frontmatter = text.split(/^---$/m)[1];
  const field = (name) =>
    new RegExp(`^\\s*${name}: (["']?)(.+)\\1$`, "m").exec(frontmatter)?.[2];
  return {
    slug: file.replace(/\.mdx?$/, ""),
    title: field("title"),
    description: field("description"),
    order: Number(field("order") ?? Infinity),
  };
}

const section = (label, files) => ({ label, pages: files.map(readPage) });
const folder = (label, name) => {
  const { pages } = section(
    label,
    readdirSync(resolve(docs, name)).map((file) => `${name}/${file}`),
  );
  return {
    label,
    pages: pages.sort(
      (a, b) => a.order - b.order || a.title.localeCompare(b.title),
    ),
  };
};

export const sections = [
  section("Start here", ["quickstart.mdx", "agents.mdx", "testing-guide.mdx"]),
  folder("Guides", "guides"),
  folder("Recipes", "recipes"),
  folder("Concepts", "concepts"),
  section("Command line", ["check-permissions.mdx", "check-failures.mdx"]),
  folder("Reference", "reference"),
];
// TypeDoc writes this page during the build, so there is no file to read yet.
sections.at(-1).pages.push({
  slug: "api/readme",
  title: "API reference",
  description: "Every exported function and type, with its signature.",
});

/** The sections as Markdown, each page linked to its Markdown version. */
export const markdownIndex = (site) =>
  sections
    .map(
      ({ label, pages }) =>
        `## ${label}\n\n${pages
          .map(
            ({ slug, title, description }) =>
              `- [${title}](${new URL(`${slug}.md`, site)}): ${description}`,
          )
          .join("\n")}`,
    )
    .join("\n\n");
