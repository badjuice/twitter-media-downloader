# Changelog

Every change to Twitter Media Downloader, newest first. Entries are grouped as **Added**, **Changed**, **Removed** and **Fixed**.
This file is also shown in the "What's new" section of the extension's settings page.

## [0.1.2] - 2026-12-25

### Fixed
- **Empty space on the left of the toolbar popup's lists.** Every row in *In progress*, *Failed* and *Done* started about 40 pixels in from the left edge. A broken line in the popup's style sheet made the browser ignore the list's own layout and fall back to its default indent; the line is gone, so rows now line up with the search box and tabs.

## [0.1.1] - 2026-12-07

### Fixed
- **Saved marks no longer show on top of an opened photo.** On an account's *Media* tab, after saving a photo, opening any photo showed the saved photo's green frame and ✓ over the photo viewer. Marks (and the always-visible buttons) are now hidden for everything behind an opened photo, video or pop-up, and come back when it's closed.

## [0.1.0] - 2026-12-04

First version.

### Added
- **Hover button on photos, videos and GIFs** in any post on Twitter / X (x.com and twitter.com): timelines, profiles, searches, lists, single posts and their replies. It shows the type and size before you download (*Video · 7.6 MB*). In a post with several photos it shows which one you're on (*2/4*) and *All 4* with their total size; the **…** opens a grid of every photo in the post.
- **Best quality:** photos are saved at their original size (not the smaller copy shown in the timeline); videos and GIFs as the highest-quality MP4 Twitter has. GIFs on Twitter are really short videos, so they're saved as MP4.
- **Quoted posts:** hover the media inside a quoted post to save it, named after the post it comes from.
- **Profile *Media* tab:** every thumbnail in the grid gets the button too.
- **Download a whole page** with the floating *Download page* button (bottom centre): every post with media loaded on the page, with the total size (growing, with **≥**, while it's still adding up). The **…** next to it opens a grid of every post with its number, type, size and state. New posts are added as you scroll.
- **Right-click menu** on media: *Download video / GIF / image*, or *Download all N items from this post*.
- **No duplicates:** every saved photo and video is remembered, so the same file is only saved once, even when it's shared in several posts. Saved posts get a green frame and ✓; clicking *Saved* opens the file.
- **Works with what you can see:** post details come from the answers Twitter's own page already loads (nothing extra is requested, and logged-in-only posts work when you're logged in). A post the page didn't load the details of is looked up through Twitter's public embed service.
- **Download manager** in the toolbar popup: in progress, failed and done downloads, with retry, cancel, show-in-folder and forget. Failed downloads show on the toolbar icon as a red number until you retry or clear them.
- **Folders and names:** *By user* (default, `Twitter/someone/2026-12-04_Sunset at the beach_1864212345678901234.jpg`), *By media type*, *All in one folder*, or your own pattern with `{user}`, `{name}`, `{text}`, `{date}`, `{time}`, `{id}`, `{index}`, `{mediaid}` and `{type}`.
- **History** with search, filters and *Total downloaded*; settings for duplicates, button corner, always-visible buttons, marks, downloads at once and the browser's download bubble; **What's new** with foldable versions.
- **Playback bar on GIFs:** see how far a GIF is through its loop, and click or drag the bar to jump.
- Sky-blue icon and accent colour.
