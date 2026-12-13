# Translating WLED Control Panel

Thank you for helping! The panel is written in English. Each language is one file in
[`public/lang/`](../public/lang/), for example `fr.json` for French. No coding is needed:
you only fill in text.

## How a language file looks

```json
{
 "_meta": { "code": "fr", "name": "Français" },
 "strings": {
  "All on": "Tout allumer",
  "Brightness": "Luminosité",
  "{0} of {1} LEDs seen ({2}%){3}": "",
  ...
 }
}
```

- The left side is the English text. **Don't change it.**
- The right side is your translation. **Empty means "not translated yet"**: the panel shows the
  English text there, so a half-finished file is fine and you can send it in parts.
- `{0}`, `{1}`, ... are values filled in while the panel runs (a name, a number). Keep every one
  of them; you may move them around (`"{1} sur {0}"` is fine). The one exception: a value that
  only adds the English plural "s" (`"{0} controller{1}"`) can be left out if your language
  doesn't build plurals that way (`"Controller: {0}"`).
- Some lines are proper names (WLED effects such as "Rainbow", sports teams, "Home Assistant",
  "xLights"). Leave those empty if they should stay as they are.
- A few English lines are pieces of a sentence with a bold word in the middle, for example
  "No WLED devices found yet. Press" + **Scan** + "if your controllers are on another subnet.".
  Translate each piece so the whole reads naturally.
- `name` in `_meta` is shown in the language menu, written in its own language ("Français").

## Sending a translation

- **On GitHub:** edit `public/lang/<code>.json` in your fork and open a pull request, or
- **Without GitHub skills:** download the file, fill it in with any text editor, and attach it to
  a new issue. Please keep the file as UTF-8.

## In the panel, without GitHub

**Settings > Look and feel > Your own translation** (pick the language first):

- **Download** gives the complete file for that language: every line the panel has now, with the
  current translation or empty. Fill it in with any text editor.
- **Import** loads your file. It is kept with the panel's settings, not with the app, so **updates
  never overwrite it**. After an update, lines the update added show in English: download again
  to get a complete file with those new lines empty, and your earlier work still filled in.
- **Use the built-in translation** removes your file.
- With the panel in English, **Download** gives an empty file to start a new language: set `code`
  and `name` in `_meta`, and it joins the language menu once imported.

Only lines that differ from the built-in translation are saved, so fixes that arrive with an
update still reach the lines you didn't change. Please send your file in an issue or a pull
request too, so everyone gets it.

## Starting a new language

Copy `public/lang/fr.json` to `public/lang/<code>.json` (`de`, `es`, `nl`, `pt-BR`, ...), set
`_meta` and empty every value, or ask in an issue and we'll make the file for you. The
language appears in the menu after the next run of the tool below.

## Trying it

Open **Theme** (top left) > **Language**. *Automatic* follows the language of your phone or
computer; the choice is saved in that browser only.

## For developers

Interface text lives in the code as plain English. After changing or adding text, run

```
node tools/i18n-extract.js
```

It collects every string from `public/` (and messages from `lib/`), rewrites `en.json` (the master
list), adds new strings to every language file with an empty value, moves removed ones to
`_unused`, and updates `languages.json`. `npm test` fails when the files are out of date.

`public/i18n.js` translates the page as it is drawn, so new code needs nothing special. For text
built in code that you want translated on purpose (a canvas label, for instance) use
`I18N.t('English text')` or `I18N.t('{0} of {1}', a, b)`. Add `data-no-i18n` to an element whose
text must never be translated (user-entered names, codes).
