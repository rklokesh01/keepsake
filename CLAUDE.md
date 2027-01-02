# Keepsake: notes for Claude

Read this before changing anything. `README.md` is the owner's guide; this file is how it works and what to be careful with.

Keepsake is one person's Are.na-style library of images, clips, links and notes. It has two parts:

- **Website**: plain HTML, CSS and JavaScript on GitHub Pages, at https://rklokesh01.github.io/keepsake/. No build step, no framework, no dependencies.
- **Chrome extension** (`extension/`): puts a Save button on images and videos on any site, and commits them here.

There is no server. This repository is the database: every save is a commit made from the browser.

## Taking over

Any Claude account can work on this. Nothing about the project lives only in an earlier chat.

1. **Get the code.** The repository is public: `git clone https://github.com/rklokesh01/keepsake`. Always start from a fresh copy; the owner and other Claude sessions may have changed it since.
2. **Read** the rules below and "Decisions already made". Check `CHANGELOG.md` for what changed last.
3. **Make the change, then test:** `sh tests/run.sh`. Every line should say PASS.
4. **Publish.** You need one of these, in order of preference:
   - **GitHub connected to this Claude account** (claude.ai settings, Connectors), signed in as the repository's owner or a collaborator, with access to `keepsake`. Then commit and push to `main`.
   - **The owner's browser**, signed in to GitHub: upload at `https://github.com/rklokesh01/keepsake/upload/main/<folder>`. It keeps no folder structure, so do one folder at a time.
   - **Neither:** give the owner the changed files and that upload link.
5. **Just before publishing, pull again.** If a code file you changed also changed on GitHub, merge; don't overwrite.
6. **Check the live site** a minute or two later, add a line to `CHANGELOG.md`, and tell the owner whether the extension needs a reload.

Some things are not in the repository, on purpose:

- **The GitHub token.** It is in the owner's browsers, and has an expiry date chosen when it was made. You never need to see it. If saving stops everywhere at once, it has probably expired.
- **The owner's Keepsake password**, if set.
- **The copy of the extension Chrome runs**, in a folder on the owner's Mac (see Publishing). Changing `extension/` here does not update it.

## Rules

1. **Never overwrite, regenerate or delete `data/library.json`, `data/key.json` or `media/`.** They are the owner's collection and sign-in. When publishing code, upload only the code files you changed. They change constantly, so pull before you start.
2. **Never put a token, password or email address in this repository.** It is public, and so is its history. Never ask the owner to paste a token or password in chat; they type it into the site or extension themselves.
3. **Keep `extension/shared/` free of anything page-specific.** The website imports those files too.
4. **Old data must keep working.** Add fields; don't rename or repurpose them.
5. Anything saved from a web page is untrusted. Put it in the page with `h()` / `textContent`, never `innerHTML`, and pass addresses through `safeUrl()`. A script injection here could steal the token.
6. Raise `version` in `extension/manifest.json` with every extension change.
7. Run `sh tests/run.sh` before publishing.

## Files

| File | What it does |
|---|---|
| `index.html` | Page shell and the content security policy. New kinds of remote content need a policy change here. |
| `app.js` | The whole site: state, saving queue, routes, grid, block panel, dialogs |
| `style.css` | Styles, light and dark |
| `extension/shared/store.js` | GitHub API, library format, `applyOps`, video link parsing |
| `extension/shared/media.js` | Stores images at full size and makes thumbnails |
| `extension/shared/clips.js` | Stores video files with a cover image |
| `extension/shared/originals.js` | Finds the full-size original or video behind a preview |
| `extension/shared/unlock.js` | Encrypts the token with the owner's password |
| `extension/worker.js` | Extension background: fetching, committing, upgrades |
| `extension/content.js` | Save button and box shown on web pages |
| `extension/popup.*`, `options.*` | Toolbar popup and sign-in page |
| `tests/` | End-to-end tests against a stand-in for GitHub. Add a check for each new feature. |
| `CHANGELOG.md` | What changed and when. Keep it current. |

## Data

`data/library.json`, one item per line so history stays small:

```
profile:  { name, about }
channels: { id: { title, note, parent, created } }          // parent: channel id or null
blocks:   { id: { type, title, note, tags[], channels[], created, source, src, thumb, w, h, bytes, ... } }
```

Block types:
- `image`: `src` is the full file, `thumb` the grid copy. `full: true` means the original was looked for.
- `clip`: `clip` is a file in `media/`, or an https address if it was over 25 MB. `from` is where it came from, `thumb` the cover.
- `video`: a YouTube or Vimeo page in `source`, embedded.
- `link`: `source`, usually with a screenshot. `text`: `text`.

## Saving

Changes are small operations (`add`, `edit`, `delete`, `profile`) replayed by `applyOps` on the newest library, then written with the GraphQL mutation `createCommitOnBranch` and `expectedHeadOid`. If someone else saved first, it reloads and retries. That is what lets the site and several browsers save at once, so never write the whole file from stale state. `applyOps` also returns media files that are no longer used, and the same commit deletes them. A new field that points at a media file must be added to both lists there.

The site applies changes on screen at once, groups them for about a second, then commits. It checks for changes made elsewhere when the window gets focus.

GitHub Pages takes a minute or more to publish, so files under 15 minutes old load from `raw.githubusercontent.com` first. Each source falls back to the other.

## Sign-in

A fine-grained GitHub token (Contents: Read and write, this repository only) is kept in `localStorage` on the site and `chrome.storage.local` in the extension. If the owner sets a password, `data/key.json` holds the token encrypted with it (PBKDF2, 1,000,000 rounds, AES-256-GCM), so other browsers need only the password. When the token expires, they need a new token, then to set the password again. Without signing in, the site is view-only and hides all editing, including Delete.

## Site-specific saving (`originals.js`)

- **Are.na**: previews are `images.are.na/<base64 JSON>`; its `key` gives the original on `d2w9rnfcy7mm78.cloudfront.net`. `api.are.na/v2/blocks/<id>` gives the title, original, and `attachment.url` for videos. Its search and channel endpoints didn't work from a page when tried.
- **Pinterest**: the player uses streaming, but the pin's page has JSON-LD (`VideoObject.contentUrl`) with an MP4, or an `.m3u8` whose id matches an MP4 elsewhere in the page. Only trust that block: other videos in the page belong to recommended pins.
- **Others**: larger `srcset` entries, known resizer addresses, then `og:image` if it is bigger and the same shape.
- Instagram, TikTok and YouTube files can't be fetched; they become a still with a link, or an embed.

`upgradeSaved` in `worker.js` runs when the extension updates and replaces older low-quality saves.

## Publishing

- **Site**: commit to `main`; Pages deploys from `/ (root)` in a minute or two. Uploading files through GitHub's web page also works, one folder at a time. Publish `extension/shared/` before `app.js` if both changed.
- **Extension**: loaded unpacked, not from the Chrome Web Store. On the owner's Mac, Chrome runs it from `Documents/Save to Library extension` (the old name). **Don't rename or move that folder**: Chrome would treat it as a new extension and lose the sign-in. Copy changed files into it, then ask the owner to click the reload arrow in `chrome://extensions` and refresh open tabs. Claude can't open that page.
- **Another computer**: download this repository and load its `extension` folder.

## Limits

- Pages allows a 1 GB site. Images keep their original file up to 5 MB; larger ones are re-saved at the same dimensions. Clips are copied up to 25 MB.
- Free GitHub plans can't make the site private. The owner knows this.
- Deleted items stay in git history.

## Decisions already made

- The look follows Are.na: Arial, hairlines, square tiles, no rounded cards or shadows. The icon is the owner's yellow block smiley.
- Full image quality matters more to the owner than saving space.
- The address stays at `/keepsake/`. `keepsake.github.io` belongs to someone else, and a move to a separate organisation was considered and dropped.
- The owner prefers short, plain instructions.
