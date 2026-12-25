# Reef Rally

A 3D island racing game with online lobbies. `server.js` serves the game and connects the players.

## Try it on your computer

1. Install Node.js from https://nodejs.org (version 18 or newer).
2. Open a terminal in this folder and run `npm install`, then `npm start`.
3. Open http://localhost:3000 in two browser windows to test a lobby.

## Put it online

Use any host that runs Node.js and supports WebSockets.

- Build command: `npm install`
- Start command: `npm start`
- The server reads its port from the `PORT` setting, which most hosts fill in.
- Run one copy only. Lobbies live in memory, so players on two copies would not see each other.

Anyone with the address can play. There are no accounts, and player names are not checked.
