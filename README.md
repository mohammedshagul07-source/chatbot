# Hushline

Hushline is a small, private-feeling chat room for two people. It is intentionally dependency-free so it can be run without installing anything extra.

## Run it

On Windows, double-click `start.bat`. A black window will stay open while the chat server is running. Then open `http://localhost:4173` in your browser. Keep that black window open while using Hushline.

The launcher creates a private invite link in `invite-link.txt` and opens it automatically. Share that complete link only with the person you trust. The “Copy private invite” button copies it again from inside the room. “Regenerate invite” immediately invalidates the old link.

For a local UI demo without the server, open `index.html?demo=1`. Demo messages stay in that browser and can be synced between open tabs, but the private invite protection is disabled in demo mode.

## Important privacy note

The included server enables realtime messaging for devices that can reach the same server. It keeps messages in memory, so restarting the server clears the server copy. The invite link is bearer access: anyone who obtains the complete link can enter. It is not end-to-end encryption. For true private use over the internet, the next step is hosting it behind HTTPS with authentication and a durable encrypted database.

