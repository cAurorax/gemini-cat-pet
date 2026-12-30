---
name: gemini-cat-pet
description: Control the user's custom Gemini Catgirl 2.5D WebGL2 pet companion (open side pane stage, launch or stop the transparent window-edge overlay, or trigger expressions and speech bubbles).
---

# Gemini Cat Pet

Use the `gemini-cat-pet` MCP tools whenever the user asks to show, open, close, move, or interact with their custom Gemini catgirl pet:

- `open_pet_stage`: Opens the interactive WebGL2 stage inside Antigravity's side pane (`aux_pane`) or sidebar (`global`).
- `pet_launch_overlay`: Launches the transparent borderless Windows overlay that snaps to Antigravity's bottom chat composer (`composer`), right window edge (`right-edge`), left window edge (`left-edge`), or free placement (`free`).
- `pet_stop_overlay`: Cleanly closes the floating overlay window.
- `pet_react`: Triggers a mood (`idle`, `thinking`, `working`, `happy`, `shy`, `error`, `greeting`), optional `pose` (`perch` / `peek`), and short speech `bubble`.

Hooks (`hooks.json`) automatically drive the pet during conversations (`SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `Stop`), so you only need to call `pet_react` for explicit playful interactions requested by the user.
