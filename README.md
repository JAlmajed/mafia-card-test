# Mafia: one link per character

The host creates a game and picks the characters. Every character gets a private link
(`#/play/CODE/detective`, `#/play/CODE/mafia-1`, ...). At the end of each night the host taps
**Sync all & show results** and everything is resolved at once.

## How a round works
1. Host creates the game, shares each link, taps **Start Night 1**.
2. Night: each role opens its own link and picks a target (Mafia and Maniac kill, Doctor saves,
   Detective checks "is Mafia?", Policeman checks "is Maniac?", Mistress blocks someone's action).
3. Host taps **Sync all & show results**: deaths are announced to everyone, investigation results
   appear only on the Detective/Policeman pages, and the host sees a full breakdown.
4. Day: everyone alive votes. Host taps **Tally votes** (plurality, ties = nobody out) and the next night starts.
5. The game ends when Town, Mafia or the Maniac wins; all roles are then revealed.

## Run it
Static site, no build step. Serve the folder (GitHub Pages works) and open `index.html`.

Without a Firebase config the site runs in **local test mode** (all tabs of one browser share data).
For real play across phones:
1. Create a Firebase project, add a **Web app**, and create a **Realtime Database** (test mode).
2. Paste the web config into `firebase-config.js`.
3. Commit and push.

> Test-mode database rules are open to anyone. Fine for a party game, not for anything sensitive.
> Player links reveal the role name in the URL, so share each link privately.
