# Keepsake

A home for images, videos, links and notes. Runs on GitHub Pages; everything is stored in this repository.

## Set up

1. **Create the repository.** On GitHub, make a new public repository called `keepsake`. Tick "Add a README file".
2. **Upload.** In the repository choose Add file, Upload files. Unzip the download and drag in everything *inside* the folder, including `data` and `extension`. Commit.
3. **Turn on the site.** Settings, Pages, Deploy from a branch, `main`, `/ (root)`, Save. After a minute or two it's at `https://YOUR-USERNAME.github.io/keepsake/`.
4. **Create a token.** Open https://github.com/settings/personal-access-tokens/new. Choose "Only select repositories" and pick `keepsake`. Under permissions add **Contents: Read and write**. Copy the token.
5. **Sign in on the site.** Open your site, click Sign in, and paste the token. Then open Settings and set a password for all browsers, so you don't need the token again.
6. **Add the Save button to Chrome** (also Edge, Brave, Arc). Open `chrome://extensions`, turn on Developer mode, click Load unpacked, and pick the `extension` folder on your computer. Sign in with your password. Keep that folder where it is, and reload tabs that were already open.

## Save

- Point at an image or video and click **Save**. Add a channel, name, tags or note in the box that appears, or ignore it.
- Right-click an image, selected text or a page.
- Press Alt+Shift+S, or use the toolbar button, to save a page with a screenshot.
- On the site: drop, paste or choose images; paste links; write notes.

Videos from Pinterest and Are.na, video files you upload, and plain video files on other sites are saved as clips. Files up to 25 MB are copied; bigger ones from a site play from that site. YouTube and Vimeo play inside the library. Streaming sites such as Instagram and TikTok are kept as a still image with a link back.

If a new version of the extension comes out, replace the files in that folder, click the reload arrow in `chrome://extensions`, and refresh your open tabs.

## Organise

Channels are folders. A block can be in several, and channels can sit inside channels. Drag a block onto a channel, or use Select (Shift-click for a range) to file, tag or delete many at once. `/` searches; arrow keys move between open blocks.

## Delete

Open a block and click **Delete block**, or use Select to delete many at once. You only see these when you're signed in.

## Backup and changes

This repository holds everything: the site, the extension and all that you've saved. To keep a copy elsewhere, click Code, then Download ZIP.

To have Claude change something, start a chat, give it this repository's address, and ask it to read `CLAUDE.md` first. That file explains how everything works and what not to touch.

## Good to know

- **It's public.** Anyone with the address can look. Search engines are asked not to list it. Only someone with the token can change it.
- **Quality.** Images keep their original dimensions and file. Files over 5 MB are re-saved at the same dimensions in high quality. Camera and location data is removed from JPEG photos.
- **Space.** GitHub Pages allows 1 GB. Full-size images use it faster; Settings shows how much is used.
- **Publishing delay.** You see saves straight away. Visitors see them once GitHub republishes, usually within a few minutes.
- **One password.** In Settings, set a password for all browsers. Then any browser, and the extension, can sign in with it instead of the token. It works by storing the token in this repository, encrypted. The file is public, so use a long password that you don't use elsewhere. To change a password someone may know, also delete the token and make a new one.
- **The token** is kept in your browser. If it expires or leaks, delete it on GitHub and make a new one. Other GitHub Pages sites under your username share the same browser storage, so only host code you trust there.
- **Undo.** Every change is a commit, so anything deleted can be recovered from the repository history.
