# Hushline

Hushline is a small, private-feeling chat room for two people. It is intentionally dependency-free so it can be run without installing anything extra.

## Run it

On Windows, double-click `start.bat`. A black window will stay open while the chat server is running. Then open `http://localhost:4173` in your browser. Keep that black window open while using Hushline.

The launcher creates a private invite link in `invite-link.txt` and opens it automatically. Share that complete link only with the person you trust. The “Copy private invite” button copies it again from inside the room. “Regenerate invite” immediately invalidates the old link.

For a local UI demo without the server, open `index.html?demo=1`. Demo messages stay in that browser and can be synced between open tabs, but the private invite protection is disabled in demo mode.

## Important privacy note

The included server enables realtime messaging for devices that can reach the same server. The website now asks for two password layers: one shared room password, plus a separate personal password for He or Her. Passwords are stored as one-way scrypt hashes and signed sessions expire after 12 hours. The first shared password is created in memory the first time the room is opened; configure `ROOM_PASSWORD_HASH` in the host environment if you need it to survive a server restart. The server also writes a local `chat-backup.json` and the signed-in room includes a “Download chat backup” button that exports every message as JSON. The chat includes message search, unread counts, Active/Online/Offline presence, reconnect status, brute-force protection, and browser security headers. The invite link is still bearer access, so anyone who obtains the complete link can attempt the password screen. Messages remain in memory on hosts with ephemeral storage and are not end-to-end encrypted, so use this for personal low-risk chat rather than passwords, financial details, or other highly sensitive information.

