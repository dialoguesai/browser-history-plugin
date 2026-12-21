<p align="center">
  <img src="icons/toolbar-128.png" alt="Dialogues Browser History app icon" width="96" height="96">
</p>

<h1 align="center">Dialogues Browser History</h1>

<p align="center">
  Record browser visits and see which AI tool and chat were behind an AI-controlled visit.
</p>

<p align="center">
  <strong><a href="https://github.com/dialoguesai/browser-history-plugin/releases/download/v3.3.0/browser-history-plugin-v3.3.0.zip">Download v3.3.0 ZIP</a></strong> ·
  <a href="#quick-start">Install the extension</a> ·
  <a href="docs/ai-tool-setup.md">Set up your AI tool</a> ·
  <a href="docs/browser-support.md">Browser support</a> ·
  <a href="LICENSE">Apache 2.0</a>
</p>

**Supports saving to**

- [TOPOS](https://topos.dialogues.ai/docs/install-topos)
- **[Local TOPOS node](#connect-to-a-local-topos-node)** for saving visits and browser events directly, with no Dialogues account required
- [Supabase](https://supabase.com/docs/guides/getting-started)

## Trace a visit back to an AI chat

Suppose you ask Codex to look up a release while you keep working in another tab. Before browsing, Codex tells the extension which tab it will control and supplies the current conversation ID. The extension sends that identity to your TOPOS node alongside each visit and supported interaction in the tab.

For example, if Codex opened this repository, its visit would include these details (the chat ID below is illustrative).

| Page visited | AI tool | Provider | Conversation source | Chat ID |
| --- | --- | --- | --- | --- |
| `github.com/dialoguesai/browser-history-plugin` | Codex | OpenAI | `codex_sessions` | `codex:example-chat` |

A pointer appears on the toolbar icon for the controlled tab and clears when the tool hands it back. With a compatible TOPOS node and timeline, you can filter for AI browsing and open the originating chat once its conversation source has synced. [Tested versions and capabilities](docs/browser-support.md)

The extension includes adapters for **Codex and Claude Code**. Both use a local handoff on the same computer as the browser. The chat ID comes from the tool during that handoff. Browser signals alone can sometimes identify the tool, but cannot supply the chat ID. [How the handoff works](docs/agent-bridge.md)

## Quick start

1. Download and extract the extension ZIP from the [GitHub release](https://github.com/dialoguesai/browser-history-plugin/releases/latest), or clone this repository.
2. In Chrome 120 or later, open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select the directory containing `manifest.json`. For Safari, see the [development build instructions](docs/safari.md).
3. Open the extension’s **Connection settings → Topos → Attach Dialogues** and approve access to your TOPOS node. For an account-free node, use [the local setup](#connect-to-a-local-topos-node).
4. To record AI chat IDs, choose **Set up your AI tool** in connection settings. Follow the one-time setup for Codex or Claude Code, then start a new chat and ask the tool to open a page with TOPOS attribution. The handoff page shows the tool name and parent conversation before browsing begins. [AI tool setup and verification](docs/ai-tool-setup.md)

### Connect to a local TOPOS node

The extension can send visits and browser events directly to a compatible TOPOS node running on this computer. Follow the [installation steps above](#quick-start) to get started.

1. Open **Connection settings → Topos → Local Topos (no account)**.
2. Copy the enrollment command shown there and run it in a terminal. It authorizes the extension’s origin to write browser visits and events. Confirm the request and copy the app key.
3. Enter the node address (the default is `http://127.0.0.1:8676`) and app key, then choose **Connect local Topos**.

The extension uses the local node while its key is configured. To revoke the key on the node, run `topos-node pushers disconnect browser-history-plugin`.

## Everyday browser history

- **Visits** record the URL, page title, timestamp, and tab or window context. The extension also captures tab switches, clicks, highlights, and supported video events.
- **Starred websites** are available in connection settings. Under **General**, you can enable the on-page Star button and add hostnames to **Skip domains** to exclude them and their subdomains from capture.
- **Data controls** let you detach the extension in connection settings or revoke its grant in TOPOS under **Sharing → Connected apps**. You can also configure your own Supabase project as an optional destination.

## Development

Load a clone of this repository as an unpacked extension. Run the test suite from the repository root with Node.js 22 or later. It uses the built-in test runner and has no package dependencies.

```sh
npm test
```

To add support for another AI tool, start with the [browser attribution contract](docs/browser-attribution.md). For a third-party TOPOS integration, this extension demonstrates Dialogues Grant Access and `app_ingest` using the registered app ID `browser-history-plugin`. [TOPOS developer documentation](https://topos.dialogues.ai/docs)

<details>
<summary>Troubleshooting and optional Supabase setup</summary>

- If visits stop syncing, check the **Topos** tab in connection settings. For a revoked or expired grant, use **Attach Dialogues** again. In Chrome, the extension’s service worker console shows navigation and ingestion logs.
- If a visit has an AI name but no chat ID, start a fresh chat after setup and verify the handoff in the tab the tool will use. [Handoff troubleshooting](docs/ai-tool-setup.md#limits-and-troubleshooting)
- For Supabase, use the [table definitions](tables/make_table_browserplugin.sql) and configure an insert policy in your own project. To retain AI attribution, also apply the [actor migration](tables/add_browser_actor.sql) and enable **Actor columns installed** under **Supabase**. If the project rejects writes, correct its credentials or insert policy and choose **Save settings** to retry.

</details>

## License

Copyright 2026 Dialogues and contributors. Licensed under the [Apache License, Version 2.0](LICENSE).
