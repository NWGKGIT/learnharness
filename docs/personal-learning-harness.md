# Learning workspace

Start in [Settings → Providers](getting-started.md#connect-models) to connect a model. The examples below follow a lesson about keeping Go services responsive under load. You can use the same workflow for other topics.

## Learn and Grill

| Start with | What happens |
| --- | --- |
| **Learn** | Describe a topic. Take a short diagnostic or skip it, review the lesson outline, and work through explanations. Start the Grill when you are ready. |
| **Grill** | Enter a topic you already know. The tutor prepares objectives and goes straight to assessment, then revisits gaps. |
| **Practice** | Work through a separate problem session and record your reasoning as you go. |

For lessons and Grill, **Guided** lets you advance with gaps recorded. **Strict mastery** requires evidence for each objective before you advance. Open **Outline** to see where you are. The **Plan** diagram shows how the sections fit together.

![Grill start screen with the topic field and Guided or Strict mastery choices](assets/workspace/grill-entry.png)

## Side questions

Select a passage or code in a tutor message and choose **Ask on the side**, or open **Side questions** with **Ctrl+J**. For example, ask why limiting active workers still leaves a queue of waiting goroutines. Switch between **Side question** and **Code** in the right panel without closing the lesson.

The helper can read the lesson. Its replies are saved with the session and stay out of the main tutor’s context, summaries, and session search. The helper still sends requests to the configured model.

![A Go lesson with a side question open next to the Code tab](assets/workspace/multi-panel-side-questions.png)

## Coding exercises

Start Docker, then open **Settings → Languages**. Choose **Pin image** for an available local image, or **Install** or **Build** to prepare a missing runtime. **Verify** checks a configured language. See [local runner setup](../scripts/runners/README.md) for image names, resource limits, and manual setup.

![Programming Languages settings showing the preferred language and the state of each Docker runtime](assets/workspace/settings-languages.png)

Open **Code** with **Ctrl+E**. The editor supports single-file Java, Go, Python, JavaScript, and TypeScript programs. Use **Task** for the assigned solution and **Scratch** for experiments with your own input. Each keeps its own draft.

- Expand the task title for the brief and examples. **Ctrl+Space** requests completions and **Alt+Shift+F** formats code.
- In Grill, **Run** checks the visible examples. Expand a failed case to compare expected and actual output. Use **Output** for program or compiler messages.
- **Submit** checks the full case set in Grill and shares the recorded result with the tutor. Once hidden cases are revealed, later attempts count as assisted. A fresh task is needed for unassisted evidence.
- Outside Grill, **Run** uses your input and **Submit** sends the program and output for ungraded feedback.

![Go editor suggesting fmt functions while the task brief is expanded](assets/workspace/go-code-autocomplete.png)

<details>
<summary>Inspect a failing Java example</summary>

![Java LRU exercise with the expected and actual output compared in the Cases panel](assets/workspace/java-code-diff-debug.png)

</details>

## Sources and roadmaps

1. Choose **Sources → New goal**. Add pasted text, code, Markdown, a webpage, a supported text file, or a text-based PDF. Files and webpages are limited to 20 MB. Run OCR on scanned PDFs first.
2. Open **Materials** to search the passages and compare **Formatted** with **Raw text**. Check that the passages you want to study survived import.
3. Generate a **Roadmap**. Expand a lesson to inspect its objectives and source passages. Editing materials invalidates an unlocked draft, so regenerate it after making changes.
4. Review the lesson order before locking. **Locking is permanent for that goal.** To change the material later, create another goal. Choose an advancement mode and start a lesson.

![Materials reader showing searchable source passages about TCP stream boundaries](assets/workspace/sources-materials-reader.png)

The map shows dependencies and your current lesson. Follow citations back to the original material when checking a generated explanation.

![A locked Go roadmap with a dependency diagram and expandable lesson details](assets/workspace/sources-roadmap.png)

## Notes

Choose **New note** to write a page yourself, or **Organize** to have a model sort a snippet into the library. Related snippets can be merged into existing pages. The original snippet stays available for review if organization fails. Local Ollama embeddings can help rank related pages. The app falls back to text matching when they are unavailable.

![Notes reader showing a page about bounded admission with a table of contents and a Go example](assets/workspace/notes-reading.png)

Use **Edit** to change the title, concepts, tags, or individual blocks. Preview a draft and save with **Ctrl+S**. **History** shows earlier versions of the selected note. **Activity** helps you review organization results and conflicts across the library.

<details>
<summary>See the block editor</summary>

![Editing headings, prose, and callouts alongside the note’s concepts and tags](assets/workspace/notes-editor.png)

</details>

Switch to **Graph** with **G** to explore pages linked by shared concepts. Try **Force**, **Radial**, **Hierarchy**, or **Clusters**. The separate learning graph shows propositions and reasoning chains extracted from sessions and imports. Neither graph measures mastery.

![Notes connected through shared concepts in the radial layout](assets/workspace/notes-graph-radial.png)

## Storage and privacy

Lessons, source goals, and notes use separate local SQLite stores alongside the chat and graph records. Model providers can receive material needed for lessons, roadmap generation, or note organization. See [data and privacy](getting-started.md#data-privacy-and-usage) and [keyboard shortcuts](keyboard.md).
