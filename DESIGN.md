---
version: alpha
name: discordjs-test-kit
description: The docs site of a fake Discord that a stock discord.js bot logs in to, so a test runs the bot as it ships.
# The stylesheets and pages that hold the shipped values, as paths or globs. Before anything ships, write "code: none".
# Every other value is Starlight's own (https://starlight.astro.build), the theme the site is built on.
code:
  - site/src/styles/custom.css
  - site/src/components/*.astro
  - site/src/assets/*.svg
  - site/public/favicon.svg
# The names are the same in every project, the values are this project's own. Add names it needs.
# A see-through color keeps its alpha, as "#RRGGBBAA".
colors:
  brand: "#FFC800"
  ink: "#15140F"
  primary: "{colors.brand}"
  primary-hover: "#D9A300"
  on-primary: "{colors.ink}"
  light:
    surface: "#FFFFFF"
    surface-raised: "#F7F6F2"
    surface-hover: "{colors.light.surface-raised}"
    surface-selected: "{colors.light.surface-raised}"
    chip: "#EDEBE4"
    on-chip: "{colors.light.on-surface}"
    result: "#FFF0B3"
    on-result: "{colors.light.on-surface}"
    result-line: "#3D2D00"
    on-surface: "#3A3730"
    on-surface-strong: "{colors.ink}"
    on-surface-muted: "#5E5A4F"
    on-surface-link: "#7A5A00"
    on-surface-error: "{colors.light.on-surface-strong}"
    line: "#C9C5B8"
    line-soft: "{colors.light.chip}"
    line-nested: "#908B7D"
    icon: "#24221D"
    focus: "{colors.light.on-surface-link}"
    disabled: "{colors.light.chip}"
    on-disabled: "{colors.light.line-nested}"
  dark:
    surface: "{colors.ink}"
    surface-raised: "{colors.light.icon}"
    surface-hover: "{colors.dark.surface-raised}"
    surface-selected: "{colors.dark.surface-raised}"
    chip: "{colors.light.on-surface}"
    on-chip: "{colors.dark.on-surface}"
    result: "#3A2F00"
    on-result: "{colors.dark.on-surface}"
    result-line: "{colors.brand}"
    on-surface: "{colors.light.line}"
    on-surface-strong: "#F7F5EE"
    on-surface-muted: "{colors.light.line-nested}"
    on-surface-link: "{colors.brand}"
    on-surface-error: "{colors.dark.on-surface-strong}"
    line: "{colors.dark.chip}"
    line-soft: "{colors.dark.surface-raised}"
    line-nested: "{colors.light.on-surface-muted}"
    icon: "#E9E6DC"
    focus: "{colors.brand}"
    disabled: "{colors.dark.chip}"
    on-disabled: "{colors.dark.on-surface-muted}"
typography:
  headline-lg:
    fontFamily: Archivo Variable
    fontSize: 42px
    fontWeight: 600
    lineHeight: 1.2
  headline-md:
    fontFamily: Archivo Variable
    fontSize: 35px
    fontWeight: 600
    lineHeight: 1.2
  headline-sm:
    fontFamily: Archivo Variable
    fontSize: 29px
    fontWeight: 600
    lineHeight: 1.2
  title-md:
    fontFamily: Archivo Variable
    fontSize: 24px
    fontWeight: 400
    lineHeight: 1.2
  title-sm:
    fontFamily: Archivo Variable
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.2
  body-md:
    fontFamily: Archivo Variable
    fontSize: 16px
    fontWeight: 400
    lineHeight: 28px
  body-sm:
    fontFamily: Archivo Variable
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.4
  label-md:
    fontFamily: Archivo Variable
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.4
  label-sm:
    fontFamily: Archivo Variable
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.25
  code:
    fontFamily: JetBrains Mono Variable
    fontSize: 14px
    fontWeight: 400
    lineHeight: 24.5px
  code-inline:
    fontFamily: JetBrains Mono Variable
    fontSize: 13px
    fontWeight: 400
    lineHeight: 22.75px
rounded:
  control: 8px
  card: 8px
  row: 4px
  code: 0px
spacing:
  tap: 40px
  stack: 16px
  gap: 16px
  section: 52.5px
  margin: 24px
  page: 720px
  sidebar: 300px
  header: 64px
motion:
  state-change:
    duration: 200ms
    timingFunction: ease-in-out
# These use the light colors. In the dark theme, read {colors.light.x} as {colors.dark.x}.
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.control}"
    height: "{spacing.tap}"
    padding: 0 16px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-secondary:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.control}"
    height: "{spacing.tap}"
    padding: 0 16px
  button-secondary-hover:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface-strong}"
  button-disabled:
    backgroundColor: "{colors.light.disabled}"
    textColor: "{colors.light.on-disabled}"
    typography: "{typography.label-md}"
    rounded: "{rounded.control}"
    height: "{spacing.tap}"
    padding: 0 16px
  link:
    textColor: "{colors.light.on-surface-link}"
    typography: "{typography.body-md}"
  field:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface-strong}"
    typography: "{typography.body-md}"
    rounded: "{rounded.control}"
    height: "{spacing.tap}"
    padding: 0 12px
  row:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.row}"
    height: "{spacing.tap}"
    padding: 0 8px
  row-selected:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.ink}"
    typography: "{typography.label-md}"
    rounded: "{rounded.row}"
    height: "{spacing.tap}"
    padding: 0 8px
  card:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.card}"
    padding: 16px
  result:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.row}"
    padding: 12px 16px 12px 48px
  result-focus:
    backgroundColor: "{colors.light.result}"
    textColor: "{colors.light.on-result}"
  chip:
    backgroundColor: "{colors.light.chip}"
    textColor: "{colors.light.on-chip}"
    typography: "{typography.code-inline}"
    rounded: "{rounded.code}"
    padding: 2px 6px
---

# discordjs-test-kit

These rules decide what ships. A color or font that isn't in this file isn't in the product. A draft may break any rule if it says which one and why.

Each rule ends with how a break is caught: `[lint]` a command fails, `[axe]` an accessibility test fails, `[review]` someone looks at the screen.

This file covers the docs site in `site/`. The README is read on GitHub and npm, in their look, under our logo.

## Overview

- **What it is:** the docs of a fake Discord that a stock discord.js bot logs in to, so a test runs the bot as it ships.
- **Who it is for:** a developer with a discord.js bot, or their coding agent, who came to copy a test that works.
- **Looks like:** the round target on the side of a crash-test car, and the warm gray paper of its manual. See `@site/src/assets/mark.svg`.
- **Never looks like:** Discord, with its violet-blue and its smiling game controller.

## Logo

- **Files:** `@site/src/assets/mark.svg` on any background, `@site/public/favicon.svg` for the browser tab, which is the same drawing, and `@site/src/assets/wordmark.svg` for the name, which takes the color of the text around it. The README opens with both in one picture, `@docs/img/logo-light.svg` and `@docs/img/logo-dark.svg`.
- **Shows:** the target that crash-test cars carry: a `brand` disc with two `ink` quarters. A bot fails here, in a test, and not on Discord.
- **The mark is 40px wide in the header and 32px on a phone, with 24px between it and the name from 1152px up, and 16px below that.** [review]
  Why (inferred): the two quarters blur into one dark spot when the mark gets small beside its name.
  <!-- 2026-12-10: site/src/components/SiteTitle.astro -->
- **The name in the header is always `wordmark.svg`, never typed in Archivo.** [review]
  Why: it is Archivo at its widest, and the font file the site loads has no wide letters, because they triple its size.
  <!-- 2026-12-10: site/src/components/SiteTitle.astro -->
- **Every app icon and favicon has its own background.** [review]
  Why: it sits on white tabs and on dark sidebars, and a bare mark disappears on one of them. Here the yellow disc is that background.
  <!-- 2026-12-26: house rule icon-tile -->

## Colors

- `brand`, `ink`: the two colors of the mark. `ink` is also the name in the header in the light theme; in the dark theme the name is `brand`.
- `primary`, `primary-hover`, `on-primary`: the one main action of a page, not built yet; `primary-hover` is also the border of the search field in focus in the dark theme.
- `surface`: the page, the sidebar in the light theme, and the menu on a phone.
- `surface-raised`: the header and a block of code, and from 800px up the sidebar in the dark theme.
- `surface-hover`, `surface-selected`: a row of a table or list under the pointer, and a row while it is pressed; neither is built yet.
- `chip`, `on-chip`: a piece of code inside a sentence.
- `result`, `on-result`, `result-line`: a search result reached with the keyboard, its words, and the 1px outline it has then and under the pointer.
- `on-surface`, `on-surface-strong`, `on-surface-muted`: text; titles, the head of a table and what is under the pointer; the links of "On this page".
- `on-surface-link`, `on-surface-error`: links, the GitHub icon, and the part you are reading under "On this page"; errors, which don't exist yet.
- `line`, `line-soft`, `line-nested`: borders and the line under a table row; the line under the title and the one left of "On this page"; the branch that ties a search result to its parts. In the light theme, `line-soft` is also under the header and beside the sidebar.
- `icon`, `focus`: the search icon on a phone; the ring around the focused control.
- `disabled`, `on-disabled`: a button that can't be pressed, not built yet.
- **Code:** the words in a block of code have the colors of Starlight's own code theme, the only ones without a name here.
- **Themes:** light and dark, following the system until the reader picks one in the header.
- **In the light theme, `brand` is only a fill under `ink`, never the color of a word, an icon or a line.** [review]
  Why: yellow reaches 1.55:1 on white, so nobody could read it. Links are the dark ochre `on-surface-link` for that reason.
  <!-- 2026-11-18: site/src/styles/custom.css, "Yellow is 1.55:1 on white; this ochre is 6.4:1" -->
- **The page you are on is the only yellow row of the sidebar, in both themes.** [review]
  Why (inferred): with 18 pages in the list, it shows where you are before you read a word.
  <!-- 2026-11-18: site/src/styles/custom.css, "The current page in the sidebar: the brand yellow with ink text" -->
- **Every text, except on a disabled control, reaches 4.5:1 against what is behind it, in every theme; text of 24px, or 19px bold, reaches 3:1.** [axe]
  Why: this is the WCAG AA line, and below it people with moderately low vision lose the words.
  <!-- 2026-12-17: house rule contrast -->

## Typography

- `headline-lg`: the title of a page.
- `headline-md`, `headline-sm`: a heading in the text, and one under it.
- `title-md`, `title-sm`: the name of the previous or next page and the title of a card; the words "On this page".
- `body-md`: every sentence, and a table.
- `body-sm`: a page in a group of the sidebar, the search button, and the small line of a card.
- `label-md`, `label-sm`: a group in the sidebar and a page outside one, the head of a table and the words on a button; a link of "On this page".
- `code`, `code-inline`: a block of code; a piece of code inside a sentence.
- **Every arrow and operator in code shows the characters the reader types, with `font-variant-ligatures: none`.** [review]
  Why: JetBrains Mono draws `=>` as one arrow and `!==` as another sign, and a reader copies what they see.
  <!-- 2026-11-18: site/src/styles/custom.css, "Samples should show what the reader types" -->
- **Every number that updates or sits in a column uses `font-variant-numeric: tabular-nums`.** [review]
  Why: digits of different widths make a number jump as it changes and break the column.
  <!-- 2026-12-17: house rule tabular-numbers -->
- **Monospace is only for code and prompts; labels, captions and values never use it.** [review]
  Why (inferred): monospace labels are what a model reaches for by default, so they make a page look generated.
  <!-- 2026-12-16: house rule no-monospace -->

## Layout

- `header`, `sidebar`, `page`: the height of the header; the width of the sidebar; the widest a line of text, a table or a block of code gets.
- `margin`: the space at both sides of the header, and beside the text from 1152px up; beside the text it is 16px below that.
- `stack`, `gap`: between any two blocks of a page, from two paragraphs to a paragraph and the cards or buttons under it; between two cards or two buttons, side by side or one under the other.
- `section`: above a heading in the text, 1.5 times the heading's own size.
- `tap`: the smallest height and width of anything you tap.
- **Title:** it starts 40px under the header, or under the 48px bar "On this page" that is there below 1152px. Under the title come 24px, a 1px `line-soft` across the page, 24px again, and the text.
- **Columns:** the sidebar is on the left, the text beside it, and "On this page" on the right from 1152px up.
- **On a phone:** under 800px the sidebar becomes a menu behind a button, `margin` is 16px, the header 56px high, `headline-lg` 35px, `headline-md` 29px and `headline-sm` 24px. The sizes change at 800px, with no steps in between. Two cards are one under the other when each has less than 288px.
- **Every tap target, except a link inside a sentence, is at least `{spacing.tap}` tall and wide.** [review]
  Why: a thumb misses a smaller one, or hits what is next to it.
  <!-- 2026-12-17: house rule tap-size -->
- **Every input sets its text at 16px or larger.** [review]
  Why: iOS Safari zooms the whole page when a smaller one gets focus.
  <!-- 2026-12-17: house rule input-text -->
- **No page scrolls sideways from 320px up; every word too long for its line wraps or ends in "…".** [review]
  Why: on a page wider than the phone, the end of every line is off the screen. A line of code wraps, and a wide table scrolls inside its own box.
  <!-- 2026-07-03: house rule no-sideways-scroll -->
- **No font, picture or number moves anything else when it arrives.** [review]
  Why: the line someone reads, or the button they reach for, is no longer where it was. The stand-in fonts in `custom.css` are scaled to the web fonts for this.
  <!-- 2026-12-23: house rule nothing-jumps -->

## Elevation

- **No new card, block or button has a shadow.** [review]
  Why (inferred): code is what people came for, and shadows around it would pull the eye to the boxes.
  <!-- 2026-11-18: site/src/styles/custom.css, which adds none to Starlight's -->
- **Starlight's own shadows:** `--sl-shadow-lg` on the search window and the skip link; `--sl-shadow-md` on the two links at the end of a page, the menu button on a phone, and the list that "On this page" opens below 1152px. The page behind the search window is dimmed and blurred.

## Shapes

- `control`, `card`: a button, a field and the search window; the two links at the end of a page.
- `row`, `code`: a page in the sidebar and a search result; code, which has square corners.
- **A selected, hovered or flagged row is tinted whole, never marked by a colored border on one side.** [review]
  Why: the side stripe is a mark of generated pages.
  <!-- 2026-12-16: house rule no-side-stripe -->

## Motion

- `state-change`: the arrow of a group or of "Setup" turning as it opens, and the copy button of a block of code fading in. The page itself changes at once.
- **Every movement stops under `prefers-reduced-motion: reduce`.** [review]
  Why: movement makes some people dizzy, and this setting is how they say so.
  <!-- 2026-12-17: house rule reduced-motion -->

## Pictures

- **Pictures:** none. A page shows a test and says what to notice in it.
- **Icons:** the ones that come with Starlight, in the color of the words beside them: 14px, 16px and 20px in the header, 20px beside a group, 24px on the two links at the end of a page.
- **Charts:** one, in the README, in GitHub's font and grays: blue is REST routes and orange is gateway events, each a bar with its name and count above it. See `@docs/img/coverage-light.svg`.

## Voice & Content Strategy

- **Writes like this:** "Self-assign roles are a panel of buttons. Each press adds the role, or removes it if the member has it."
- **Never like this:** "Supercharge your bot testing with a powerful, developer-friendly mocking toolkit!"
- **Capitals:** sentence case for titles, headings and the sidebar; `discord.js` and `discordjs-test-kit` stay in small letters.
- **Every whole test on a page is a file of `test/docs/` that the tests run and the site's build typechecks.** [lint] `npm test`, and `npm run build` in `site/`
  Why: a sample nobody runs goes stale, and a reader finds out in their own project.
  <!-- 2026-12-10: site/ec.config.mjs, "A sample that doesn't typecheck fails the build" -->
- **Every recipe shows its test first; its bot, when it has one, is folded under "Setup".** [review]
  Why: the test is what the reader came for, and the bot it runs is theirs.
  <!-- 2026-12-22: site/src/components/Sample.astro, "Fold that part, so the page shows the test first" -->
- **No page cites a decision record or uses a term of `GLOSSARY.md` that isn't plain English.** [review]
  Why: people who write bots read these pages, and those terms are for people who work on the kit.
  <!-- 2026-11-18: CLAUDE.md, "write them in plain words, and don't cite ADRs there" -->
- **Every error says what failed and what to do next, and every empty view says how to fill it.** [review]
  Why: "Something went wrong" leaves the reader with nothing to do. "Couldn't sign out. Try again." is enough.
  <!-- 2026-12-17: house rule error-text -->
- **One thing has one name on every screen.** [review]
  Why (inferred): people read two names as two things.
  <!-- 2026-12-17: house rule one-name -->
- **Every page says each thing once.** [review]
  Why (inferred): the second time reads as filler, and it goes stale when only the first is changed.
  <!-- 2026-12-23: house rule said-once -->
- **No line answers a question the reader didn't ask: how the page or a picture was made, a worry they didn't have, a welcome.** [review]
  Why: people skip a wall of text, and the line they came for goes with it.
  <!-- 2026-12-21: house rule nobody-asked -->
- **Every number and claim is one the product can prove.** [review]
  Why: an invented figure is a promise somebody has to keep.
  <!-- 2026-12-17: house rule no-unproven-claim -->

## Components

- `button-primary`, `button-secondary`, `button-disabled`: not built yet. The second is made like the search button in the header, with a 1px `line` around it. The other two have no border.
- `link`: a line under the words at the font's own position, in a sentence and on its own. Its color is set in `@site/src/styles/custom.css`.
- `field`: the one that exists is the search field, 51px high with 16.8px text, an icon on its left and no label or error; its colors come from `@site/src/styles/custom.css`. A new one has the same 1px `line` around it. Its label goes 8px above it in `label-md` and `on-surface-strong`, and its error 8px below it in `body-md` and `on-surface-error`.
- `row`, `row-selected`: a page in the sidebar, colored in `@site/src/styles/custom.css`. In a group it is in `body-sm`, and outside one in `label-md` and `on-surface-strong`, 8px above the next. In a new list the rows are as named here, and touch with nothing between them. In the dark theme the words of `row-selected` are the brown of `result`.
- `card`: the links to the previous and next page, as at the end of `@site/src/content/docs/recipes/button-roles.mdx`, with a 1px `line` around them: an arrow, and 8px from it "Previous" or "Next" in `body-md` over the name of the page. In a new card, a title is `title-md` in `on-surface-strong`, a text `body-md`, a small line `body-sm` in `on-surface-muted`, and a link `link`, each 8px from the next.
- `result`, `result-focus`: a page found by the search, with its parts under it, colored in `@site/src/styles/custom.css`.
- `chip`: a piece of code inside a sentence, as in `@site/src/content/docs/index.mdx`.
- **Table:** a 1px `line` under every row, the last one too; 8px above and below the words, 32px between the words of two columns, and none at the left and right ends. See `@site/src/content/docs/reference/actions.md`.
- **Code block:** a `surface-raised` block with a 1px `line` around it. Code from a file has the file's name in a tab on top, with a 1px line in `on-surface-link` along its top edge; a command has a bar with three dots there. See `@site/src/components/Sample.astro`.
- **Setup:** a fold with its word in `label-md`, a 20px arrow before it and a 2px `line` on its left, 16px away. See `@site/src/components/Sample.astro`.
- **States:** under the pointer, a `link` and a row turn `on-surface-strong`, the border of a button and a card turns `on-surface`, and that of a "Setup" `on-surface-link`. In focus, the border of the search field turns `on-surface-link`, or `primary-hover` in the dark theme, a search result turns `result`, and a block of code has a 3px ring of its own; the rest has the ring of the browser. A field with an error keeps its border.
- **Every name in a code sample that shows its type has no line under it, and a tint of 20% `on-surface-muted` under the pointer.** [review]
  Why: a page of code full of underlines doesn't look like the reader's editor.
  <!-- 2026-12-10: site/src/styles/custom.css, "no underline, as in a code editor" -->
- **Every view has one `button-primary`; all its other buttons are `button-secondary`.** [review]
  Why (inferred): with several equal buttons people stop to compare instead of acting.
  <!-- 2026-12-17: house rule one-main-action -->
- **Every control has its own look for `:hover`, `:focus-visible`, `:active` and `:disabled`.** [review]
  Why (inferred): a control that doesn't react reads as broken, and a disabled one that looks idle gets clicked.
  <!-- 2026-12-22: house rule control-states -->
- **Every action works with the keyboard alone.** [review]
  Why: some people can't use a pointer, and a click handler on a `div` leaves them out.
  <!-- 2026-07-03: house rule keyboard -->
- **Every view that loads or runs something is drawn empty, running, partly done, failed and done.** [review]
  Why: people get stuck in the first four, and those are the ones nobody draws.
  <!-- 2026-12-17: house rule data-states -->
- **Every wait shows the step, the time or the count, never a spinner alone.** [review]
  Why: a spinner with no number tells people nothing.
  <!-- 2026-12-17: house rule waiting-progress -->
- **Every navigation, card and button link that leaves the site ends in a ↗ at 0.8em and 70% opacity, 0.25em after the words.** [review]
  Why (inferred): people know before they click that they are leaving.
  <!-- 2026-12-17: house rule leaving-arrow -->

## Do's and Don'ts

- **No gradient, glass, blurred shadow, emoji, filler stat, purple-to-blue palette, row of three icon cards or card inside a card, unless a name or a rule here asks for it.** [review]
  Why: these are what a model draws when nobody decided, so the page could belong to any product.
  <!-- 2026-12-17: house rule no-default-look -->
- **Every screen and mock uses real names, numbers and errors at their real length.** [review]
  Why: placeholder text hides the long names and large numbers that break a layout.
  <!-- 2026-12-17: house rule real-content -->
- **Every new screen, logo and icon is shown as a picture, in every theme and at phone width, before it ships.** [review]
  Why: the owner approves what they can see, and won't read a description of it.
  <!-- 2026-12-26: house rule shown-first -->

## Open questions

- The site has no button, no error, no disabled control and no row under the pointer in a table yet, so those are a first guess, taken from the search button and the sidebar.
  Default: build them as written here.
- A page in the sidebar is 28px high, or 32px outside a group, and a link of "On this page" 24px. In the menu on a phone a page is 32px with 16px text, or 36px with 18px text outside a group. All are under the 40px rule.
  Default: 40px in anything new.
- Nothing on the site has a look of its own while it is pressed, and the focus ring is the browser's own.
  Default: `primary-hover` on a pressed `button-primary`, and a 2px ring of `focus` 2px away on anything new.
- Every page has the sidebar.
  Default: a page without one has its text in a centered column `page` wide.
- The GitHub icon in the header leaves the site with no ↗.
  Default: leave it, because the icon already says where it goes.
