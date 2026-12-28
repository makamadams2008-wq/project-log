# Project Log

Project notes and tickets in one small web app. It talks straight to GitHub, so there is no server to run.

This repo holds only the app. Notes, tickets and tokens never go in here.

## Setup

### 1. Put the app online (about 5 minutes)

1. Create a **public** GitHub repo called `project-log`. (GitHub Pages is free for public repos only.)
2. Choose **uploading an existing file** and drag in everything from this folder. Commit.
3. Go to **Settings > Pages**. Under Branch, pick `main` and `/docs`, then **Save**.
4. After a minute or two the app is at `https://YOUR-NAME.github.io/project-log/`.

### 2. Laptop (Ubuntu)

In a terminal, from this folder:

    bash laptop/setup.sh "/path/to/your/project"

This adds the dock icon, the Ctrl+Alt+N shortcut and the commit prompt for that project. Run it again with another path for each new project. A test notification shows that the prompt works.

The prompt is a small background helper that watches Git's history file, so it works with any app you commit from and never delays a commit.

Then open Project Log from the dock and connect to GitHub. The app gives you a link with the right permissions filled in.

- Different address: put `PROJECT_LOG_URL=https://...` in front of the command.
- Different shortcut: put `PROJECT_LOG_KEY='<Super><Alt>n'` in front.
- Undo it all: `bash laptop/setup.sh --remove`

### 3. Phone and tablet

1. Open the app's address and add it to the home screen.
2. Open it **from the home screen**, then connect. Make a separate token here so you can cancel one device without the others.

Your projects appear by themselves.

### 4. Room screen (Raspberry Pi)

1. Copy `pi/setup.sh` to the Pi and run `bash setup.sh`. For a different address, add it at the end.
2. On GitHub, [create a token](https://github.com/settings/personal-access-tokens/new?name=Room+screen&expires_in=366&issues=read) with All repositories and **Issues: Read-only**.
3. Restart the Pi and paste the token once with a keyboard.

It checks for changes every 30 seconds and shows open tickets from every project.

## The tickets page

**Tickets** shows Problems, Now and Next side by side. Drag a ticket to move or reorder it. On a touch screen, hold it for a moment first. To open straight to this page, bookmark the address with `#tickets` on the end.

The order within a column is kept on each device. Everything else is shared.

## Bill of materials

**Parts** keeps a list of everything the project is made of. Type a line such as `20x 10mm bearings $15.55 Temu 4 per layer`, or paste a shop link, and the details are picked out for you. CAD files in the repo that aren't in the list yet are offered under **Found in your files**, and a commit with new ones offers to log them from its note.

- **Summary:** cost per layer, how many you can build now, what runs out first, and what to buy for the number you plan. A layer can be called anything, set under **One is called a**.
- **Built so far:** raise this as you finish layers, and the parts they used come off **Left**.
- **Sorting and filters:** click a column heading to sort. Filter by use, status, system or shop.
- **Shared supplies** such as solder: leave **Per layer** blank and they stay out of the cost per layer.
- **Downloads:** a PDF or a spreadsheet (CSV) of whatever is showing.

A part marked **Needed** isn't counted as stock. To open straight to this page, use the address with `#parts` on the end.

## Removing tags

Click **Remove tags** under the options on a note or ticket, then the tag. It also comes off any tickets that use it. Saved notes keep it.

## Deleting

Every ticket and saved note has a **Delete** button once you open it. Finished tickets are listed at the bottom of the **Tickets** page. Deleting a ticket is permanent. A deleted note can be put back with **Undo** for a few seconds, and an old copy stays in the branch's history.

If GitHub won't let the token delete a ticket, the app hides it instead and links to the page where you can delete it.

## Spelling and grammar

**Check writing** lists likely mistakes under your note. Nothing changes until you pick a fix, and it never suggests rewording. It runs on your device with [Harper](https://writewithharper.com), so your notes aren't sent anywhere. The first use downloads about 8 MB.

The first time you accept a fix, your original wording is kept too. **Put my original back** undoes every fix, and saved notes have **Your original wording** at the bottom.

## Problem timelines

Add a ticket as a **Problem**. When you link a note to it, mark the note **Didn't work**, **Helped** or **Fixed it**. Then open **Past notes > Problem timelines** to see when it was found, each attempt and how it ended. A solved problem can be opened again, and nothing is lost.

## Documentation as a PDF

Under **Past notes**, choose **Make a PDF**. It includes a contents page, every note with its pictures, and a table of all tickets. Filter the notes first to make a PDF of just those.

## Where things are kept

| What | Where |
| --- | --- |
| Tickets | GitHub Issues in the project's repo, labelled `problem`, `now` or `next` |
| Subtasks | A tick list in the ticket's details |
| Notes | `notes/` on the project's `project-log` branch |
| Screenshots | `screenshots/` on the same branch |
| Category options | `options.json` on the same branch |
| Parts list, and how many are planned and built | `parts.json` and `build.json` on the same branch |
| Words you added to the checker | `words.json` on the same branch |
| Your wording before fixes | `originals/` on the same branch |
| Unfinished notes and the token | Only on the device you are using |

Notes have their own branch so that saving one never touches `main` or blocks your next push. Don't merge or delete that branch.

## When something goes wrong

- **The token expired** (after a year): the app says so. Connect again with a new one. Unfinished notes are kept.
- **No connection:** the app still opens and keeps your note on the device. Press Save again once you're online.
- **No prompt after a commit:** check that Do Not Disturb is off, then run the laptop setup again. `journalctl --user -u project-log` shows what the helper has been doing.
- **After changing the app's files:** a device shows the new version the second time you open it.

The writing checker is Harper, under the Apache 2.0 licence (see `docs/spell`). The typeface is Nunito, under the SIL Open Font License (see `docs/assets`).
