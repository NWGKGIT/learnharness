# Keyboard shortcuts

**Mod** means **Ctrl** on Linux. The app also accepts the Command key.
Press **?** outside a text field for the in-app cheat sheet. Open
**Settings → Keyboard** to rebind actions or restore the defaults.

## Default key map

| Action | Binding |
|---|---|
| Toggle dictation | Mod+D |
| Open settings | Mod+, |
| Model selector | Mod+K |
| Cycle thinking level | Alt+Shift+K |
| Cycle composer fields | Alt+Shift+J |
| Toggle sessions sidebar | Mod+B |
| Toggle right panel | Mod+Shift+B |
| Close right panel tab | Mod+W (while focused in a right-panel tab) |
| Search sessions | Mod+Shift+F |
| Open Sources or Notes | Alt+1 or Alt+2 |
| Start Learn, Grill, or Practice | Alt+3, Alt+4, or Alt+5 |
| Graph view | Mod+G |
| New session | Mod+N |
| Rename current session | F2 |
| Toggle side questions | Mod+J |
| Toggle the lesson outline | Mod+Shift+O |
| Toggle the full plan diagram | Mod+Shift+P |
| Toggle the code workspace | Mod+E |
| Maximize or restore the code workspace | Mod+Shift+M |
| Toggle all your thinking in the session | Mod+T |
| Toggle all Why explanations in the session | Mod+Y |
| Toggle all agent thinking in the session | Unbound |
| Find in session / search graph or chains view | Mod+F |
| Shortcut cheat sheet | ? |

Shortcuts for a specific view work while that view is open. Bare shortcuts
such as **?** and **F2** stay inactive while typing.

## Workspace shortcuts

| Where | Keys | Action |
| --- | --- | --- |
| Code editor | Ctrl+Space, Alt+Shift+F | Request completions, format code |
| Code editor | Mod+Enter, Mod+Shift+Enter | Run, submit |
| Code workspace | Alt+B, Alt+R | Toggle the task brief or results |
| Code workspace | Alt+S | Switch between Task and Scratch |
| Sources and Notes | / | Focus search |
| Sources and Notes | J, K | Next or previous goal or note |
| Sources | N | Create a learning goal |
| Sources | 1, 2, 3 | Roadmap, Materials, Add (unlocked goals only) |
| Materials or citation reader | M | Switch between formatted and raw text |
| Materials or citation reader | `[`, `]` | Previous or next source, or citation in the open drawer |
| Notes | N, O | Write a new note or organize a snippet |
| Notes | E, Mod+S | Edit the selected note, save the draft |
| Notes | P, H | Toggle the pin, open or close Activity |
| Notes | G | Switch between the library and its graph |
| Both graphs | /, 0 | Focus search, fit the graph to the view |
| Notes graph | 1–4 | Force, Radial, Hierarchy, Clusters |
| Learning graph | 1–5 | Select a layout in menu order |

See the [workspace guide](personal-learning-harness.md) for examples of each view.

## Lessons and rebinding

In an active lesson, choose **Side questions** or press **Mod+J** to open the split panel. Select tutor text or code and choose **Ask on the side** to quote it. The helper can read the lesson. Saved side exchanges stay out of tutor requests, summaries and session search. Earlier replies and summaries may still reflect exchanges shared by older versions. Reopening remembers
your last Pin or Unpin choice in browser storage. The desktop app may forget this
choice after a restart. When floating, the editor opens above the composer or the
question or practice dock that replaces it, overlapping the dock if space is tight.

In an active chat, **Mod+Y** also toggles Why from the composer. **Mod+Shift+Z**
redoes a composer edit. Rebinding Why frees **Mod+Y** for composer redo.

**Settings → Keyboard** displays the registry and offers Rebind, per-action
Reset, and Reset all controls. Overrides are stored on this device in
localStorage (`lh:keymap`), not in the learning-data settings file. Contextual
question keys are shown as **Fixed — part of this screen**, not rebindable.
Tab and Shift+Tab are reserved for focus navigation. Escape follows the active surface.

## Right panel shortcuts

**Mod+Shift+B** uses the right panel's Hide/Show controls. It keeps open tabs
and their drafts and does nothing if there are no tabs.

**Mod+W** closes the active right-panel tab, just like its X, when keyboard
focus is in the tab strip or the active tab's content (including an editor or
side-question composer). A new press elsewhere leaves the existing window
shortcut alone.
Chrome reserves **Mod+W** for closing the browser tab; use the right-panel tab's
X or rebind the action to an available chord in **Settings → Keyboard**.

## Keyboard layouts

Shortcut matching and Settings rebinding use the same normalization. With
**Ctrl, ⌘, or Alt/Option** held, a single non-ASCII character falls back to its
physical **A–Z or comma** key position when the event supplies that code. For
example, Russian Ctrl+`л` at `KeyK` matches **Mod+K**, and ⌘+`б` at `Comma`
matches **Mod+,**. This also covers non-ASCII characters produced by Alt/Option,
such as Option+K reporting `˚` at `KeyK` and normalizing to `alt+k`.

ASCII characters still follow the reported character, not the physical position:
an AZERTY event reporting `q` at `KeyA` stays `mod+q`. Bare typing is unchanged.
Other physical codes and named keys (including dead keys) keep their existing
handling; this is not a guarantee for every OS/IME or layout-specific key.

## Focus and Esc

- **Tab** and **Shift+Tab** move forward and backward through controls. An open
  modal keeps focus inside it. A focused editor can handle Tab for editing.
- **Alt+Shift+J** cycles the current composer fields, including the active dock
  fields. **Alt+Shift+K** cycles the thinking level, including while typing.
- **Esc** acts on the active field or topmost surfaced layer first: for example,
  leave a field, dismiss a menu/dialog, or close Find. Handlers claim the event
  so one Esc does not also act on lower layers. With no layer claiming it, the
  fallback closes the cheat sheet or cancels dictation (discarding its pending
  transcript) before reaching the chat's confirmation to dismiss a pending
  question/problem or abort a running turn. Confirmed turn abort signals the
  server, including for background turns; it also detaches any local stream.

To keep dictated text, stop dictation with **Mod+D** / Stop rather than the
fallback Esc cancellation.

Tab and Shift+Tab do not move focus in the right panel. A focused host input can
still use its own Shift+Tab thinking shortcut. Inactive tabs cannot receive focus.
An embedded document (such as an iframe) owns its own key events.
Ctrl+Tab/Ctrl+Shift+Tab switch companion entries while focus is inside the panel
and the chords reach the app renderer; ordinary Chrome/Chromium browser chrome
reserves them for browser-tab navigation. Click a companion tab, or use Left/Right/
Home/End while a companion tab is focused, as the browser fallback.
Model/dictation shortcuts never fall through to the main page's input; an eligible
unhandled Esc closes the active entry rather than aborting a turn. Sidebar/app
navigation and eligible registered app/page-scoped plugin action shortcuts remain
available under their existing scope rules. Native Side Questions retain their own
close and dictation behavior. The separator uses Left/Right to resize.

With eligible tutor text selected and the selection toolbar visible, plain Tab from
the transcript (or neutral document focus) enters its first enabled action. Left/Right,
Up/Down and Home/End move between enabled native and plugin buttons; Enter/Space
activate the focused action. Escape dismisses the toolbar without falling through to
turn abort or dictation cancellation. A foreground dialog/view/menu still takes
precedence; focused fields and the right panel retain their own bindings.

## Enter and submission

- In the **chat composer**, **question answer/thinking fields**, and **practice
  thinking field**, **Enter submits**; **Shift+Enter** inserts a newline;
  **Mod+Enter** also submits. Select questions still need a valid selection,
  Other answer or I don't know, as applicable. In-session chat, text answers
  and native practice thinking can submit text, pasted images, or both.
  Submission is disabled during compaction.
- The composer's action follows its state: send text/images (or steer a running
  turn), Stop when busy with no sendable content, or **Next problem** when empty
  in the practice pause.
- Plain **Enter outside a typing surface** also submits the active question or
  practice response when valid, or advances from the practice pause. A
  pointer-clicked transcript button does not steal this submit. Keyboard-focused
  buttons and buttons in open menus/dialogs retain native Enter activation.
- When a pending check is closed, **Enter** opens it rather than submitting a
  hidden answer. In **Thinking while reading**, Enter / Mod+Enter opens that
  waiting check; otherwise Enter makes a newline and Mod+Enter leaves the field.
- The single-line **Other…** answer submits on Enter, including Shift+Enter.
- Search/menu fields and the nonmodal right panel own their Enter (including
  Mod+Enter); these keys never submit or advance the main session from a companion.

## Question dock

With an answer row focused in an expanded select question:

- **↑/↓** walk answer rows: options first, then **I don't know** (quiz) or
  **Other…** (ask). The walk stops at either end; it does not wrap.
- **1–9** select or toggle the visible row at that position, including **I don't know** and **Other…**. Selecting does not submit; Enter submits. Digits keep their normal meaning in input fields and during composition.
- **Space** acts like clicking the walked row: toggles a multi-select option or
  picks a single-select option. Selecting Other focuses its input; Space on an
  already selected Other row deselects it without erasing its text.
- **←/→** adjust quiz confidence through its stops, except on **I don't know**.
- **Tab** and **Shift+Tab** move through the question controls in focus order.
- Arrows and Space keep their text-editing meaning in typing fields; Alt/Ctrl/⌘
  combinations do not walk the dock. In Other, **Esc** leaves the input but
  keeps the answer selected.

Open text questions have no answer-row machine; their answer field uses the
submission conventions above.

## Pasting learner images

In the in-session chat composer and native question and practice editors,
paste PNG, JPEG, WebP or GIF clipboard images with **Mod+V**. Remove an
attachment with its thumbnail's X. A select question's images accompany its
thinking, not its selection. Accepted submissions clear their captured
attachments; unaccepted submissions keep them for retry. Images require an
image-capable model. The attachments are in-memory drafts, not saved across
navigation or restart. Opening prompts, side questions, reading-thinking and
plugin editors do not have this clipboard feature. File-path attachment chips
and drag-and-drop keep their existing behavior.

## Chains view

- **Mod+F** focuses the chains search while the view is open, rather than the
  graph search underneath it. **↓** from that field enters the first result;
  the other arrows retain their text-editing meaning there.
- **↑/↓** move between siblings in the current layer, skipping expanded
  descendants and stopping at either end without wrapping.
- **→** expands the highlighted row and enters its first child: folders →
  sources → chains → propositions. A leaf stays where it is.
- **←** returns to the parent and collapses that parent's contents. At the top
  level, it collapses the highlighted row if open.
- **Space** toggles the highlighted row's checkbox, where available. Ordinary
  browsing selects whole sources/folders; practice's Pick nodes also offers
  chain/proposition checkboxes. Text inputs retain normal Space behavior.
- Clicking blank space below the tree clears row focus/highlighting, not checked
  items. Creating a folder clears any search and focuses the new folder.
- The whole active row is highlighted and scrolled into view. This focus is
  separate from checkbox selection; navigation does not select graph nodes.
  Clicking a row establishes the navigation position. Rename inputs keep their
  normal text-editing arrow keys; foreground menus/dialogs take priority.

## Search and menus

- **Sessions search (Mod+Shift+F):** opens the sidebar if needed and focuses its
  search field. **↑/↓** walk the filtered sessions with wrap; **Enter** opens the
  walked row, or the first match if none was walked, then leaves the field.
  **Esc** leaves the field without clearing the query.
- **Model search menus:** focus stays in search. **↑/↓** walk filtered results
  without wrap; the first ↓ starts at the first result, the first ↑ at the last.
  **Enter** picks the walked result or the first result. Editing the query resets
  the walk. If no models match and **Refresh** is available,
  **↓** focuses that button, **Enter** activates it, and **↑** or activation
  returns focus to search. Menus without a search field instead move button focus
  with wrapping **↑/↓**, support **Home/End**, and use native **Enter** activation.
- **Find (Mod+F):** in the graph, focuses node search; with the chains view
  open, focuses that view's search instead. In a session, opens a
  literal, case-insensitive search of displayed session text, including offscreen
  scroll content but excluding hidden/collapsed content, draft fields, and embedded
  documents. **Enter / Shift+Enter** in the Find field move to the next/previous
  match with wrap. **Esc** closes Find, clears highlights, and restores prior
  focus. Reopening retains the query and reading position within that session;
  changing sessions resets Find. A foreground menu/dialog takes priority.

## Maintainer entry points

The [registry](../src/core/keyboard.ts) defines defaults/persistence; the
[window dispatcher](../components/keyboard-shortcuts.tsx) routes registry actions.
Contextual behavior lives with its surface: question/practice docks, composer,
menus, Find, and [chains navigation](../components/chain-navigation.ts).
