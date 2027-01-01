import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightTypeDoc, { typeDocSidebarGroup } from "starlight-typedoc";
import { markdownIndex } from "./src/docs-index.mjs";

// Absolute URLs in llms.txt and the sitemap. The deploy sets SITE_URL to the public address.
const site = process.env.SITE_URL || "http://localhost:4321";

export default defineConfig({
  site,
  integrations: [
    starlight({
      title: "discordjs-test-kit",
      description:
        "A fake Discord that a stock discord.js bot logs in to, so a test runs the bot as it ships.",
      // src/pages/404.astro
      disable404Route: true,
      components: {
        Head: "./src/components/Head.astro",
        SiteTitle: "./src/components/SiteTitle.astro",
      },
      customCss: [
        "@fontsource-variable/archivo/wght.css",
        "@fontsource-variable/jetbrains-mono",
        "./src/styles/custom.css",
      ],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/fueled-by-donuts/discordjs-test-kit",
        },
      ],
      plugins: [
        // llms.txt for agents reading the docs on the web: guides first, the API reference last,
        // and llms-small.txt without the reference.
        starlightLlmsTxt({
          promote: [
            "index",
            "quickstart",
            "agents",
            "concepts/the-server",
            "concepts/members",
            "concepts/waiting",
            "concepts/unmodelled-requests",
            "concepts/failed-tests",
            "check-permissions",
            "check-failures",
            "guides/**",
            "recipes/**",
            "testing-guide",
          ],
          demote: ["api/**"],
          exclude: ["api/**"],
          details: `A test runs the bot's commands, presses its buttons and reads its replies as a member would, with the bot's real code on the real discord.js. It's for anyone with a discord.js 14 bot who tests with Vitest. It needs no bot token, no test server and no account.

- Price: free and open source, under the MIT license.
- Needs: discord.js 14.26.4 or later, Vitest 4.1.2+ or 5, and Node 22, 24 or 26. It doesn't run in Jest.
- Install: \`npm install --save-dev discordjs-test-kit\`
- Then follow the skill in the package: \`node_modules/discordjs-test-kit/skills/discordjs-test-kit/SKILL.md\`. The Testing guide page below is the same text.

Every page below is Markdown. For a page's address without \`.md\`, add it, or send \`Accept: text/markdown\`. Read the pages you need: the documentation sets at the end hold them all in one file, which is long enough for some tools to cut.

${markdownIndex(site)}`,
          // The link beside each heading, which reads as "Section titled …" in text.
          customSelectors: { all: [".sl-anchor-link"] },
          // Collapsing whitespace runs the testing guide's heading into its first paragraph.
          minify: { whitespace: false },
        }),
        // The reference is generated from the kit's public API on every build, so it can't drift.
        starlightTypeDoc({
          entryPoints: ["../src/index.ts"],
          tsconfig: "../tsconfig.build.json",
          sidebar: { label: "API reference", collapsed: true },
          typeDoc: {
            sourceLinkTemplate:
              "https://github.com/fueled-by-donuts/discordjs-test-kit/blob/{gitRevision}/{path}#L{line}",
          },
        }),
      ],
      sidebar: [
        { label: "Quickstart", slug: "quickstart" },
        { label: "Get started with your agent", slug: "agents" },
        {
          label: "Concepts",
          items: [{ autogenerate: { directory: "concepts" } }],
        },
        {
          label: "Guides",
          items: [{ autogenerate: { directory: "guides" } }],
        },
        {
          label: "Recipes",
          items: [{ autogenerate: { directory: "recipes" } }],
        },
        { label: "Check permissions", slug: "check-permissions" },
        { label: "Check failures", slug: "check-failures" },
        { label: "Testing guide", slug: "testing-guide" },
        {
          label: "Reference",
          items: [{ autogenerate: { directory: "reference" } }],
        },
        typeDocSidebarGroup,
        {
          label: "Changelog",
          link: "https://github.com/fueled-by-donuts/discordjs-test-kit/blob/main/CHANGELOG.md",
        },
      ],
    }),
  ],
  // Pages pull their code samples from ../test/docs, outside the site's root.
  vite: { server: { fs: { allow: [".."] } } },
});
