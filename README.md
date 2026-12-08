# VortexLink — Co-op Mod Sync Extension for Vortex Mod Manager

**Version:** `1.3.2`  
**License:** MIT

VortexLink is a Vortex Mod Manager extension that helps friends synchronize their mod lists, compare installed versions, transfer mod archives directly peer-to-peer over WebRTC, and diagnose mod conflicts (50/50 crash finder, launch testing, and local snapshots) from inside Vortex.

---

## Repository Structure

```text
.
├── extension/
│   ├── info.json         # Vortex extension manifest (name, author, version)
│   ├── index.js          # Vortex extension entry point (Node.js / CommonJS, unminified)
│   └── README.txt        # End-user installation guide bundled inside the release ZIP
├── src/                  # Unminified TypeScript + React UI source compiled into `ui/`
│   ├── App.tsx           # Main application shell & P2P room coordinator
│   ├── components/       # UI views (Mod Sync, 50/50 Crash Finder, Launch Test, Chat, Settings)
│   ├── services/         # WebRTC P2P data channel client & signaling client
│   └── utils/            # Vortex extension bridge client & mod comparison helpers
├── server.ts             # Lightweight WebSocket signaling & room presence server
├── public/icon.png       # Application icon
├── package.json          # Dependencies and build scripts
├── vite.config.ts        # Vite bundler configuration
└── tsconfig.json         # TypeScript compiler configuration
```

When packaged for Nexus Mods, `extension/info.json`, `extension/index.js`, `extension/README.txt`, and the Vite build output (`dist/` renamed to `ui/`) are bundled into a single `.zip` archive.

---

## Architecture & Security Transparency

This section documents every local API, network request, and OS command used by the extension so reviewers can audit all functionality directly in `extension/index.js` and `src/`.

### 1. Localhost-Only UI Bridge (`extension/index.js`)
- VortexLink registers a native Vortex `MainPage` (`vortexlink-hub`) containing an embedded view of the bundled local `ui/index.html` served from a loopback HTTP server bound strictly to `127.0.0.1` on an ephemeral port (`port: 0`).
- Every RPC request from the embedded UI to the extension backend requires a per-session random 192-bit header token (`X-VLExt-Token`) verified with `crypto.timingSafeEqual`.
- No remote scripts or external HTML pages are loaded into the Vortex renderer.

### 2. Local File & Vortex State Scope
- **Vortex Redux state (read/dispatch):** Reads the active game, installed mods, download entries, and Vortex staging/download paths using the standard Vortex `api.getState()` and `api.events` APIs.
- **Persistent local preferences & snapshots:** Stored locally in `%APPDATA%\VortexLink` (Windows) or `~/.config/VortexLink` (`vortexlink-state.json`, snapshots, and backup manifests).
- **Mod file operations:** Reads/writes exclusively within user-selected or Vortex-managed Staging, Downloads, and Game mod directories (e.g., scanning archives, saving received P2P mod `.zip`/`.7z`/`.rar` files into Vortex Downloads, quarantining files during a 50/50 crash bisection session, and restoring backups).
- **No access to credentials or browser data:** The extension never reads Nexus Mods API keys, browser cookies, passwords, or unrelated system folders.

### 3. Peer-to-Peer Mod Transfers vs. Signaling (`src/services/p2pClient.ts`, `server.ts`)
- **Mod file chunks (`mod-transfer:chunk`) are transmitted strictly PC-to-PC over WebRTC DataChannels (`RTCPeerConnection`)** with DTLS encryption.
- The signaling server (`server.ts`) handles only room join/leave, SDP/ICE WebRTC negotiation, room presence, mod-list metadata comparison, and text chat.
- Both the client (`src/services/p2pClient.ts`) and server (`server.ts`) explicitly reject `mod-transfer:chunk` messages and payloads larger than 256 KB on the WebSocket relay path.

### 4. Local OS Commands Used (`extension/index.js`)
Every child process invocation is strictly scoped to a user-triggered action inside the VortexLink UI:
- **`spawn(exePath, ...)`** (`launchGameForTest`): Launches the user's configured game executable when the user clicks **Launch Test**, monitors exit code/runtime, and scans the game's crash log folder.
- **`taskkill /PID <pid> /T /F`** (`stopLaunchedGame`): Terminates only the PID previously spawned by `launchGameForTest` when the user clicks **Stop**.
- **`powershell.exe` (`Microsoft.VisualBasic.FileIO.FileSystem`)** (`movePathToRecycleBin`): Safely moves deleted/quarantined mod files to the Windows Recycle Bin instead of permanently unlinking them.
- **`powershell.exe` (`Compress-Archive`)** (`zipStagingFolderForP2P`): Compresses a single Vortex Staging mod folder into a temporary `.zip` in `%TEMP%` only when the user explicitly shares a mod whose original archive is no longer present in Vortex Downloads.

### 5. Optional Update Check (`checkExtensionUpdate` / `downloadAndInstallExtensionUpdate`)
- `extension/index.js` includes a manual update check against the signaling server's `/api/extension/version` endpoint (with SHA-256 verification before extracting an update).
- It only runs when the user interacts with the update prompt, and never executes arbitrary scripts. If Nexus Mods moderation policy requires updates to be distributed exclusively via Nexus Mods, this update helper can be removed cleanly without affecting any core functionality.

---

## Reproducible Build Instructions

To verify that the compiled `ui/` folder inside a release `.zip` matches this source code:

1. **Install dependencies** (Node.js 20+):
   ```bash
   npm install
   ```

2. **Build the UI bundle** (outputs to `dist/`):
   ```bash
   VITE_DESKTOP_BUILD=true npx vite build --base=./
   ```

3. **Assemble the Vortex extension package**:
   Create a `.zip` archive containing:
   - `info.json` (from `extension/info.json`)
   - `index.js` (from `extension/index.js`)
   - `README.txt` (from `extension/README.txt`)
   - `ui/` (all files from `dist/`)

4. **Install in Vortex**:
   Open Vortex → **Extensions** → drag and drop the `.zip` into **"Drop File(s)"** → restart Vortex.

---

## Running the Signaling Server Locally (Optional)

```bash
cp .env.example .env
npm run dev
```

The signaling server listens on port `3000` by default (configurable via `PORT`).
