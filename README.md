# Mafia: one lobby link, random private characters

Everyone joins the same link on their own phone. When the host starts the night, each player is randomly
given a character and sent to their own private page. After each night the host taps
**Sync all & show results** and everything is resolved at once.

## How a round works
1. Host creates the game and shares ONE join link. Each player opens it on their own phone and enters a name.
2. Host sets the characters so the count equals the number of players, then taps **Start Night 1**.
3. Characters are assigned randomly and each phone switches by itself to that player's private page.
4. Night: each role picks a target (Mafia and Maniac kill, Doctor saves, Detective checks "is Mafia?",
   Policeman checks "is Maniac?", Mistress blocks someone's action).
5. Host taps **Sync all & show results**: deaths are announced to everyone, investigation results appear only
   on the Detective/Policeman pages, and the host sees a full breakdown.
6. Day: everyone alive votes. Host taps **Tally votes** (most votes out, ties = nobody) and the next night starts.
7. The game ends when Town, Mafia or the Maniac wins; all roles are revealed. **Play again** returns to the lobby.

## Run it
Static site, no build step. Serve the folder (GitHub Pages works) and open `index.html`.

Without a Firebase config the site runs in **local test mode** (tabs of one browser only).
For real play, each player on their own phone, Firebase is required:
1. Create a Firebase project, add a **Web app**, and create a **Realtime Database** (test mode).
2. Paste the web config into `firebase-config.js`.
3. Commit and push.

> Test-mode database rules are open to anyone. Fine for a party game, not for anything sensitive.
> Player page links use a random id, not the role name.
