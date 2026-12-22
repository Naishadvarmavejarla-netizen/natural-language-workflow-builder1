# Signalbox

A natural-language workflow builder. Type a task, get an editable plan, run it with predefined safe actions, and read the run log.

Built for the "Natural-Language Workflow Builder" prize category (Hacktoberfest Hack Day Amaravati x AIBPT club, VIT-AP).

## Features
- Plain English to structured plan (offline rules, or Gemini with your own key)
- Editable steps: add, remove, reorder, change settings, or edit JSON
- Input and output validation
- Conditional steps
- Failure handling per step: stop, skip, retry, fallback, plus resume from the failed step
- Run log with export

## Run it
Open `index.html` in a browser. No install or build.

## Publish on GitHub Pages
1. Create a new public repository.
2. Choose **Add file > Upload files**, drag in everything inside this folder (keep `css`, `js`, `tests` as folders), and commit.
3. Go to **Settings > Pages**, set the source to **Deploy from a branch**, pick `main` and `/ (root)`, and save.

## Safety
- Only actions listed in `js/actions.js` can run. No `eval`, shell or user-supplied URLs.
- Network access is limited by a Content Security Policy to Open-Meteo (weather) and the Gemini API.
- Plans are validated before anything runs, including plans from the AI.
- A Gemini key is kept in the page only and never saved. Do not commit a key to the repository.

## Limits
- The offline reader understands common phrasings about the sample data, weather, files and notifications. It reports parts it could not read.
- Sample data is made up. Notifications appear on the page only.
- The pasted-CSV reader does not handle quoted commas.

## Project layout
    index.html        page
    css/style.css     styling
    js/actions.js     allowed actions
    js/engine.js      validation, conditions, recovery, logs
    js/planner.js     language to plan
    js/app.js         interface
    tests/            node --test tests/*.test.js

## License
MIT
