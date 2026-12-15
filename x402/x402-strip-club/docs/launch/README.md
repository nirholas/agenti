# Launch kit

Drafts for announcing and listing x402 Strip Club. Nothing here has been posted
or submitted: the owner reviews, edits and publishes each item. This folder is
not rendered on the website.

| File | What |
|---|---|
| [copy.md](copy.md) | One-liner, short and long descriptions, tags, screenshots: paste into any listing |
| [listings.md](listings.md) | MCP Registry, Smithery, Glama, PulseMCP, mcp.so, awesome lists: exact entry text and steps |
| [posts.md](posts.md) | Show HN, Product Hunt, Reddit, X / Bluesky / Farcaster thread, LinkedIn |
| [article.md](article.md) | Long-form article: how a self-settling x402 merchant works |
| [video-script.md](video-script.md) | 75-second demo video script |

## Before launching

- [x] npm package published: `x402-strip-club` 1.0.0 on 2026-12-15, 1.0.1 adds
      `npx -y x402-strip-club mcp` (the form the MCP Registry entry runs).
- [ ] A public club with `/mcp` reachable over HTTPS (for the claude.ai and ChatGPT
      connector instructions). <https://three.ws> serves the club's paid routes, but
      `https://three.ws/mcp` is a different MCP server (checked 2026-12-14), so a
      hosted club is needed before telling people to add a remote connector.
- [ ] Static demo hosted (GitHub Pages is blocked while Actions billing is locked).
- [ ] Clean-machine install checked: `git clone`, `npm install`, `npm run dev`, tip in demo mode.
- [ ] Social preview image uploaded in the repository settings (`docs/media/banner.png`, 1280×640).
- [ ] Issues triaged; a few `good first issue` items open (see [listings.md](listings.md#good-first-issues)).
- [ ] Timing: weekday morning US Eastern for Hacker News and Product Hunt.

## A note on the name

"Strip Club" will trip content filters on some sites (Product Hunt, some
subreddits, ad-supported newsletters). The project is non-explicit: clothed,
stylised avatars dancing routines. Lead with what it demonstrates (a complete
x402 merchant that settles its own payments, with an MCP server) and state the
content rule plainly in the first comment. Where a community bans the theme,
skip it rather than renaming the project for one post.

## Never

No bought stars or upvotes, no sock-puppet accounts or comments, no posting the
same text to many subreddits at once, no pull requests to lists that do not fit.
